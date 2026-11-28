import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { loadBooking } from "@/server/bookings";
import { json } from "@/server/errors";
import { clinicalAlertToApi, clinicalReportToApi, type ClinicalAlertRow, type ClinicalReportRow } from "@/server/mappers";
import { createBreakGlassToken } from "@/server/phi-masking";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const schema = z.object({
  reason: z.string().trim().min(5, "Provide a specific operational/QA reason (at least 5 characters)").max(500),
});

/**
 * POST /api/admin/bookings/[id]/break-glass (Decision D6)
 * Audited 15-minute read-only Tier 2 clinical PHI unlock for Admin Ops / Clinical QA.
 * Writes `BREAK_GLASS_CLINICAL_VIEW` to immutable `audit_logs` and returns a signed
 * 15-minute unlockToken + full clinical data snapshot.
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const { reason } = await parseBody(req, schema);
    const booking = await loadBooking(params.id);
    const sb = supabaseAdmin();

    const [alertsRes, reportsRes] = await Promise.all([
      sb.from("clinical_alerts").select("*").eq("booking_id", booking.id).order("created_at", { ascending: false }),
      sb.from("clinical_reports").select("*").eq("booking_id", booking.id).order("version", { ascending: false }).limit(5),
    ]);

    const alerts = ((alertsRes.data ?? []) as ClinicalAlertRow[]).map(clinicalAlertToApi);
    const clinicalReports = ((reportsRes.data ?? []) as ClinicalReportRow[]).map(clinicalReportToApi);
    const { unlockToken, expiresAt } = createBreakGlassToken({ adminId: user.id, bookingId: booking.id });

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "BREAK_GLASS_CLINICAL_VIEW",
      resourceType: "booking",
      resourceId: booking.id,
      reason,
      metadata: { code: booking.code, expiresAt },
    });

    return json({
      unlockToken,
      expiresAt,
      clinical: {
        vitals: booking.vitals ?? null,
        ecg: booking.ecg ?? null,
        stethoscope: booking.stethoscope ?? null,
        report: booking.report ?? null,
        clinicalReport: clinicalReports[0] ?? null,
        clinicalReports,
        alerts,
      },
    });
  },
  { roles: ["admin"] },
);
