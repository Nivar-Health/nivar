import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import {
  normalizePhone10,
  toAdminLabSampleDto,
  toAdminRegistrationDto,
  type CampConsultationRow,
  type CampEcgUploadRow,
  type CampLabSampleRow,
  type CampPrescriptionRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampReportRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { badRequest, conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Only the resident's own identity and contact details, plus the flat the desk collects
 * on arrival and the fasting state they report. Deliberately NOT here: money
 * (`/pricing`), tests (`/items`), status, slot, booking codes and clinical results —
 * each of those has its own audited flow, and a free-text editor would let the desk
 * quietly rewrite a financial or clinical record.
 */
const detailsSchema = z
  .object({
    patientName: z.string().trim().min(2, "Enter the resident's full name").max(80).optional(),
    patientAge: z.coerce.number().int().min(1, "Age must be between 1 and 120").max(120, "Age must be between 1 and 120").optional(),
    patientGender: z.enum(["male", "female", "other"]).optional(),
    phone: z.string().trim().max(20).optional(),
    email: z.string().trim().email("Enter a valid email address").max(160).or(z.literal("")).optional(),
    towerBlock: z.string().trim().max(40).optional(),
    flatNumber: z.string().trim().max(30).optional(),
    fastingPlan: z.enum(["fasting", "after_breakfast", "not_sure"]).optional(),
    reason: z.string().trim().max(300).optional().default(""),
  })
  .strict();

type DetailsBody = z.infer<typeof detailsSchema>;

/** The resident-facing columns this route is allowed to write, in DTO -> column order. */
const EDITABLE: ReadonlyArray<[keyof DetailsBody, string]> = [
  ["patientName", "patient_name"],
  ["patientAge", "patient_age"],
  ["patientGender", "patient_gender"],
  ["phone", "phone"],
  ["email", "email"],
  ["towerBlock", "tower_block"],
  ["flatNumber", "flat_number"],
  ["fastingPlan", "fasting_plan"],
];

/**
 * PATCH /api/admin/camps/[campId]/registrations/[id]/details (ADMIN ONLY)
 * Corrects a resident's own details after booking — a misheard name, a wrong age that would
 * skew lab reference ranges, a mistyped mobile that would send the report to a stranger,
 * or the flat number the desk collects when they walk in. Every change is audited
 * field-by-field with its before and after value.
 */
export const PATCH = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

    const body = await parseBody(req, detailsSchema);
    const sb = supabaseAdmin();

    const [{ data: campData }, { data: beforeRegData }] = await Promise.all([
      sb.from("camps").select("*").eq("id", params.campId).maybeSingle(),
      sb.from("camp_registrations").select("*").eq("id", params.id).eq("camp_id", params.campId).maybeSingle(),
    ]);
    if (!campData || !beforeRegData) throw notFound("Camp registration not found");

    const camp = campData as CampRow;
    const before = beforeRegData as CampRegistrationRow;

    if (before.status === "cancelled") {
      throw badRequest("This registration is cancelled — restore it before editing details.", "registration_cancelled");
    }

    const patch: Record<string, unknown> = {};
    const changed: Record<string, { from: unknown; to: unknown }> = {};

    for (const [key, column] of EDITABLE) {
      const raw = body[key];
      if (raw === undefined) continue;

      let next: string | number = raw as string | number;
      if (key === "phone") {
        const phone10 = normalizePhone10(String(raw));
        if (!phone10) throw badRequest("Enter a valid 10-digit Indian mobile number.", "validation_error");
        next = phone10;
      } else if (key === "email") {
        next = String(raw).trim().toLowerCase();
      }

      const current = (before as unknown as Record<string, unknown>)[column];
      // email is nullable in the DB; everything else here is a non-null text/int column.
      const stored = key === "email" ? (next === "" ? null : next) : next;
      if (String(stored ?? "") === String(current ?? "")) continue;

      patch[column] = stored;
      changed[key] = { from: current ?? null, to: stored };
    }

    if (Object.keys(patch).length === 0) {
      throw badRequest("Nothing to change — every field already holds this value.", "no_changes");
    }

    patch.version = Number(before.version) + 1;

    const { error: updateErr } = await sb.from("camp_registrations").update(patch).eq("id", before.id);
    if (updateErr) {
      // The camp's hard invariant: one free CBC per mobile number per camp.
      if (updateErr.code === "23505") {
        throw conflict(
          "That mobile number already has a free CBC registration at this camp. Use a different number, or cancel the duplicate first.",
          "free_cbc_already_claimed",
        );
      }
      throw updateErr;
    }

    const [
      { data: updatedRegData },
      { data: societyData },
      { data: slotData },
      { data: itemRows },
      { data: vitalsData },
      { data: consultData },
      { data: reportData },
      { data: sampleData },
      { data: ecgData },
      { data: rxRows },
      { data: docProfile },
    ] = await Promise.all([
      sb.from("camp_registrations").select("*").eq("id", before.id).single(),
      sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
      before.booked_slot_id
        ? sb.from("camp_slots").select("*").eq("id", before.booked_slot_id).maybeSingle()
        : Promise.resolve({ data: null }),
      sb
        .from("camp_registration_items")
        .select("*")
        .eq("registration_id", before.id)
        .order("created_at", { ascending: true }),
      sb.from("camp_vitals").select("*").eq("registration_id", before.id).maybeSingle(),
      sb.from("camp_consultations").select("*").eq("registration_id", before.id).maybeSingle(),
      sb.from("camp_reports").select("*").eq("registration_id", before.id).eq("is_latest", true).maybeSingle(),
      sb.from("camp_lab_samples").select("*").eq("registration_id", before.id).maybeSingle(),
      sb.from("camp_ecg_uploads").select("*").eq("registration_id", before.id).eq("is_latest", true).maybeSingle(),
      sb.from("camp_prescriptions").select("*").eq("registration_id", before.id).order("version", { ascending: true }),
      before.assigned_doctor_id
        ? sb.from("profiles").select("name").eq("id", before.assigned_doctor_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const updated = updatedRegData as CampRegistrationRow;
    const society = societyData as CampSocietyRow;
    const sampleRow = (sampleData as CampLabSampleRow | null) ?? null;
    const assignedDoctorName = (docProfile as { name?: string } | null)?.name ?? null;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_REGISTRATION_DETAILS_EDITED",
      resourceType: "camp_registration",
      resourceId: updated.id,
      metadata: {
        campId: camp.id,
        bookingCode: updated.booking_code,
        fields: Object.keys(changed),
        changed,
        reason: body.reason.trim(),
      },
    });

    void emitCampUpdated({
      campId: camp.id,
      registrationId: updated.id,
      bookingCode: updated.booking_code,
      status: updated.status,
      accountUserId: updated.account_user_id,
      reason: "details_edited",
    });

    return json({
      registration: toAdminRegistrationDto(updated, {
        camp,
        societyName: society.name,
        slot: (slotData as CampSlotRow | null) ?? null,
        items: (itemRows ?? []) as CampRegistrationItemRow[],
        vitals: (vitalsData as CampVitalsRow | null) ?? null,
        consultation: (consultData as CampConsultationRow | null) ?? null,
        latestReport: (reportData as CampReportRow | null) ?? null,
        latestEcg: (ecgData as CampEcgUploadRow | null) ?? null,
        prescriptions: (rxRows ?? []) as CampPrescriptionRow[],
        assignedDoctorName,
        labSample: sampleRow ? toAdminLabSampleDto(sampleRow, null) : null,
      }),
      changedFields: Object.keys(changed),
    });
  },
  { roles: ["admin"] },
);
