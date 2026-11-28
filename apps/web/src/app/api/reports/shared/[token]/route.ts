import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { userFromRequest } from "@/server/auth";
import { canAccessBooking } from "@/server/booking-status";
import { loadBooking } from "@/server/bookings";
import { badRequest, errorResponse, forbidden, json, notFound } from "@/server/errors";
import { clinicalReportToApi, type ClinicalReportRow } from "@/server/mappers";
import { storageAdapter } from "@/server/storage";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

interface ShareTokenRow {
  id: string;
  token_hash: string;
  report_id: string | null;
  booking_id: string;
  patient_birth_year: number | null;
  expires_at: string;
  accessed_at: string | null;
}

async function resolveValidToken(rawToken: string): Promise<ShareTokenRow> {
  if (!rawToken || rawToken.length < 16) throw notFound("Share link not found");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const { data, error } = await supabaseAdmin()
    .from("report_share_tokens")
    .select("*")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("This share link is invalid or has been revoked");
  const row = data as ShareTokenRow;
  if (Date.parse(row.expires_at) < Date.now()) {
    throw forbidden("This secure report link has expired after 30 minutes. Request a fresh link from Nivar Health.", "share_link_expired");
  }
  return row;
}

function birthYearMatches(provided: number, expected: number | null): boolean {
  if (!expected) return false;
  // Allow +/- 1 year tolerance when birth year was derived from integer age rather than DOB
  return Math.abs(provided - expected) <= 1;
}

async function deliverSharedReport(
  row: ShareTokenRow,
  opts: { format: "json" | "pdf"; actorId?: string | null; actorRole: "customer" | "doctor" | "admin" | "nurse" | "shared_link" },
) {
  const sb = supabaseAdmin();
  const booking = await loadBooking(row.booking_id);
  const { data: reportRow } = row.report_id
    ? await sb.from("clinical_reports").select("*").eq("id", row.report_id).maybeSingle()
    : await sb.from("clinical_reports").select("*").eq("booking_id", row.booking_id).eq("status", "signed").order("version", { ascending: false }).limit(1).maybeSingle();

  const clinicalReport = reportRow ? clinicalReportToApi(reportRow as ClinicalReportRow) : null;

  await Promise.all([
    sb.from("report_share_tokens").update({ accessed_at: new Date().toISOString() }).eq("id", row.id),
    writeAuditLog({
      actorId: opts.actorId ?? null,
      actorRole: opts.actorRole,
      action: "REPORT_SHARED_VIEWED",
      resourceType: "booking",
      resourceId: booking.id,
      metadata: { code: booking.code, shareTokenId: row.id, format: opts.format },
    }),
  ]);

  if (opts.format === "pdf") {
    const pdfFileId = clinicalReport?.pdfFileId || booking.report?.pdfFileId;
    if (!pdfFileId) throw notFound("Signed PDF not available for this report");
    const file = await storageAdapter.getFile(pdfFileId);
    return new NextResponse(new Uint8Array(file.bytes), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-length": String(file.sizeBytes),
        "content-disposition": `inline; filename="${file.filename}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }

  return json({
    verified: true,
    expiresAt: row.expires_at,
    booking: {
      id: booking.id,
      code: booking.code,
      scheduledDate: booking.scheduledDate,
      slot: booking.slot,
      patient: booking.patient,
      doctor: booking.doctor,
      nurse: booking.nurse,
      vitals: booking.vitals,
      ecg: booking.ecg ? { heartRate: booking.ecg.heartRate, rhythm: booking.ecg.rhythm, interpretation: booking.ecg.interpretation, capturedAt: booking.ecg.capturedAt } : null,
      stethoscope: booking.stethoscope ? { heartRate: booking.stethoscope.heartRate, findings: booking.stethoscope.findings, capturedAt: booking.stethoscope.capturedAt } : null,
      report: booking.report,
    },
    clinicalReport,
    hasPdf: Boolean(clinicalReport?.pdfFileId || booking.report?.pdfFileId),
  });
}

/**
 * GET /api/reports/shared/[token]
 * - Authenticated booking participant (customer/doctor/admin) gets immediate verified access.
 * - Unauthenticated caller with valid `?birthYear=YYYY` gets verified JSON or `?format=pdf`.
 * - Unauthenticated caller without `birthYear` receives non-PHI verification prompt metadata only.
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const row = await resolveValidToken(token);
    const url = new URL(req.url);
    const format = url.searchParams.get("format") === "pdf" ? "pdf" : "json";

    const user = await userFromRequest(req).catch(() => null);
    if (user) {
      const booking = await loadBooking(row.booking_id);
      if (canAccessBooking(user, booking)) {
        return await deliverSharedReport(row, { format, actorId: user.id, actorRole: user.role });
      }
    }

    const birthYearRaw = url.searchParams.get("birthYear");
    if (birthYearRaw) {
      const year = Number(birthYearRaw);
      if (!Number.isInteger(year) || year < 1900 || year > new Date().getUTCFullYear()) {
        throw badRequest("Enter a valid 4-digit birth year", "validation_error");
      }
      if (!birthYearMatches(year, row.patient_birth_year)) {
        throw forbidden("Birth year does not match our patient record", "verification_failed");
      }
      return await deliverSharedReport(row, { format, actorRole: "shared_link" });
    }

    // Non-PHI metadata for verification UI
    const booking = await loadBooking(row.booking_id);
    return json({
      requiresVerification: true,
      bookingCode: booking.code,
      expiresAt: row.expires_at,
      verificationHint: "Enter the patient's 4-digit birth year to unlock this clinical report.",
    });
  } catch (err) {
    return errorResponse(err);
  }
}

const verifySchema = z.object({
  birthYear: z.coerce.number().int().min(1900).max(2100),
  format: z.enum(["json", "pdf"]).optional().default("json"),
});

/** POST /api/reports/shared/[token] — verify 4-digit birth year and retrieve clinical report or PDF. */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const row = await resolveValidToken(token);
    const { birthYear, format } = await parseBody(req, verifySchema);
    if (!birthYearMatches(birthYear, row.patient_birth_year)) {
      throw forbidden("Birth year does not match our patient record", "verification_failed");
    }
    return await deliverSharedReport(row, { format, actorRole: "shared_link" });
  } catch (err) {
    return errorResponse(err);
  }
}
