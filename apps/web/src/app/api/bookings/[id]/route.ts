import { withAuth } from "@/server/auth";
import { loadForUser } from "@/server/bookings";
import { json } from "@/server/errors";
import { clinicalAlertToApi, clinicalReportToApi, type ClinicalAlertRow, type ClinicalReportRow } from "@/server/mappers";
import { extractBreakGlassToken, maskBookingForAdmin, verifyBreakGlassToken } from "@/server/phi-masking";
import { supabaseAdmin } from "@/server/supabase";

export const GET = withAuth<{ id: string }>(async (req, { user, params }) => {
  const booking = await loadForUser(user, params.id);
  const sb = supabaseAdmin();

  const [alertsRes, reportRes] = await Promise.all([
    sb.from("clinical_alerts").select("*").eq("booking_id", booking.id).order("created_at", { ascending: false }),
    sb.from("clinical_reports").select("*").eq("booking_id", booking.id).order("version", { ascending: false }).limit(5),
  ]);

  const alerts = ((alertsRes.data ?? []) as ClinicalAlertRow[]).map(clinicalAlertToApi);
  const clinicalReports = ((reportRes.data ?? []) as ClinicalReportRow[]).map(clinicalReportToApi);
  const activeAlertsCount = alerts.filter((a) => !a.resolvedAt).length;

  if (user.role === "admin") {
    const token = extractBreakGlassToken(req);
    const unlocked = verifyBreakGlassToken(token, { adminId: user.id, bookingId: booking.id });
    if (!unlocked) {
      return json({
        booking: {
          ...maskBookingForAdmin(booking, { activeAlertsCount }),
          // Tier 1 non-PHI alert severity/code metadata is visible for Ops safety triage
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
        },
      });
    }
    return json({
      booking: {
        ...booking,
        activeAlertsCount,
        alerts,
        clinicalReport: clinicalReports[0] ?? null,
        phiMasked: false,
      },
      clinicalReports,
    });
  }

  return json({
    booking: {
      ...booking,
      activeAlertsCount,
      alerts,
      clinicalReport: clinicalReports[0] ?? null,
    },
    clinicalReports,
  });
});
