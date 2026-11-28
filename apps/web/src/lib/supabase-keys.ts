/**
 * Shared helpers for supporting both legacy Supabase JWT API keys (`anon` / `service_role`, `eyJ...`)
 * and modern Supabase opaque API keys (`sb_publishable_...` / `sb_secret_...`).
 *
 * New opaque keys are not JWTs and must be sent in the `apikey` header without `Authorization: Bearer`.
 */
export function isNewSupabaseApiKey(key: string): boolean {
  return key.startsWith("sb_publishable_") || key.startsWith("sb_secret_");
}

/**
 * Headers for Supabase Realtime REST broadcast (`POST /realtime/v1/api/broadcast`).
 * Legacy JWT keys include `Authorization: Bearer <key>`; new `sb_secret_*` keys send `apikey` only.
 */
export function realtimeBroadcastHeaders(secretOrServiceRoleKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    apikey: secretOrServiceRoleKey,
  };
  if (!isNewSupabaseApiKey(secretOrServiceRoleKey)) {
    headers.authorization = `Bearer ${secretOrServiceRoleKey}`;
  }
  return headers;
}
