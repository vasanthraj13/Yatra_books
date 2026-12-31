import type {
  AuditLogEntry,
  BookingRecord,
  ReconciliationEvent,
  TenantProfile,
} from '../types/domain';

export interface OnlineStorageStatus {
  configured: boolean;
  mode: 'connected' | 'pending';
  hasServerAccess: boolean;
}

function buildAuthHeaders(accessToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

export const supabaseStore = {
  async getStatus(): Promise<OnlineStorageStatus> {
    try {
      const res = await fetch('/api/supabase/status');
      if (!res.ok) {
        return { configured: false, mode: 'pending', hasServerAccess: false };
      }
      const data = (await res.json()) as Partial<OnlineStorageStatus>;
      const configured = Boolean(data.configured);
      return {
        configured,
        mode: configured ? 'connected' : 'pending',
        hasServerAccess: Boolean(data.hasServerAccess),
      };
    } catch {
      return { configured: false, mode: 'pending', hasServerAccess: false };
    }
  },

  async loadWorkspace(accessToken?: string | null): Promise<{
    tenant: TenantProfile;
    bookings: BookingRecord[];
    reconciliationEvents: ReconciliationEvent[];
    auditLogs: AuditLogEntry[];
  } | null> {
    if (!accessToken) return null;
    try {
      const res = await fetch('/api/supabase/workspace', {
        headers: buildAuthHeaders(accessToken),
      });
      if (res.status === 401 || res.status === 503) return null;
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Unable to load saved records right now.');
      }
      return (await res.json()) as {
        tenant: TenantProfile;
        bookings: BookingRecord[];
        reconciliationEvents: ReconciliationEvent[];
        auditLogs: AuditLogEntry[];
      };
    } catch (err) {
      console.error('Online workspace load issue:', err);
      return null;
    }
  },

  async saveTenant(
    updates: Omit<TenantProfile, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
    accessToken?: string | null
  ): Promise<TenantProfile | null> {
    if (!accessToken) return null;
    const res = await fetch('/api/supabase/tenant', {
      method: 'PUT',
      headers: buildAuthHeaders(accessToken),
      body: JSON.stringify({ updates }),
    });
    if (res.status === 401 || res.status === 503) return null;
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || 'Unable to save agency details online.');
    }
    const data = (await res.json()) as { tenant: TenantProfile };
    return data.tenant;
  },

  async resolveEvent(
    params: {
      eventId: string;
      status: 'RESOLVED' | 'IGNORED';
      resolutionNote: string;
      auditLog: AuditLogEntry;
    },
    accessToken?: string | null
  ): Promise<boolean> {
    if (!accessToken) return false;
    try {
      const res = await fetch(
        `/api/supabase/reconciliation/${encodeURIComponent(params.eventId)}/resolve`,
        {
          method: 'POST',
          headers: buildAuthHeaders(accessToken),
          body: JSON.stringify({
            status: params.status,
            resolutionNote: params.resolutionNote,
            auditLog: params.auditLog,
          }),
        }
      );
      return res.ok;
    } catch {
      return false;
    }
  },

  async appendAuditLog(log: AuditLogEntry, accessToken?: string | null): Promise<void> {
    if (!accessToken) return;
    try {
      await fetch('/api/supabase/audit', {
        method: 'POST',
        headers: buildAuthHeaders(accessToken),
        body: JSON.stringify({ log }),
      });
    } catch {
      // Non-blocking activity sync
    }
  },
};
