import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { notifyCampCheckedIn } from "@/server/camp-notifications";
import {
  mapCampRpcError,
  toAdminRegistrationDto,
  type CampConsultationRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampReportRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const checkInSchema = z.object({
  earlyArrivalOverride: z.boolean().optional(),
  note: z.string().trim().max(240).optional(),
});

/**
 * POST /api/admin/camps/[campId]/registrations/[id]/check-in
 * 1-click verify & check-in at canopy desk with early/off-slot arrival override tracking.
 */
export const POST = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) throw notFound("Camp registration not found");
    const body = await parseBody(req, checkInSchema);
    const sb = supabaseAdmin();

    const [{ data: campData }, { data: regData }] = await Promise.all([
      sb.from("camps").select("*").eq("id", params.campId).maybeSingle(),
      sb
        .from("camp_registrations")
        .select("*")
        .eq("id", params.id)
        .eq("camp_id", params.campId)
        .maybeSingle(),
    ]);
    if (!campData || !regData) throw notFound("Camp registration not found");

    const camp = campData as CampRow;
    const reg = regData as CampRegistrationRow;

    if (reg.status === "cancelled") {
      throw conflict("Cancelled registrations cannot be checked in.", "invalid_state");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const varianceMin = reg.booked_slot_start_at
      ? Math.round((now.getTime() - Date.parse(reg.booked_slot_start_at)) / 60_000)
      : 0;
    const isEarlyOverride = Boolean(body.earlyArrivalOverride || varianceMin < -15);

    const revivingFromNoShow = reg.status === "no_show";
    const existingTimeline = Array.isArray(reg.timeline) ? reg.timeline : [];
    const checkInNote =
      body.note ||
      (revivingFromNoShow && reg.free_cbc_granted
        ? "Checked in after prior no-show (Free CBC quota had been released on no-show)"
        : isEarlyOverride
          ? "Checked in early at camp desk (queue clear)"
          : "Checked in at Nivar camp desk");

    const shouldAdvanceStatus = reg.status === "confirmed" || revivingFromNoShow;
    const nextStatus = shouldAdvanceStatus ? "checked_in" : reg.status;

    const { data: updated, error: updErr } = await sb
      .from("camp_registrations")
      .update({
        status: nextStatus,
        // `cancel_camp_registration(..., 'no_show')` already released the 100-cap Free CBC quota;
        // clear `free_cbc_granted` on revival so `free_cbc_claimed_count` never drifts and the
        // partial unique index cannot throw an unhandled 23505.
        ...(revivingFromNoShow ? { free_cbc_granted: false } : {}),
        actual_checkin_at: reg.actual_checkin_at ?? nowIso,
        checked_in_by: reg.checked_in_by ?? user.id,
        early_arrival_override: reg.actual_checkin_at ? reg.early_arrival_override : isEarlyOverride,
        arrival_variance_min: reg.arrival_variance_min ?? varianceMin,
        timeline: shouldAdvanceStatus
          ? [
              ...existingTimeline,
              { status: "checked_in", at: nowIso, by: user.name || "Camp Desk", note: checkInNote },
            ]
          : existingTimeline,
        version: (reg.version ?? 1) + 1,
      })
      .eq("id", reg.id)
      .select("*")
      .single();
    if (updErr) {
      const mapped = mapCampRpcError(updErr);
      if (mapped) throw mapped;
      if (updErr.code === "23505") {
        throw conflict("This mobile number already has another active registration for this camp.", "duplicate_registration");
      }
      throw updErr;
    }

    const updatedReg = updated as CampRegistrationRow;
    const [{ data: societyData }, { data: slotData }, { data: itemRows }, { data: vitalsData }, { data: consultData }, { data: reportData }] =
      await Promise.all([
        sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
        updatedReg.booked_slot_id
          ? sb.from("camp_slots").select("*").eq("id", updatedReg.booked_slot_id).maybeSingle()
          : Promise.resolve({ data: null }),
        sb.from("camp_registration_items").select("*").eq("registration_id", reg.id),
        sb.from("camp_vitals").select("*").eq("registration_id", reg.id).maybeSingle(),
        sb.from("camp_consultations").select("*").eq("registration_id", reg.id).maybeSingle(),
        sb.from("camp_reports").select("*").eq("registration_id", reg.id).eq("is_latest", true).maybeSingle(),
      ]);
    const society = societyData as CampSocietyRow;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_CHECKED_IN",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: camp.id,
        bookingCode: reg.booking_code,
        earlyArrivalOverride: isEarlyOverride,
        arrivalVarianceMin: varianceMin,
      },
    });

    if (shouldAdvanceStatus) {
      void notifyCampCheckedIn({
        campId: camp.id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        customerCode: reg.customer_code,
        patientName: reg.patient_name,
        phone: reg.phone,
        email: reg.email,
        accountUserId: reg.account_user_id,
        societyName: society.name,
        campTitle: camp.title,
        venue: camp.venue,
        campSlug: camp.slug,
        whatsappOptIn: reg.whatsapp_opt_in,
      });
    }

    return json({
      registration: toAdminRegistrationDto(updatedReg, {
        camp,
        societyName: society.name,
        slot: (slotData as CampSlotRow | null) ?? null,
        items: (itemRows ?? []) as CampRegistrationItemRow[],
        vitals: (vitalsData as CampVitalsRow | null) ?? null,
        consultation: (consultData as CampConsultationRow | null) ?? null,
        latestReport: (reportData as CampReportRow | null) ?? null,
        labSample: null,
      }),
    });
  },
  { roles: ["admin", "nurse"] },
);
