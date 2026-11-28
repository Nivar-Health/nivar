// Client-safe India Standard Time (UTC+05:30) date helpers for Admin Ops.
// Eliminates browser-local timezone drift (Bug #12) across greetings, charts, and date buckets.
import { formatDate, formatDayLong, formatDayParts } from "@/lib/format";
import { addDays, istParts, todayIST } from "@/server/time";

export { addDays, istParts, todayIST };

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Greeting anchored to IST clock, never the operator's laptop timezone. */
export function greetingIST(at = new Date()): string {
  const hour = Math.floor(istParts(at).minutes / 60);
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** "Saturday, 28 November" in IST. */
export function todayHeadingIST(at = new Date()): string {
  return formatDayLong(todayIST(at));
}

/** Previous calendar month short label for a YYYY-MM-DD IST date ("Oct", "Dec", etc.). */
export function prevMonthLabelIST(todayDateStr = todayIST()): string {
  const month = Number(todayDateStr.slice(5, 7));
  if (!Number.isFinite(month) || month < 1 || month > 12) return "last month";
  const prevIdx = month === 1 ? 11 : month - 2;
  return SHORT_MONTHS[prevIdx];
}

/** Short weekday ("Mon", "Tue") for a YYYY-MM-DD date string, pinned to IST. */
export function dayShortIST(dateStr: string): string {
  return formatDayParts(dateStr).weekday || dateStr;
}

/** Human tooltip label ("Mon, 12 Oct") for a YYYY-MM-DD date string, pinned to IST. */
export function dayTooltipIST(dateStr: string): string {
  return formatDate(dateStr) || dateStr;
}

/** True if an ISO timestamp falls on `dateStr` (YYYY-MM-DD) in IST. */
export function isSameIstDay(iso: string | null | undefined, dateStr = todayIST()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return todayIST(d) === dateStr;
}

/** Convert a JS Date from a calendar picker (whose local Y/M/D represents the user's clicked day) into YYYY-MM-DD. */
export function calendarDateToISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Parse a YYYY-MM-DD string into a local Date for react-day-picker selection without off-by-one shifts. */
export function isoToCalendarDate(dateStr: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
