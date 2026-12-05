import { z } from "zod";
import { CAMP_PRESCRIPTION_STAGE_LABELS, type CampPrescriptionStage } from "@/lib/camp-types";
import { generateClinicalReportPdf } from "@/lib/pdf-report";
import { validatePrescriptionList } from "@/lib/tpg-formulary";
import type { DiagnosticOrder, PrescriptionItem, Vitals } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import {
  deduplicateOverlappingCampCatalogIds,
  mapCampRpcError,
  toCampPrescriptionDto,
  toCampVitalsDto,
  validateSafeMeetUrl,
  type CampEcgUploadRow,
  type CampPrescriptionRow,
  type CampRegistrationRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { storeCampPrescriptionPdf } from "@/server/camp-storage";
import { sha256Canonical } from "@/server/clinical-publish";
import { conflict, json, notFound, unprocessable } from "@/server/errors";
import { notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const medicationSchema = z.object({
  medicine: z.string().trim().min(1, "Enter medicine name").max(160),
  genericName: z.string().trim().max(160).optional(),
  dosage: z.string().trim().max(80).optional().default(""),
  frequency: z.string().trim().max(80).optional().default("1-0-0-1"),
  duration: z.string().trim().max(80).optional().default("5 days"),
  route: z.string().trim().max(60).optional(),
  timing: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(240).optional(),
  rnAttested: z.boolean().optional(),
});

const createPrescriptionSchema = z.object({
  rxStage: z.enum(["initial", "post_test", "follow_up", "addendum"]).optional(),
  meetUrl: z.string().trim().max(500).nullable().optional(),
  chiefComplaints: z.string().trim().max(1000).optional().default(""),
  clinicalFindings: z.string().trim().max(1500).optional().default(""),
  diagnosisText: z.string().trim().min(2, "Enter a clinical diagnosis before signing").max(500),
  icd10Codes: z.array(z.string().trim().min(1).max(16)).max(12).optional().default([]),
  medications: z.array(medicationSchema).max(30).optional().default([]),
  recommendedTests: z.array(z.string().trim().min(1).max(160)).max(25).optional().default([]),
  recommendedCatalogItemIds: z.array(z.string().uuid()).max(20).optional().default([]),
  addCatalogItemIds: z.array(z.string().uuid()).max(20).optional().default([]),
  advice: z.array(z.string().trim().min(1).max(240)).max(20).optional().default([]),
  followUpText: z.string().trim().max(400).nullable().optional(),
  followUpNeeded: z.boolean().optional().default(false),
  emergencyReferral: z.boolean().optional().default(false),
  notesForPatient: z.string().trim().max(1200).optional().default(""),
});

/**
 * GET /api/admin/camps/[campId]/registrations/[id]/prescriptions
 * Returns the full chronological prescription history (Rx #1, Rx #2, ...) for a camp resident.
 */
export const GET = withAuth<{ campId: string; id: string }>(
  async (_req, { params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

    const sb = supabaseAdmin();
    const { data: regData } = await sb
      .from("camp_registrations")
      .select("id")
      .eq("id", params.id)
      .eq("camp_id", params.campId)
      .maybeSingle();
    if (!regData) throw notFound("Camp registration not found");

    const { data: rxRows, error } = await sb
      .from("camp_prescriptions")
      .select("*")
      .eq("registration_id", params.id)
      .order("version", { ascending: true });
    if (error) throw error;

    return json({
      prescriptions: ((rxRows ?? []) as CampPrescriptionRow[]).map(toCampPrescriptionDto),
    });
  },
  { roles: ["admin", "doctor", "nurse"] },
);

/**
 * POST /api/admin/camps/[campId]/registrations/[id]/prescriptions (DOCTOR ONLY)
 * Issues and cryptographically seals a new immutable digital prescription (Rx #1, Rx #2, ...).
 * Supports multi-prescription journeys: e.g., Rx #1 (Initial Consultation) recommends lab tests,
 * and Rx #2 (Post-Test Review) prescribes definitive therapy once lab/ECG reports arrive.
 */
export const POST = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

    const body = await parseBody(req, createPrescriptionSchema);

    // 1. Validate medications against TPG 2020 formulary (hard-blocks Schedule X / NDPS)
    const rxValidation = validatePrescriptionList(body.medications as PrescriptionItem[]);
    if (!rxValidation.valid) {
      const names = rxValidation.blockedItems.map((b) => b.medicine).join(", ");
      throw unprocessable(
        `Prohibited medication under Telemedicine Practice Guidelines 2020 (Schedule X / NDPS): ${names}`,
        "prohibited_medication",
        { blockedItems: rxValidation.blockedItems },
      );
    }

    const sb = supabaseAdmin();
    const [
      { data: campData },
      { data: regData },
      { data: vitalsData },
      { data: ecgData },
      { data: existingRxRows, error: rxListErr },
    ] = await Promise.all([
      sb.from("camps").select("*").eq("id", params.campId).maybeSingle(),
      sb
        .from("camp_registrations")
        .select("*")
        .eq("id", params.id)
        .eq("camp_id", params.campId)
        .maybeSingle(),
      sb.from("camp_vitals").select("*").eq("registration_id", params.id).maybeSingle(),
      sb
        .from("camp_ecg_uploads")
        .select("*")
        .eq("registration_id", params.id)
        .eq("is_latest", true)
        .maybeSingle(),
      sb
        .from("camp_prescriptions")
        .select("id, version")
        .eq("registration_id", params.id)
        .order("version", { ascending: false }),
    ]);

    if (rxListErr) throw rxListErr;
    if (!campData || !regData) throw notFound("Camp registration not found");

    const camp = campData as CampRow;
    const reg = regData as CampRegistrationRow;
    if (reg.status === "cancelled") {
      throw conflict("Cannot sign a prescription for a cancelled registration.", "invalid_state");
    }

    const [{ data: societyData }, { data: slotData }] = await Promise.all([
      sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
      reg.booked_slot_id
        ? sb.from("camp_slots").select("*").eq("id", reg.booked_slot_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const society = societyData as CampSocietyRow;
    const slot = (slotData as CampSlotRow | null) ?? null;
    const vitalsRow = (vitalsData as CampVitalsRow | null) ?? null;
    const ecgRow = (ecgData as CampEcgUploadRow | null) ?? null;

    const latestExisting = ((existingRxRows ?? []) as Array<{ id: string; version: number }>)[0] ?? null;
    const nextVersion = (latestExisting?.version ?? 0) + 1;
    const parentPrescriptionId = latestExisting?.id ?? null;
    const rxStage: CampPrescriptionStage =
      body.rxStage ?? (nextVersion === 1 ? "initial" : "post_test");
    const meetUrl =
      body.meetUrl !== undefined
        ? validateSafeMeetUrl(body.meetUrl)
        : (reg.consult_meet_url ?? camp.default_meet_url ?? null);

    // 2. Optionally attach recommended camp catalog items directly to the resident's camp pass
    let addedTestsCount = 0;
    const allRecommendedCatalogIds = [
      ...new Set([...body.recommendedCatalogItemIds, ...body.addCatalogItemIds]),
    ];

    // Hydrate readable names for any recommended catalog items so they also appear on the PDF Rx
    const mergedRecommendedTests = [...body.recommendedTests];
    if (allRecommendedCatalogIds.length > 0) {
      const { data: catRows } = await sb
        .from("camp_catalog_items")
        .select("id, name")
        .eq("camp_id", camp.id)
        .in("id", allRecommendedCatalogIds);
      const existingLower = new Set(mergedRecommendedTests.map((t) => t.toLowerCase()));
      for (const c of (catRows ?? []) as Array<{ id: string; name: string }>) {
        if (!existingLower.has(c.name.toLowerCase())) {
          mergedRecommendedTests.push(c.name);
          existingLower.add(c.name.toLowerCase());
        }
      }
    }

    if (body.addCatalogItemIds.length > 0) {
      const { data: existingItemRows } = await sb
        .from("camp_registration_items")
        .select("catalog_item_id")
        .eq("registration_id", reg.id);
      const existingCatalogIds = ((existingItemRows ?? []) as Array<{ catalog_item_id: string }>).map(
        (r) => r.catalog_item_id,
      );
      const safeAddIds = await deduplicateOverlappingCampCatalogIds(
        camp.id,
        body.addCatalogItemIds,
        existingCatalogIds,
      );
      if (safeAddIds.length > 0) {
        const { data: addRes, error: addErr } = await sb.rpc("add_camp_registration_items", {
          p_registration_id: reg.id,
          p_catalog_item_ids: safeAddIds,
          p_added_via: "doctor_consult",
          p_actor_id: user.id,
        });
        if (addErr) {
          const mapped = mapCampRpcError(addErr);
          if (mapped) throw mapped;
          throw addErr;
        }
        addedTestsCount = (addRes as { addedCount?: number } | null)?.addedCount ?? 0;
      }
    }

    // 3. Build deterministic SHA-256 seal + vector PDF
    const nowIso = new Date().toISOString();
    const doctorName = user.name || "Nivar Consulting Doctor";
    const doctorQualification = (user.qualifications || "MBBS").trim();
    const doctorRegNo = (user.registrationNo || "RMP-VERIFIED").trim();
    const doctorCouncil = (user.councilName || "State Medical Council").trim();
    const vitalsDto = vitalsRow ? toCampVitalsDto(vitalsRow) : null;

    const sealPayload = {
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      version: nextVersion,
      rxStage,
      parentPrescriptionId,
      signedAt: nowIso,
      doctor: {
        id: user.id,
        name: doctorName,
        qualification: doctorQualification,
        regNo: doctorRegNo,
        council: doctorCouncil,
      },
      patient: {
        name: reg.patient_name,
        age: reg.patient_age,
        gender: reg.patient_gender,
      },
      chiefComplaints: body.chiefComplaints,
      clinicalFindings: body.clinicalFindings,
      diagnosisText: body.diagnosisText,
      icd10Codes: body.icd10Codes,
      medications: rxValidation.annotated,
      recommendedTests: mergedRecommendedTests,
      advice: body.advice,
      followUpText: body.followUpText ?? null,
      followUpNeeded: body.followUpNeeded,
      emergencyReferral: body.emergencyReferral,
      notesForPatient: body.notesForPatient,
    };
    const contentSha256 = sha256Canonical(sealPayload);

    const pdfVitals: Vitals | null = vitalsDto
      ? {
          bpSystolic: vitalsDto.bpSystolic ?? undefined,
          bpDiastolic: vitalsDto.bpDiastolic ?? undefined,
          spo2: vitalsDto.spo2 ?? undefined,
          heartRate: vitalsDto.heartRateBpm ?? undefined,
          temperatureF: vitalsDto.temperatureF ?? undefined,
          sugar: vitalsDto.sugarMgDl ?? undefined,
          sugarType: vitalsDto.sugarType ?? undefined,
          weightKg: vitalsDto.weightKg ?? undefined,
          recordedAt: vitalsDto.recordedAt,
        }
      : null;

    const diagnosticOrders: DiagnosticOrder[] = mergedRecommendedTests.map((test) => ({
      test,
      priority: "routine",
    }));

    const addressParts = [
      society.name,
      reg.tower_block ? `Tower ${reg.tower_block}` : "",
      reg.flat_number ? `Flat ${reg.flat_number}` : "",
      society.city,
    ].filter(Boolean);

    const pdfBytes = generateClinicalReportPdf({
      reportCode: `${reg.booking_code}-RX${nextVersion}`,
      version: nextVersion,
      isAddendum: nextVersion > 1,
      addendumReason: nextVersion > 1 ? CAMP_PRESCRIPTION_STAGE_LABELS[rxStage] : null,
      signedAt: nowIso,
      contentSha256,
      doctor: {
        name: doctorName,
        qualifications: doctorQualification,
        registrationNo: doctorRegNo,
        councilName: doctorCouncil,
        specialization: user.specialization ?? "General Medicine",
        hprId: user.hprId ?? null,
      },
      patient: {
        name: reg.patient_name,
        age: reg.patient_age,
        gender: reg.patient_gender,
        relation: reg.family_member_relation,
        phone: reg.phone,
      },
      visit: {
        scheduledDate: camp.camp_date || nowIso.slice(0, 10),
        slot: slot?.label || "Society Health Camp",
        addressSummary: addressParts.join(", "),
        telemedConsentAt: nowIso,
      },
      vitals: pdfVitals,
      ecg: ecgRow
        ? {
            heartRate: ecgRow.heart_rate_bpm ?? undefined,
            rhythm: ecgRow.rhythm_note || "12-Lead ECG on file",
            interpretation: ecgRow.admin_notes || null,
            capturedAt: ecgRow.uploaded_at,
          }
        : null,
      soap: {
        chiefComplaint: body.chiefComplaints || undefined,
        examFindings: body.clinicalFindings || undefined,
        assessment: body.diagnosisText,
        plan: body.notesForPatient || undefined,
      },
      diagnosis: body.diagnosisText,
      icd10Codes: body.icd10Codes,
      summary:
        body.notesForPatient ||
        `${CAMP_PRESCRIPTION_STAGE_LABELS[rxStage]} issued during ${camp.title}.`,
      prescription: rxValidation.annotated,
      diagnosticOrders,
      advice: body.advice,
      followUp: body.followUpText ?? null,
      emergencyReferral: body.emergencyReferral,
    });

    const storedPdf = await storeCampPrescriptionPdf({
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      version: nextVersion,
      bytes: pdfBytes,
      uploadedBy: user.id,
    });

    // 4. Insert immutable signed prescription row
    const { data: insertedRx, error: insErr } = await sb
      .from("camp_prescriptions")
      .insert({
        registration_id: reg.id,
        camp_id: camp.id,
        version: nextVersion,
        rx_stage: rxStage,
        parent_prescription_id: parentPrescriptionId,
        status: "signed",
        meet_url: meetUrl,
        chief_complaints: body.chiefComplaints,
        clinical_findings: body.clinicalFindings,
        diagnosis_text: body.diagnosisText,
        icd10_codes: body.icd10Codes,
        medications: rxValidation.annotated,
        recommended_tests: mergedRecommendedTests,
        recommended_catalog_item_ids: allRecommendedCatalogIds,
        advice: body.advice,
        follow_up_text: body.followUpText ?? null,
        follow_up_needed: body.followUpNeeded,
        emergency_referral: body.emergencyReferral,
        notes_for_patient: body.notesForPatient,
        vitals_snapshot: vitalsDto ?? null,
        doctor_id: user.id,
        doctor_name_snapshot: doctorName,
        doctor_reg_no_snapshot: doctorRegNo,
        doctor_qualification_snapshot: doctorQualification,
        doctor_council_snapshot: doctorCouncil,
        content_sha256: contentSha256,
        pdf_file_id: storedPdf.fileObjectId,
        signed_at: nowIso,
      })
      .select("*")
      .single();
    if (insErr) throw insErr;

    // 5. Keep camp_consultations summary synced for analytics & pass overview
    await sb
      .from("camp_consultations")
      .upsert(
        {
          registration_id: reg.id,
          camp_id: camp.id,
          doctor_id: user.id,
          doctor_name_snapshot: doctorName,
          consult_timing:
            nextVersion > 1 ? "both" : rxStage === "post_test" ? "post_test" : "pre_test",
          chief_complaints: body.chiefComplaints,
          clinical_summary: `${body.diagnosisText}${body.notesForPatient ? ` — ${body.notesForPatient}` : ""}`.slice(
            0,
            1200,
          ),
          recommended_catalog_item_ids: allRecommendedCatalogIds,
          follow_up_recommended: body.followUpNeeded,
          follow_up_note: body.followUpText ?? null,
          consulted_at: nowIso,
        },
        { onConflict: "registration_id" },
      );

    // 6. Advance registration status & append timeline entry
    const revivingFromNoShow = reg.status === "no_show";
    const shouldAdvance = ["confirmed", "checked_in", "vitals_done", "no_show"].includes(reg.status);
    const nextStatus = shouldAdvance ? "doctor_consulted" : reg.status;
    const timeline = Array.isArray(reg.timeline) ? [...reg.timeline] : [];
    timeline.push({
      status: shouldAdvance ? "doctor_consulted" : reg.status,
      at: nowIso,
      by: doctorName,
      note:
        nextVersion === 1
          ? `Prescription #1 (${CAMP_PRESCRIPTION_STAGE_LABELS[rxStage]}) signed by ${doctorName}.`
          : `Prescription #${nextVersion} (${CAMP_PRESCRIPTION_STAGE_LABELS[rxStage]}) signed by ${doctorName}.`,
    });

    const regPatch: Record<string, unknown> = {
      status: nextStatus,
      ...(revivingFromNoShow ? { free_cbc_granted: false } : {}),
      actual_checkin_at: reg.actual_checkin_at ?? nowIso,
      checked_in_by: reg.checked_in_by ?? user.id,
      consult_completed_at: nowIso,
      assigned_doctor_id: reg.assigned_doctor_id ?? user.id,
      assigned_doctor_at: reg.assigned_doctor_at ?? nowIso,
      timeline,
      version: (reg.version ?? 1) + 1,
    };

    const { error: regUpdErr } = await sb
      .from("camp_registrations")
      .update(regPatch)
      .eq("id", reg.id);
    if (regUpdErr) {
      const mapped = mapCampRpcError(regUpdErr);
      if (mapped) throw mapped;
      throw regUpdErr;
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_PRESCRIPTION_SIGNED",
      resourceType: "camp_prescription",
      resourceId: (insertedRx as CampPrescriptionRow).id,
      metadata: {
        campId: camp.id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        version: nextVersion,
        rxStage,
        medicationCount: rxValidation.annotated.length,
        recommendedTestsCount: mergedRecommendedTests.length,
        addedTestsCount,
        contentSha256,
      },
    });

    if (reg.account_user_id) {
      void notifyUsers([reg.account_user_id], {
        title:
          nextVersion === 1
            ? "Your doctor prescription is ready"
            : `Updated prescription (Rx #${nextVersion}) is ready`,
        body: `${doctorName} has issued your ${CAMP_PRESCRIPTION_STAGE_LABELS[rxStage].toLowerCase()} for ${reg.booking_code}. Tap to view and download.`,
        category: "camp",
        href: `/app/camp/${reg.id}`,
        metadata: {
          campId: camp.id,
          registrationId: reg.id,
          prescriptionVersion: nextVersion,
        },
      }).catch(() => {});
    }

    void emitCampUpdated({
      campId: camp.id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: nextStatus,
      accountUserId: reg.account_user_id,
      reason: "prescription_signed",
    });

    return json(
      {
        prescription: toCampPrescriptionDto(insertedRx as CampPrescriptionRow),
        addedTestsCount,
        tpgWarnings: rxValidation.warnings,
      },
      201,
    );
  },
  { roles: ["doctor"] },
);
