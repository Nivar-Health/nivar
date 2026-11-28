import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { idOf } from "@/server/booking-status";
import { assertAssigned, loadForUser, publishBooking } from "@/server/bookings";
import { buildSignedReportPdfBuffer, sha256Canonical, validateClinicalPublish } from "@/server/clinical-publish";
import { conflict, json, notFound } from "@/server/errors";
import { clinicalReportToApi, type ClinicalReportRow } from "@/server/mappers";
import { notifyUsers } from "@/server/realtime";
import { storageAdapter } from "@/server/storage";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const schema = z.object({
  addendumReason: z.string().trim().min(3, "Provide a reason for this clinical addendum").max(500),
  diagnosis: z.string().trim().max(500).optional(),
  summary: z.string().trim().max(5000).optional(),
  soap: z
    .object({
      chiefComplaint: z.string().trim().max(1000).optional(),
      hpi: z.string().trim().max(3000).optional(),
      examFindings: z.string().trim().max(3000).optional(),
      assessment: z.string().trim().max(2000).optional(),
      plan: z.string().trim().max(3000).optional(),
    })
    .optional(),
  prescription: z
    .array(
      z.object({
        medicine: z.string().trim().min(1).max(200),
        genericName: z.string().trim().max(200).optional(),
        dosage: z.string().trim().max(100).optional().default(""),
        frequency: z.string().trim().max(100).optional().default(""),
        duration: z.string().trim().max(100).optional().default(""),
        route: z.string().trim().max(60).optional(),
        notes: z.string().trim().max(500).optional().default(""),
      }),
    )
    .max(30)
    .optional(),
  advice: z.array(z.string().trim().max(500)).max(30).optional(),
  followUp: z.string().trim().max(500).optional(),
  followUpNeeded: z.boolean().optional(),
  emergencyReferral: z.boolean().optional(),
});

/**
 * POST /api/bookings/[id]/report/addendum
 * Issues a new immutable signed addendum linked to `parent_report_id`.
 * Never mutates the original signed report row (protected by Postgres immutability trigger).
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const body = await parseBody(req, schema);
    const booking = await loadForUser(user, params.id);
    assertAssigned(booking, user, "doctor");
    if (booking.status !== "completed") {
      throw conflict("Addenda can only be added after a clinical report has been published", "invalid_state");
    }

    const sb = supabaseAdmin();
    const { data: latestRow, error: loadErr } = await sb
      .from("clinical_reports")
      .select("*")
      .eq("booking_id", booking.id)
      .eq("status", "signed")
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (loadErr) throw loadErr;
    if (!latestRow) throw notFound("No signed clinical report found for this booking");

    const parent = clinicalReportToApi(latestRow as ClinicalReportRow);
    const nextVersion = parent.version + 1;
    const diagnosis = (body.diagnosis ?? parent.diagnosisText).trim();
    const summary = (body.summary ?? booking.report?.summary ?? "").trim();
    const soap = { ...parent.soap, ...(body.soap ?? {}) };
    const prescription = body.prescription ?? parent.prescription;
    const advice = body.advice ?? parent.advice;
    const followUp = body.followUp ?? parent.followUpText ?? "";
    const followUpNeeded = body.followUpNeeded ?? parent.followUpNeeded;
    const emergencyReferral = body.emergencyReferral ?? parent.emergencyReferral;

    const validation = validateClinicalPublish({
      doctor: user,
      telemedConsent: booking.telemedConsent ?? { granted: true, consentedBy: "patient", capturedAt: parent.signedAt ?? new Date().toISOString() },
      hasCapturedEcg: Boolean(booking.ecg),
      ecgSignedOff: parent.ecgSignedOff,
      ecgInterpretation: parent.ecgInterpretation,
      diagnosis,
      prescription,
    });

    const signedAt = new Date().toISOString();
    const contentSha256 = sha256Canonical({
      bookingId: booking.id,
      parentReportId: parent.id,
      version: nextVersion,
      addendumReason: body.addendumReason,
      diagnosis,
      summary,
      soap,
      prescription: validation.annotatedPrescription,
      advice,
      followUp,
      emergencyReferral,
      doctorId: user.id,
      doctorRegNo: user.registrationNo,
      signedAt,
    });

    const pdfBytes = buildSignedReportPdfBuffer({
      booking,
      doctor: user,
      version: nextVersion,
      isAddendum: true,
      addendumReason: body.addendumReason,
      signedAt,
      contentSha256,
      soap,
      diagnosis,
      icd10Codes: parent.icd10Codes,
      summary,
      ecgRhythm: parent.ecgRhythm,
      ecgInterpretation: parent.ecgInterpretation,
      stethInterpretation: parent.stethInterpretation,
      prescription: validation.annotatedPrescription,
      diagnosticOrders: parent.diagnosticOrders,
      rnOrders: parent.rnOrders,
      advice,
      followUp,
      emergencyReferral,
    });

    const storedPdf = await storageAdapter.putFile({
      bucket: "reports",
      filename: `${booking.code}-clinical-addendum-v${nextVersion}.pdf`,
      mimeType: "application/pdf",
      bytes: pdfBytes,
      uploadedBy: user.id,
      ownerBookingId: booking.id,
    });

    const { data: inserted, error: insErr } = await sb
      .from("clinical_reports")
      .insert({
        booking_id: booking.id,
        version: nextVersion,
        parent_report_id: parent.id,
        addendum_reason: body.addendumReason,
        status: "signed",
        soap,
        diagnosis_text: diagnosis,
        icd10_codes: parent.icd10Codes,
        ecg_interpretation: parent.ecgInterpretation,
        ecg_rhythm: parent.ecgRhythm,
        ecg_signed_off: parent.ecgSignedOff,
        steth_interpretation: parent.stethInterpretation,
        prescription: validation.annotatedPrescription,
        diagnostic_orders: parent.diagnosticOrders,
        rn_orders: parent.rnOrders,
        advice,
        follow_up_text: followUp || null,
        follow_up_needed: followUpNeeded,
        emergency_referral: emergencyReferral,
        doctor_id: user.id,
        doctor_reg_no_snapshot: user.registrationNo ?? null,
        doctor_qualification_snapshot: user.qualifications ?? null,
        doctor_council_snapshot: user.councilName ?? "Karnataka Medical Council",
        content_sha256: contentSha256,
        pdf_file_id: storedPdf.id,
        signed_at: signedAt,
      })
      .select("*")
      .single();
    if (insErr) throw insErr;

    const clinicalReport = clinicalReportToApi(inserted as ClinicalReportRow);

    await sb
      .from("bookings")
      .update({
        follow_up_needed: followUpNeeded,
        report: {
          ...(booking.report ?? {}),
          diagnosis,
          summary,
          soap,
          prescription: validation.annotatedPrescription,
          advice,
          followUp: followUp || undefined,
          followUpNeeded,
          emergencyReferral,
          contentSha256,
          pdfFileId: storedPdf.id,
          reportId: clinicalReport.id,
          version: nextVersion,
        },
      })
      .eq("id", booking.id);

    const payload = await publishBooking(booking.id);
    await Promise.all([
      writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "REPORT_ADDENDUM_SIGNED",
        resourceType: "clinical_report",
        resourceId: clinicalReport.id,
        reason: body.addendumReason,
        metadata: { bookingId: booking.id, parentReportId: parent.id, version: nextVersion, contentSha256 },
      }),
      notifyUsers([idOf(payload.customer)], {
        title: "Updated clinical addendum available",
        body: `${user.name} added an updated clinical note for visit ${booking.code}.`,
        bookingId: booking.id,
      }),
    ]);

    return json({ clinicalReport, pdfFileId: storedPdf.id, contentSha256, booking: payload }, 201);
  },
  { roles: ["doctor"] },
);
