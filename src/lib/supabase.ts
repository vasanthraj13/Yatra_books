import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { Database } from '../types/supabase';

export type { Database, Session, User };

export interface SupabasePublicConfig {
  url: string | null;
  anonKey: string | null;
  configured: boolean;
}

/**
 * Reads only public, browser-safe Supabase settings from the runtime environment.
 * Private keys never enter browser code.
 */
export function getSupabasePublicConfig(): SupabasePublicConfig {
  const viteEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : undefined;

  const nodeEnv =
    typeof globalThis !== 'undefined' &&
    typeof (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env !== 'undefined'
      ? (globalThis as { process: { env: Record<string, string | undefined> } }).process.env
      : undefined;

  const url = (
    viteEnv?.NEXT_PUBLIC_SUPABASE_URL ||
    viteEnv?.VITE_SUPABASE_URL ||
    nodeEnv?.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();

  const anonKey = (
    viteEnv?.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    viteEnv?.VITE_SUPABASE_ANON_KEY ||
    nodeEnv?.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const isValidUrl = /^https?:\/\/.+/i.test(url);
  const configured = Boolean(isValidUrl && anonKey);

  return {
    url: configured ? url : null,
    anonKey: configured ? anonKey : null,
    configured,
  };
}

const publicConfig = getSupabasePublicConfig();

export const isSupabaseConfigured: boolean = publicConfig.configured;

/**
 * Typed Supabase client configured for Google OAuth sign-in and session persistence.
 * Remains null when NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are unset.
 */
export const supabase: SupabaseClient<Database> | null =
  publicConfig.configured && publicConfig.url && publicConfig.anonKey
    ? createClient<Database>(publicConfig.url, publicConfig.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;
