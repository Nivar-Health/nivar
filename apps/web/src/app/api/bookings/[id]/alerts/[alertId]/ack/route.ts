import { z } from "zod";
import type { AlertSeverity } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { assertAssigned, loadForUser, publishBooking } from "@/server/bookings";
import { json, notFound } from "@/server/errors";
import { clinicalAlertToApi, type ClinicalAlertRow } from "@/server/mappers";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const schema = z.object({
  resolutionNote: z.string().trim().min(3, "Provide a clinical acknowledgement or escalation note").max(1000),
  action: z.enum(["acknowledged", "er_escalated"]).optional().default("acknowledged"),
});

/**
 * POST /api/bookings/[id]/alerts/[alertId]/ack
 * Closed-loop clinical red-flag acknowledgement or ER escalation with mandatory reason & audit log.
 * Returns updated booking enriched with current `alerts` & `activeAlertsCount` (PHI-masked for admin).
 */
export const POST = withAuth<{ id: string; alertId: string }>(
  async (req, { user, params }) => {
    const body = await parseBody(req, schema);
    const booking = await loadForUser(user, params.id);
    if (user.role === "doctor") assertAssigned(booking, user, "doctor");

    const sb = supabaseAdmin();
    const { data: existing, error: findErr } = await sb
      .from("clinical_alerts")
      .select("*")
      .eq("id", params.alertId)
      .eq("booking_id", booking.id)
      .maybeSingle();
    if (findErr) throw findErr;
    if (!existing) throw notFound("Clinical alert not found");

    const nowIso = new Date().toISOString();
    const { data: updatedAlert, error: updErr } = await sb
      .from("clinical_alerts")
      .update({
        acknowledged_by: user.id,
        acknowledged_at: nowIso,
        resolution_note: `[${body.action}] ${body.resolutionNote}`,
        resolved_at: nowIso,
      })
      .eq("id", params.alertId)
      .select("*")
      .single();
    if (updErr) throw updErr;

    // Fetch all alerts on this booking so UI gets authoritative open/resolved state
    const { data: allAlertRows } = await sb
      .from("clinical_alerts")
      .select("*")
      .eq("booking_id", booking.id)
      .order("created_at", { ascending: false });
    const alerts = ((allAlertRows ?? []) as ClinicalAlertRow[]).map(clinicalAlertToApi);
    const openAlerts = alerts.filter((a) => !a.resolvedAt);
    const activeAlertsCount = openAlerts.length;

    let nextSeverity: AlertSeverity = "none";
    if (openAlerts.some((a) => a.severity === "critical")) nextSeverity = "critical";
    else if (openAlerts.some((a) => a.severity === "warning")) nextSeverity = "warning";

    await sb.from("bookings").update({ highest_alert_severity: nextSeverity }).eq("id", booking.id);
    const payload = await publishBooking(booking.id);

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: body.action === "er_escalated" ? "ALERT_ER_ESCALATED" : "ALERT_ACKNOWLEDGED",
      resourceType: "clinical_alert",
      resourceId: params.alertId,
      reason: body.resolutionNote,
      metadata: { bookingId: booking.id, code: booking.code, alertCode: (existing as ClinicalAlertRow).code },
    });

    const responseBooking =
      user.role === "admin"
        ? {
            ...maskBookingForAdmin(payload, { activeAlertsCount }),
            alerts: alerts.map((a) => ({
              id: a.id,
              bookingId: a.bookingId,
              source: a.source,
              severity: a.severity,
              code: a.code,
              news2Score: a.news2Score,
              message: `${a.severity.toUpperCase()} clinical alert (${a.code}) — unlock clinical view for full reading`,
              acknowledgedBy: a.acknowledgedBy,
              acknowledgedAt: a.acknowledgedAt,
              resolvedAt: a.resolvedAt,
              createdAt: a.createdAt,
            })),
          }
        : { ...payload, alerts, activeAlertsCount };

    return json({ alert: clinicalAlertToApi(updatedAlert as ClinicalAlertRow), booking: responseBooking });
  },
  { roles: ["doctor", "admin"] },
);
