import type { Slot } from "@/lib/types";
import { EXPRESS_END_MIN, EXPRESS_ETA_MAX, EXPRESS_ETA_MIN, EXPRESS_START_MIN } from "./slot-rules";
import { EXPRESS_SLOT, SLOTS, isSlotPast, istParts, todayIST } from "./time";

const LOCAL_OFFLINE_COOLDOWN_MS = 15_000;

let localOfflineUntil = 0;
const warnedLabels = new Set<string>();

/** True when Supabase URL is unset or points at a local machine instance (Docker / localhost). */
export function isLocalSupabaseUrl(url: string | undefined): boolean {
  if (!url || !url.trim()) return true;
  try {
    const { hostname } = new URL(url);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname === "0.0.0.0" ||
      hostname === "host.docker.internal"
    );
  } catch {
    return true;
  }
}

/** Extracts diagnostic text from Error instances (including nested `cause`) and plain PostgrestError objects. */
export function extractErrorText(err: unknown, depth = 0): string {
  if (depth > 4 || err == null) return "";
  if (typeof err === "string") return err;
  if (err instanceof Error) {
    const causeText = "cause" in err ? extractErrorText((err as Error & { cause?: unknown }).cause, depth + 1) : "";
    return `${err.name} ${err.message} ${causeText}`.trim();
  }
  if (typeof err === "object") {
    const rec = err as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of ["name", "message", "details", "hint", "code"]) {
      if (typeof rec[key] === "string" && rec[key]) parts.push(rec[key] as string);
    }
    if ("cause" in rec && rec.cause !== undefined) {
      const c = extractErrorText(rec.cause, depth + 1);
      if (c) parts.push(c);
    }
    if (parts.length > 0) return parts.join(" ");
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

const UNREACHABLE_RE =
  /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ECONNRESET|EAI_AGAIN|socket hang up|network error|ConnectTimeoutError|UND_ERR_CONNECT_TIMEOUT|is not set/i;

/**
 * True when an error indicates Supabase is unreachable / not configured rather than a SQL,
 * schema, auth, or business-rule failure. Safe across both `development` and `production` (`next start`).
 */
export function isSupabaseUnreachableError(err: unknown): boolean {
  const text = extractErrorText(err);
  return UNREACHABLE_RE.test(text);
}

/** Short-circuit cooldown for unreachable local Supabase URLs so repeated local QA calls stay instant. */
export function isLocalSupabaseInOfflineCooldown(
  url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  now = Date.now(),
): boolean {
  return isLocalSupabaseUrl(url) && now < localOfflineUntil;
}

export function markLocalSupabaseOffline(
  label: string,
  url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  now = Date.now(),
): void {
  if (isLocalSupabaseUrl(url)) {
    localOfflineUntil = now + LOCAL_OFFLINE_COOLDOWN_MS;
  }
  if (!warnedLabels.has(label)) {
    warnedLabels.add(label);
    console.info(
      `[${label}] Supabase is unreachable — serving graceful HTTP 200 fallback snapshot (run \`pnpm setup\` for live DB).`,
    );
  }
}

export function clearLocalSupabaseOffline(): void {
  localOfflineUntil = 0;
}

export function resetOfflineCooldownForTest(): void {
  localOfflineUntil = 0;
  warnedLabels.clear();
}

/** Synthesizes IST-safe fallback slot availability when Supabase is unreachable (Tweak #5). */
export function buildFallbackSlots(
  date: string,
  now = new Date(),
  opts: { demo?: boolean } = {},
): Slot[] {
  const isToday = date === todayIST(now);
  const hourly: Slot[] = SLOTS.map((slot) => ({
    slot,
    available: !isSlotPast(date, slot, now),
  }));

  if (!isToday) return hourly;

  const { minutes: nowMin } = istParts(now);
  const withinHours = Boolean(opts.demo) || (nowMin >= EXPRESS_START_MIN && nowMin < EXPRESS_END_MIN);

  const expressSlot: Slot = {
    slot: EXPRESS_SLOT,
    available: withinHours,
    express: true,
    expressEtaMin: EXPRESS_ETA_MIN,
    expressEtaMax: EXPRESS_ETA_MAX,
    ...(withinHours ? {} : { reason: "Express visits run 7:00 AM to 7:00 PM IST. Pick a slot for tomorrow." }),
  };

  return [expressSlot, ...hourly];
}
