// Pure booking merge helper shared by Realtime `useBooking` and unit tests.
// Preserves full ECG/Stethoscope waveform samples (stripped from lite broadcasts per Bug #8),
// populated user objects, and clinical alerts / signed clinicalReport across partial updates.
import type { Booking } from "@/lib/types";

export function mergeBooking(prev: Booking | null, next: Booking): { booking: Booking; stale: boolean } {
  if (!prev || prev.id !== next.id) {
    return { booking: next, stale: typeof next.customer === "string" };
  }
  let stale = false;
  const merged: Booking = { ...next };

  // Keep populated people when a broadcast carries a bare id string.
  for (const key of ["customer", "nurse", "doctor"] as const) {
    const incoming = next[key];
    const existing = prev[key];
    if (typeof incoming === "string") {
      if (existing && typeof existing === "object" && existing.id === incoming) {
        (merged as unknown as Record<string, unknown>)[key] = existing;
      } else {
        stale = true;
      }
    }
  }

  // Preserve full ECG waveform samples when a lite broadcast keeps the same capture timestamp.
  if (
    !next.phiMasked &&
    prev.ecg?.samples?.length &&
    next.ecg &&
    !next.ecg.samples?.length &&
    next.ecg.capturedAt &&
    next.ecg.capturedAt === prev.ecg.capturedAt
  ) {
    merged.ecg = {
      ...next.ecg,
      samples: prev.ecg.samples,
      sampleRate: next.ecg.sampleRate || prev.ecg.sampleRate,
    };
  }

  // Preserve full stethoscope waveform envelope when a lite broadcast keeps the same capture timestamp.
  if (
    !next.phiMasked &&
    prev.stethoscope?.samples?.length &&
    next.stethoscope &&
    !next.stethoscope.samples?.length &&
    next.stethoscope.capturedAt &&
    next.stethoscope.capturedAt === prev.stethoscope.capturedAt
  ) {
    merged.stethoscope = {
      ...next.stethoscope,
      samples: prev.stethoscope.samples,
    };
  }

  // Preserve alerts, activeAlertsCount, and clinicalReport when omitted from a lite broadcast.
  if (next.alerts === undefined && prev.alerts !== undefined) {
    merged.alerts = prev.alerts;
    if (next.highestAlertSeverity !== prev.highestAlertSeverity || next.news2Score !== prev.news2Score) {
      stale = true;
    }
  } else if (
    next.alerts === undefined &&
    (next.highestAlertSeverity === "critical" || next.highestAlertSeverity === "warning")
  ) {
    stale = true;
  }

  if (next.activeAlertsCount === undefined && prev.activeAlertsCount !== undefined) {
    merged.activeAlertsCount = prev.activeAlertsCount;
  }

  if (!next.phiMasked && next.clinicalReport === undefined && prev.clinicalReport !== undefined) {
    merged.clinicalReport = prev.clinicalReport;
  }

  return { booking: merged, stale };
}
