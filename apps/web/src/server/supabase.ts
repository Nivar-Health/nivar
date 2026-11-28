import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isNewSupabaseApiKey } from "@/lib/supabase-keys";

function requiredAny(names: readonly string[]): string {
  for (const name of names) {
    const v = process.env[name];
    if (v) return v;
  }
  throw new Error(`${names[0]} is not set. Add it to apps/web/.env.local (see .env.example).`);
}

export const SUPABASE_URL = () => requiredAny(["NEXT_PUBLIC_SUPABASE_URL"]);
export const SUPABASE_ANON_KEY = () =>
  requiredAny(["NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]);
export const SUPABASE_SERVICE_ROLE_KEY = () =>
  requiredAny(["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"]);

const hasAnonKey = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
const hasSecretKey = () =>
  Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY);

export const hasSupabaseAdmin = () => Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && hasSecretKey());
export const hasSupabasePublic = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && (hasSecretKey() || hasAnonKey()));

let db: SupabaseClient | null = null;
let authAdmin: SupabaseClient | null = null;

/**
 * Service-role / secret-key client for database access (`from`, `rpc`). Bypasses RLS; server only.
 *
 * It is created with a fixed `accessToken`, so supabase-js never consults its own auth session.
 * Without this, every query waits on the auth client's session lock, and because one client
 * serves every request, concurrent requests queue behind each other (seconds under load).
 *
 * For legacy JWT `service_role` keys (`eyJ...`), `accessToken` returns the JWT so PostgREST
 * receives `Authorization: Bearer <jwt>`. For modern opaque `sb_secret_...` keys, returning `""`
 * keeps the session lock bypassed while omitting `Authorization: Bearer` (sending `apikey` only).
 * Its `.auth` namespace is disabled; use `supabaseAuthAdmin()` for auth calls.
 */
export function supabaseAdmin(): SupabaseClient {
  const key = SUPABASE_SERVICE_ROLE_KEY();
  db ??= createClient(SUPABASE_URL(), key, {
    accessToken: async () => (isNewSupabaseApiKey(key) ? "" : key),
  });
  return db;
}

/** Service-role client for Supabase Auth: verifying user tokens and `auth.admin.*`. */
export function supabaseAuthAdmin(): SupabaseClient {
  authAdmin ??= createClient(SUPABASE_URL(), SUPABASE_SERVICE_ROLE_KEY(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return authAdmin;
}

/** Anon client for auth calls made on the user's behalf (for example sending an OTP). */
export function supabaseAnon(): SupabaseClient {
  return createClient(SUPABASE_URL(), SUPABASE_ANON_KEY(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/**
 * Client for public-RLS endpoints (catalogue reads, lead submissions). Uses the service-role
 * client when configured, falling back to the anon client (which RLS explicitly permits).
 */
export function supabasePublic(): SupabaseClient {
  return hasSupabaseAdmin() ? supabaseAdmin() : supabaseAnon();
}
