import "server-only";
import type { AlertSeverity, Booking, ClinicalAlert, Ecg, Vitals } from "@/lib/types";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import { idOf } from "./booking-status";
import { clinicalAlertToApi, type ClinicalAlertRow } from "./mappers";
import { emitAlertCreated, notifyAdmins, notifyUsers } from "./realtime";
import { supabaseAdmin } from "./supabase";

/**
 * Evaluates NEWS2 & critical vital/ECG thresholds, persists any new unresolved alerts
 * into `public.clinical_alerts`, updates `bookings.highest_alert_severity` and `news2_score`,
 * and broadcasts `alert:created` + urgent notifications for critical red flags.
 */
export async function syncClinicalAlertsForBooking(
  booking: Booking,
  { vitals, ecg }: { vitals?: Vitals | null; ecg?: Ecg | null },
): Promise<{
  news2Score: number;
  highestSeverity: AlertSeverity;
  createdAlerts: ClinicalAlert[];
}> {
  const evaluated = evaluateClinicalAlerts(vitals ?? booking.vitals, ecg ?? booking.ecg);
  const sb = supabaseAdmin();

  const { data: openRows, error: openErr } = await sb
    .from("clinical_alerts")
    .select("*")
    .eq("booking_id", booking.id)
    .is("resolved_at", null);
  if (openErr) throw openErr;

  const existingOpen = (openRows ?? []) as ClinicalAlertRow[];
  const openCodes = new Set(existingOpen.map((r) => r.code));
  const toInsert = evaluated.alerts.filter((a) => !openCodes.has(a.code));

  const createdAlerts: ClinicalAlert[] = [];
  if (toInsert.length) {
    const { data: inserted, error: insertErr } = await sb
      .from("clinical_alerts")
      .insert(
        toInsert.map((a) => ({
          booking_id: booking.id,
          patient_id: booking.patientId ?? null,
          source: a.source,
          severity: a.severity,
          code: a.code,
          news2_score: evaluated.news2Score,
          message: a.message,
          reading_snapshot: a.readingSnapshot,
        })),
      )
      .select("*");
    if (insertErr) throw insertErr;
    for (const row of (inserted ?? []) as ClinicalAlertRow[]) {
      createdAlerts.push(clinicalAlertToApi(row));
    }
  }

  // Determine highest unresolved severity across existing + newly created alerts
  const allActiveSeverities = [
    ...existingOpen.map((r) => r.severity),
    ...createdAlerts.map((a) => a.severity),
  ];
  let highestSeverity: AlertSeverity = evaluated.highestSeverity;
  if (allActiveSeverities.includes("critical")) highestSeverity = "critical";
  else if (allActiveSeverities.includes("warning") && highestSeverity === "none") highestSeverity = "warning";

  const { error: updErr } = await sb
    .from("bookings")
    .update({
      highest_alert_severity: highestSeverity,
      news2_score: evaluated.news2Score,
    })
    .eq("id", booking.id);
  if (updErr) throw updErr;

  // Broadcast new alerts & push STAT notices for critical red flags
  for (const alert of createdAlerts) {
    await emitAlertCreated(alert, booking);
  }
  const criticalCreated = createdAlerts.filter((a) => a.severity === "critical");
  if (criticalCreated.length) {
    const top = criticalCreated[0];
    const doctorId = idOf(booking.doctor);
    // Strict DPDP Tier-1 separation: Admins receive non-PHI operational code + NEWS2 score only;
    // the assigned treating Doctor receives full clinical alert details.
    const adminNotice = {
      title: `STAT CRITICAL ALERT · ${booking.code}`,
      body: `Alert code ${top.code} (NEWS2 ${evaluated.news2Score}). Immediate clinical coordination required.`,
      bookingId: booking.id,
      priority: "stat" as const,
      category: "clinical_alert" as const,
      metadata: { alertCode: top.code, news2Score: evaluated.news2Score, severity: "critical" },
    };
    const doctorNotice = {
      title: `CRITICAL ALERT · ${booking.code}`,
      body: `${booking.patient.name}: ${top.message}`,
      bookingId: booking.id,
      priority: "stat" as const,
      category: "clinical_alert" as const,
      metadata: { alertCode: top.code, news2Score: evaluated.news2Score, severity: "critical" },
    };
    await Promise.all([
      notifyAdmins(adminNotice),
      doctorId ? notifyUsers([doctorId], doctorNotice) : Promise.resolve(),
    ]);
  }

  return {
    news2Score: evaluated.news2Score,
    highestSeverity,
    createdAlerts,
  };
}
