import "server-only";
import type { Slot, SlotsResponse } from "@/lib/types";
import { demoMode } from "@/lib/features";
import {
  buildFallbackSlots,
  clearLocalSupabaseOffline,
  isLocalSupabaseInOfflineCooldown,
  isSupabaseUnreachableError,
  markLocalSupabaseOffline,
} from "./offline-fallback";
import {
  EXPRESS_END_MIN,
  EXPRESS_ETA_MAX,
  EXPRESS_ETA_MIN,
  EXPRESS_START_MIN,
  SLOT_CAPACITY,
  countsTowardSlotCapacity,
} from "./slot-rules";
import { hasSupabaseAdmin, supabaseAdmin } from "./supabase";
import { EXPRESS_SLOT, SLOTS, isSlotPast, istParts, todayIST } from "./time";

export { SLOT_CAPACITY, EXPRESS_START_MIN, EXPRESS_END_MIN, EXPRESS_ETA_MIN, EXPRESS_ETA_MAX, countsTowardSlotCapacity, buildFallbackSlots };

/**
 * Availability of every bookable slot on `date` (YYYY-MM-DD).
 * - Excludes expired `pending_payment` bookings (`payment_expires_at < now()`).
 * - Past slots (IST) are unavailable; slots with SLOT_CAPACITY active bookings are full.
 * - For today, `express` requires IST 07:00–19:00 operating hours (bypassed in demoMode)
 *   AND at least 1 active nurse not `off_duty`, returning `expressEtaMin` / `expressEtaMax`.
 */
export async function slotAvailability(date: string, now = new Date()): Promise<Slot[]> {
  const sb = supabaseAdmin();
  const isToday = date === todayIST(now);
  const nowMs = now.getTime();

  const [bookingsRes, nursesRes] = await Promise.all([
    sb
      .from("bookings")
      .select("slot, status, payment_expires_at")
      .eq("scheduled_date", date)
      .neq("status", "cancelled"),
    isToday
      ? sb
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("role", "nurse")
          .eq("is_active", true)
          .neq("duty_status", "off_duty")
      : Promise.resolve({ count: 1, error: null }),
  ]);

  if (bookingsRes.error) throw bookingsRes.error;
  if (nursesRes.error) throw nursesRes.error;

  const bySlot = new Map<string, number>();
  for (const row of (bookingsRes.data ?? []) as Array<{ slot: string; status: string; payment_expires_at?: string | null }>) {
    if (!countsTowardSlotCapacity(row, nowMs)) continue;
    bySlot.set(row.slot, (bySlot.get(row.slot) ?? 0) + 1);
  }

  const hourly: Slot[] = SLOTS.map((slot) => ({
    slot,
    available: !isSlotPast(date, slot, now) && (bySlot.get(slot) ?? 0) < SLOT_CAPACITY,
  }));

  if (!isToday) return hourly;

  const { minutes: nowMin } = istParts(now);
  const withinHours = demoMode || (nowMin >= EXPRESS_START_MIN && nowMin < EXPRESS_END_MIN);
  const nursesAvailable = (nursesRes.count ?? 0) > 0;

  let expressAvailable = withinHours && nursesAvailable;
  let reason: string | undefined;
  if (!withinHours) {
    expressAvailable = false;
    reason = "Express visits run 7:00 AM to 7:00 PM IST. Pick a slot for tomorrow.";
  } else if (!nursesAvailable) {
    expressAvailable = false;
    reason = "All HSR Layout nurses are currently off duty. Pick a scheduled slot.";
  }

  const expressSlot: Slot = {
    slot: EXPRESS_SLOT,
    available: expressAvailable,
    express: true,
    expressEtaMin: EXPRESS_ETA_MIN,
    expressEtaMax: EXPRESS_ETA_MAX,
    ...(reason ? { reason } : {}),
  };

  return [expressSlot, ...hourly];
}

/**
 * Public read-only loader for `GET /api/slots`: returns live DB slot capacity when reachable,
 * or graceful HTTP 200 IST-safe fallback slots (`fallback: true`) when local Supabase is down (Tweak #5).
 */
export async function loadSlotAvailability(date: string, now = new Date()): Promise<SlotsResponse> {
  if (!hasSupabaseAdmin() || isLocalSupabaseInOfflineCooldown()) {
    markLocalSupabaseOffline("slots");
    return { date, slots: buildFallbackSlots(date, now, { demo: demoMode }), fallback: true };
  }
  try {
    const slots = await slotAvailability(date, now);
    clearLocalSupabaseOffline();
    return { date, slots };
  } catch (err) {
    if (isSupabaseUnreachableError(err)) {
      markLocalSupabaseOffline("slots");
      return { date, slots: buildFallbackSlots(date, now, { demo: demoMode }), fallback: true };
    }
    throw err;
  }
}
