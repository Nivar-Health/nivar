// Pure slot capacity & hold-expiry helper.

export const SLOT_CAPACITY = 3;
export const EXPRESS_START_MIN = 7 * 60; // 07:00 IST
export const EXPRESS_END_MIN = 19 * 60; // 19:00 IST
export const EXPRESS_ETA_MIN = 35;
export const EXPRESS_ETA_MAX = 55;

/** True when a booking row should count toward slot capacity (excludes cancelled & expired unpaid holds). */
export function countsTowardSlotCapacity(
  row: { status: string; payment_expires_at?: string | null },
  nowMs = Date.now(),
): boolean {
  if (row.status === "cancelled") return false;
  if (row.status === "pending_payment" && row.payment_expires_at) {
    const exp = Date.parse(row.payment_expires_at);
    if (Number.isFinite(exp) && exp < nowMs) return false;
  }
  return true;
}
