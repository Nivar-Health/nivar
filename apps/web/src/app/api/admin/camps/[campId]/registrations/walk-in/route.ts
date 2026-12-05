import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { notifyCampRegistered } from "@/server/camp-notifications";
import {
  deduplicateOverlappingCampCatalogIds,
  generatePassCodeShort,
  hashToken,
  mapCampRpcError,
  syncWaitlistLeadForCampRegistration,
  toAdminRegistrationDto,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { forbidden, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { genderSchema, parseBody, phoneSchema } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const walkInSchema = z.object({
  patientName: z.string().trim().min(2, "Enter resident name").max(120),
  patientAge: z.coerce.number().int().min(1).max(120),
  patientGender: genderSchema,
  phone: phoneSchema,
  email: z.string().trim().email("Enter a valid email").max(160).or(z.literal("")).nullable().optional(),
  towerBlock: z.string().trim().max(60).optional().default(""),
  flatNumber: z.string().trim().max(40).optional().default(""),
  slotId: z.string().uuid().nullable().optional(),
  allowSlotOverflow: z.boolean().optional().default(false),
  requestFreeCbc: z.boolean().optional().default(true),
  allowPaidFallback: z.boolean().optional().default(false),
  wantsPreTestDoctorConsult: z.boolean().optional().default(false),
  fastingPlan: z.enum(["fasting", "after_breakfast", "not_sure"]).optional().default("not_sure"),
  catalogItemIds: z.array(z.string().uuid()).max(30).optional().default([]),
  wantsHomeVisitLaunchNotify: z.boolean().optional().default(false),
  homeVisitInterests: z.array(z.string().trim().max(80)).max(10).optional().default([]),
  whatsappOptIn: z.boolean().optional().default(true),
  checkInImmediately: z.boolean().optional().default(true),
});

/**
 * POST /api/admin/camps/[campId]/registrations/walk-in
 * Canopy desk walk-in registration. Still atomically enforces the 100 FCFS Free CBC cap
 * and 1 Free CBC per mobile number via `create_camp_registration` RPC.
 */
export const POST = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    const campId = params.campId;
    if (!UUID_RE.test(campId)) throw notFound("Camp not found");

    const body = await parseBody(req, walkInSchema);
    if (body.allowSlotOverflow && user.role !== "admin") {
      throw forbidden("Only admins can enable slot overflow override when all slots are full.");
    }
    const sb = supabaseAdmin();

    const { data: campData, error: campErr } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
    if (campErr) throw campErr;
    if (!campData) throw notFound("Camp not found");
    const camp = campData as CampRow;

    const { data: societyData } = await sb.from("camp_societies").select("*").eq("id", camp.society_id).single();
    const society = societyData as CampSocietyRow;

    const safeCatalogItemIds = await deduplicateOverlappingCampCatalogIds(campId, body.catalogItemIds);
    const allowOverflow = user.role === "admin" && body.allowSlotOverflow;

    const passCode = generatePassCodeShort(6);
    const tokenHash = hashToken(`${campId}:${body.phone}:${passCode}:${Date.now()}`);

    const { data: rpcRes, error: rpcErr } = await sb.rpc("create_camp_registration", {
      p_camp_id: campId,
      p_slot_id: body.slotId ?? null,
      p_phone: body.phone,
      p_patient_name: body.patientName,
      p_patient_age: body.patientAge,
      p_patient_gender: body.patientGender,
      p_email: body.email || null,
      p_tower_block: body.towerBlock,
      p_flat_number: body.flatNumber,
      p_booked_by_user_id: user.id,
      p_is_walk_in: true,
      p_request_free_cbc: body.requestFreeCbc,
      p_allow_paid_fallback: body.allowPaidFallback,
      p_wants_pre_test_doctor_consult: body.wantsPreTestDoctorConsult,
      p_fasting_plan: body.fastingPlan,
      p_source: "canopy_walk_in",
      p_utm_source: "canopy_walk_in",
      p_wants_home_visit_launch_notify: body.wantsHomeVisitLaunchNotify,
      p_home_visit_interests: body.homeVisitInterests,
      p_whatsapp_opt_in: body.whatsappOptIn,
      p_email_opt_in: Boolean(body.email),
      p_catalog_item_ids: safeCatalogItemIds,
      p_pass_code_short: passCode,
      p_verification_token_hash: tokenHash,
      p_allow_slot_overflow: allowOverflow,
    });

    if (rpcErr) {
      const mapped = mapCampRpcError(rpcErr);
      if (mapped) throw mapped;
      throw rpcErr;
    }

    const createdMeta = rpcRes as {
      id: string;
      bookingCode: string;
      customerCode: string;
      freeCbcGranted: boolean;
      freeCbcRemaining: number;
      slotLabel: string | null;
    };

    if (body.checkInImmediately) {
      const nowIso = new Date().toISOString();
      const { data: curRow } = await sb
        .from("camp_registrations")
        .select("timeline")
        .eq("id", createdMeta.id)
        .single();
      const existingTimeline = Array.isArray((curRow as { timeline?: unknown[] } | null)?.timeline)
        ? ((curRow as { timeline: unknown[] }).timeline as Array<Record<string, unknown>>)
        : [];
      const nextTimeline = [
        ...existingTimeline,
        {
          status: "checked_in",
          at: nowIso,
          by: user.name || "Camp Desk",
          note: "Walk-in resident checked in at camp desk",
        },
      ];
      const { error: ciErr } = await sb
        .from("camp_registrations")
        .update({
          status: "checked_in",
          actual_checkin_at: nowIso,
          checked_in_by: user.id,
          arrival_variance_min: 0,
          timeline: nextTimeline,
        })
        .eq("id", createdMeta.id);
      if (ciErr) throw ciErr;
    }

    const [{ data: regRow }, { data: itemRows }, { data: slotRow }] = await Promise.all([
      sb.from("camp_registrations").select("*").eq("id", createdMeta.id).single(),
      sb.from("camp_registration_items").select("*").eq("registration_id", createdMeta.id),
      body.slotId
        ? sb.from("camp_slots").select("*").eq("id", body.slotId).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const reg = regRow as CampRegistrationRow;

    if (body.wantsHomeVisitLaunchNotify) {
      void syncWaitlistLeadForCampRegistration({
        campId,
        registrationId: reg.id,
        patientName: reg.patient_name,
        phone: reg.phone,
        email: reg.email,
        societyName: society.name,
        locality: society.locality,
        city: society.city,
        pincode: society.pincode,
        towerBlock: reg.tower_block,
        flatNumber: reg.flat_number,
        interests: body.homeVisitInterests,
      });
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_WALK_IN_REGISTERED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId,
        bookingCode: reg.booking_code,
        slotId: body.slotId ?? null,
        allowSlotOverflow: allowOverflow,
        freeCbcGranted: reg.free_cbc_granted,
        checkedInImmediately: body.checkInImmediately,
      },
    });

    void notifyCampRegistered({
      campId,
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
      slotLabel: createdMeta.slotLabel || "Walk-In Canopy Desk",
      wantsDoctorConsult: reg.wants_pre_test_doctor_consult,
      requiresFasting: body.fastingPlan === "fasting",
    });

    return json(
      {
        registration: toAdminRegistrationDto(reg, {
          camp,
          societyName: society.name,
          slot: (slotRow as CampSlotRow | null) ?? null,
          items: (itemRows ?? []) as CampRegistrationItemRow[],
          vitals: null,
          consultation: null,
          latestReport: null,
          labSample: null,
        }),
        meta: createdMeta,
      },
      201,
    );
  },
  { roles: ["admin", "nurse"] },
);
