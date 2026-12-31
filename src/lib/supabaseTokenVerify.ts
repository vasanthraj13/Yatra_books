import crypto from 'node:crypto';

export interface VerifiedSupabaseUser {
  uid: string;
  email: string | null;
  accessToken: string;
}

interface CachedVerification {
  uid: string;
  email: string | null;
  expiresAtMs: number;
}

const VERIFY_CACHE_TTL_MS = 20_000;
const verifyCache = new Map<string, CachedVerification>();

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.split('.').length !== 3) {
    return null;
  }
  return token;
}

function readTokenExpMs(token: string): number | null {
  try {
    const parts = token.split('.');
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as {
      exp?: number;
    };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function clearSupabaseVerifyCache(): void {
  verifyCache.clear();
}

/**
 * Verifies an incoming Supabase Auth Bearer access token by calling Supabase Auth /auth/v1/user.
 * Never trusts client-supplied owner_id or tenant_id values.
 */
export async function verifySupabaseBearerToken(
  authHeader: string | undefined,
  options?: {
    supabaseUrl?: string;
    supabaseAnonKey?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<VerifiedSupabaseUser | null> {
  const token = extractBearerToken(authHeader);
  if (!token) {
    return null;
  }

  const expMs = readTokenExpMs(token);
  const now = Date.now();
  if (expMs !== null && expMs <= now) {
    return null;
  }

  const supabaseUrl = (
    options?.supabaseUrl ??
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.SUPABASE_URL ??
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const supabaseAnonKey = (
    options?.supabaseAnonKey ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.SUPABASE_ANON_KEY ??
    ''
  ).trim();

  if (!/^https?:\/\/.+/i.test(supabaseUrl) || !supabaseAnonKey) {
    return null;
  }

  const cacheKey = crypto.createHash('sha256').update(token).digest('hex');
  const cached = verifyCache.get(cacheKey);
  if (cached && cached.expiresAtMs > now) {
    return {
      uid: cached.uid,
      email: cached.email,
      accessToken: token,
    };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!res.ok) {
      verifyCache.delete(cacheKey);
      return null;
    }

    const user = (await res.json()) as { id?: string; email?: string | null };
    if (!user?.id || typeof user.id !== 'string') {
      return null;
    }

    if (verifyCache.size > 500) {
      verifyCache.clear();
    }
    const cacheUntil =
      expMs !== null ? Math.min(expMs, now + VERIFY_CACHE_TTL_MS) : now + VERIFY_CACHE_TTL_MS;
    verifyCache.set(cacheKey, {
      uid: user.id,
      email: typeof user.email === 'string' ? user.email : null,
      expiresAtMs: cacheUntil,
    });

    return {
      uid: user.id,
      email: typeof user.email === 'string' ? user.email : null,
      accessToken: token,
    };
  } catch {
    return null;
  }
}
