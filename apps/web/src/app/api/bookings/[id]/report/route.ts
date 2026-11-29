import { z } from "zod";
import { populated, type Report } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { REPORT_DRAFT_STATUSES, REPORT_PUBLISH_STATUSES, idOf } from "@/server/booking-status";
import { assertAssigned, assertStatusIn, loadForUser, mergeJson, notifyStatusChange, publishBooking, transition } from "@/server/bookings";
import { buildSignedReportPdfBuffer, sha256Canonical, validateClinicalPublish } from "@/server/clinical-publish";
import { fireLifecycleEmail } from "@/server/email";
import { badRequest, json } from "@/server/errors";
import { clinicalReportToApi, type ClinicalReportRow } from "@/server/mappers";
import { storageAdapter } from "@/server/storage";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";
import { fireWhatsAppTemplate } from "@/server/whatsapp";

const rxItemSchema = z.object({
  medicine: z.string().trim().min(1, "Medicine name is required").max(200),
  genericName: z.string().trim().max(200).optional(),
  dosage: z.string().trim().max(100).optional().default(""),
  frequency: z.string().trim().max(100).optional().default(""),
  duration: z.string().trim().max(100).optional().default(""),
  route: z.string().trim().max(60).optional(),
  timing: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).optional().default(""),
  rnAttested: z.boolean().optional(),
});

const soapSchema = z
  .object({
    chiefComplaint: z.string().trim().max(1000).optional(),
    hpi: z.string().trim().max(3000).optional(),
    examFindings: z.string().trim().max(3000).optional(),
    assessment: z.string().trim().max(2000).optional(),
    plan: z.string().trim().max(3000).optional(),
  })
  .optional();

const reportSchema = z.object({
  diagnosis: z.string().trim().max(500).optional(),
  summary: z.string().trim().max(5000).optional(),
  soap: soapSchema,
  icd10Codes: z.array(z.string().trim().max(20)).max(20).optional(),
  ecgRhythm: z.string().trim().max(160).optional(),
  ecgInterpretation: z.string().trim().max(1000).optional(),
  ecgSignedOff: z.boolean().optional(),
  stethInterpretation: z.string().trim().max(1000).optional(),
  prescription: z.array(rxItemSchema).max(30).optional(),
  diagnosticOrders: z
    .array(
      z.object({
        test: z.string().trim().min(1).max(200),
        priority: z.enum(["routine", "urgent"]).optional().default("routine"),
        notes: z.string().trim().max(400).optional(),
      }),
    )
    .max(20)
    .optional(),
  rnOrders: z
    .array(
      z.object({
        instruction: z.string().trim().min(1).max(300),
        route: z.string().trim().max(60).optional(),
        dose: z.string().trim().max(100).optional(),
        postDoseObsMin: z.number().int().min(0).max(120).optional(),
        attested: z.boolean().optional(),
      }),
    )
    .max(20)
    .optional(),
  advice: z.array(z.string().trim().max(500)).max(30).optional(),
  followUp: z.string().trim().max(500).optional(),
  followUpNeeded: z.boolean().optional(),
  emergencyReferral: z.boolean().optional(),
  publish: z.boolean().optional().default(false),
});

export const PUT = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const { publish, ...fields } = await parseBody(req, reportSchema);
    const booking = await loadForUser(user, params.id);
    assertAssigned(booking, user, "doctor");
    if (fields.advice) fields.advice = fields.advice.filter(Boolean);

    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) patch[k] = v;
    const merged = { ...(booking.report ?? {}), ...patch } as Report;

    // Draft autosave path
    if (!publish) {
      assertStatusIn(booking, REPORT_DRAFT_STATUSES, "Editing the report");
      if (!Object.keys(patch).length) throw badRequest("Nothing to save", "empty_report");

      // If doctor updated ECG interpretation fields in draft, mirror onto booking.ecg as well
      if (booking.ecg && (fields.ecgRhythm !== undefined || fields.ecgInterpretation !== undefined || fields.ecgSignedOff !== undefined)) {
        const nextEcg = {
          ...booking.ecg,
          ...(fields.ecgRhythm !== undefined ? { rhythm: fields.ecgRhythm } : {}),
          ...(fields.ecgInterpretation !== undefined ? { interpretation: fields.ecgInterpretation } : {}),
          ...(fields.ecgSignedOff !== undefined ? { doctorSignedOff: fields.ecgSignedOff } : {}),
        };
        await supabaseAdmin().from("bookings").update({ ecg: nextEcg }).eq("id", booking.id);
      }

      const updated = await mergeJson(booking, "report", patch, {
        statuses: REPORT_DRAFT_STATUSES,
        action: "Editing the report",
      });
      return json({ booking: updated });
    }

    // Publish path: enforce TPG 2020 + Clinical Safety hard blocks
    assertStatusIn(booking, REPORT_PUBLISH_STATUSES, "Publishing the report");

    const diagnosis = (fields.diagnosis ?? booking.report?.diagnosis ?? "").trim();
    const summary = (fields.summary ?? booking.report?.summary ?? "").trim();
    const soap = fields.soap ?? booking.report?.soap ?? {};
    const icd10Codes = fields.icd10Codes ?? booking.report?.icd10Codes ?? [];
    const prescription = fields.prescription ?? booking.report?.prescription ?? [];
    const diagnosticOrders = fields.diagnosticOrders ?? booking.report?.diagnosticOrders ?? [];
    const rnOrders = fields.rnOrders ?? booking.report?.rnOrders ?? [];
    const advice = fields.advice ?? booking.report?.advice ?? [];
    const followUp = fields.followUp ?? booking.report?.followUp ?? "";
    const followUpNeeded = fields.followUpNeeded ?? booking.report?.followUpNeeded ?? Boolean(followUp.trim());
    const emergencyReferral = fields.emergencyReferral ?? booking.report?.emergencyReferral ?? false;
    const ecgRhythm = fields.ecgRhythm ?? booking.report?.ecgRhythm ?? booking.ecg?.rhythm ?? null;
    const ecgInterpretation = fields.ecgInterpretation ?? booking.report?.ecgInterpretation ?? booking.ecg?.interpretation ?? null;
    const ecgSignedOff = fields.ecgSignedOff ?? booking.report?.ecgSignedOff ?? Boolean(booking.ecg?.doctorSignedOff);
    const stethInterpretation = fields.stethInterpretation ?? booking.report?.stethInterpretation ?? null;

    const validation = validateClinicalPublish({
      doctor: user,
      telemedConsent: booking.telemedConsent,
      hasCapturedEcg: Boolean(booking.ecg),
      ecgSignedOff,
      ecgInterpretation,
      diagnosis,
      prescription,
    });

    const signedAt = new Date().toISOString();
    const canonicalPayload = {
      bookingId: booking.id,
      bookingCode: booking.code,
      version: 1,
      doctorId: user.id,
      doctorName: user.name,
      doctorRegNo: user.registrationNo,
      doctorQualifications: user.qualifications,
      doctorCouncil: user.councilName || "Karnataka Medical Council",
      patient: booking.patient,
      vitals: booking.vitals ?? null,
      ecg: booking.ecg
        ? { heartRate: booking.ecg.heartRate, rhythm: ecgRhythm, interpretation: ecgInterpretation, signedOff: ecgSignedOff }
        : null,
      stethInterpretation,
      soap,
      diagnosis,
      icd10Codes,
      summary,
      prescription: validation.annotatedPrescription,
      diagnosticOrders,
      rnOrders,
      advice,
      followUp,
      followUpNeeded,
      emergencyReferral,
      signedAt,
    };
    const contentSha256 = sha256Canonical(canonicalPayload);

    // Generate TPG 2020 Annexure-2 PDF & store privately in file_objects
    const pdfBytes = buildSignedReportPdfBuffer({
      booking,
      doctor: user,
      version: 1,
      signedAt,
      contentSha256,
      soap,
      diagnosis,
      icd10Codes,
      summary,
      ecgRhythm,
      ecgInterpretation,
      stethInterpretation,
      prescription: validation.annotatedPrescription,
      diagnosticOrders,
      rnOrders,
      advice,
      followUp,
      emergencyReferral,
    });

    const storedPdf = await storageAdapter.putFile({
      bucket: "reports",
      filename: `${booking.code}-clinical-report-v1.pdf`,
      mimeType: "application/pdf",
      bytes: pdfBytes,
      uploadedBy: user.id,
      ownerBookingId: booking.id,
    });

    // Save immutable signed clinical_reports record
    const { data: reportRow, error: repErr } = await supabaseAdmin()
      .from("clinical_reports")
      .insert({
        booking_id: booking.id,
        version: 1,
        status: "signed",
        soap,
        diagnosis_text: diagnosis,
        icd10_codes: icd10Codes,
        ecg_interpretation: ecgInterpretation,
        ecg_rhythm: ecgRhythm,
        ecg_signed_off: ecgSignedOff,
        steth_interpretation: stethInterpretation,
        prescription: validation.annotatedPrescription,
        diagnostic_orders: diagnosticOrders,
        rn_orders: rnOrders,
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
    if (repErr) throw repErr;

    const clinicalReport = clinicalReportToApi(reportRow as ClinicalReportRow);

    const finalReport: Report = {
      ...merged,
      diagnosis,
      summary,
      soap,
      icd10Codes,
      ecgRhythm: ecgRhythm ?? undefined,
      ecgInterpretation: ecgInterpretation ?? undefined,
      ecgSignedOff,
      stethInterpretation: stethInterpretation ?? undefined,
      prescription: validation.annotatedPrescription,
      diagnosticOrders,
      rnOrders,
      advice,
      followUp: followUp || undefined,
      followUpNeeded,
      emergencyReferral,
      publishedAt: signedAt,
      status: "published",
      contentSha256,
      pdfFileId: storedPdf.id,
      reportId: clinicalReport.id,
      version: 1,
    };

    const bookingPatch: Record<string, unknown> = {
      report: finalReport,
      follow_up_needed: followUpNeeded,
    };
    if (booking.ecg) {
      bookingPatch.ecg = {
        ...booking.ecg,
        rhythm: ecgRhythm,
        interpretation: ecgInterpretation,
        doctorSignedOff: true,
      };
    }

    await transition(booking, "completed", {
      actor: user,
      via: "report",
      set: bookingPatch,
    });

    const payload = await publishBooking(booking.id);
    await Promise.all([
      notifyStatusChange("completed", payload, user),
      writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "REPORT_SIGNED",
        resourceType: "clinical_report",
        resourceId: clinicalReport.id,
        metadata: {
          bookingId: booking.id,
          code: booking.code,
          version: 1,
          contentSha256,
          pdfFileId: storedPdf.id,
          doctorRegNo: user.registrationNo,
          doctorQualifications: user.qualifications,
          rxCount: validation.annotatedPrescription.length,
        },
      }),
    ]);

    // DPDP-safe zero-PHI doorbell email + WhatsApp (portal link only — zero diagnosis/Rx/vitals in message)
    const customer = populated(payload.customer);
    const customerId = idOf(payload.customer);
    fireLifecycleEmail({
      templateKey: "report_ready",
      toEmail: customer?.email,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `email:report_ready:${payload.id}:v1`,
      vars: {
        firstName: (customer?.name || payload.patient.name).split(" ")[0],
        doctorName: user.name,
        bookingCode: payload.code,
        bookingId: payload.id,
      },
    });
    fireWhatsAppTemplate({
      templateName: "nivar_report_ready_secure",
      phone10: customer?.phone,
      bodyParams: [payload.code],
      buttonUrlParam: payload.id,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `wa:report_ready:${payload.id}:v1`,
    });

    return json({
      booking: payload,
      clinicalReport,
      pdfFileId: storedPdf.id,
      contentSha256,
      tpgWarnings: validation.tpgWarnings,
    });
  },
  { roles: ["doctor"] },
);
