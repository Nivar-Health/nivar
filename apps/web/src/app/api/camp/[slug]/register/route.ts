import { z } from "zod";
import { findOverlappingCatalogTestCodes } from "@/lib/camp-types";
import { withAuth } from "@/server/auth";
import { notifyCampRegistered } from "@/server/camp-notifications";
import {
  generatePassCodeShort,
  hashToken,
  mapCampRpcError,
  normalizePhone10,
  syncWaitlistLeadForCampRegistration,
  type CampSlotRow,
} from "@/server/camp-service";
import { badRequest, conflict, json, tooManyRequests } from "@/server/errors";
import { checkSlidingRateLimit, clientIpFromRequest } from "@/server/storage";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, phoneSchema, uuidSchema } from "@/server/validate";
import { loadPublicCampBySlug, loadSinglePatientRegistration } from "../../_lib";

const registerSchema = z.object({
  slotId: uuidSchema,
  patientName: z.string().trim().min(2, "Enter your full name").max(80),
  patientAge: z.coerce.number().int().min(1, "Enter age between 1 and 120").max(120, "Enter age between 1 and 120"),
  patientGender: z.enum(["male", "female", "other"]),
  phone: phoneSchema,
  email: z.string().trim().email("Enter a valid email address").max(160).or(z.literal("")).optional(),
  // Residents are not asked for their flat online any more — the desk fills it in on arrival.
  towerBlock: z.string().trim().max(40).optional().default(""),
  flatNumber: z.string().trim().max(30).optional().default(""),
  isWalkIn: z.boolean().optional().default(false),
  requestFreeCbc: z.boolean().optional().default(true),
  allowPaidFallback: z.boolean().optional().default(false),
  wantsPreTestDoctorConsult: z.boolean().optional().default(true),
  fastingPlan: z.enum(["fasting", "after_breakfast", "not_sure"]).optional().default("not_sure"),
  catalogItemIds: z.array(uuidSchema).max(25).optional().default([]),
  source: z.string().trim().max(60).optional().default("pre_reg_link"),
  utmSource: z.string().trim().max(80).optional().nullable(),
  utmMedium: z.string().trim().max(80).optional().nullable(),
  utmCampaign: z.string().trim().max(120).optional().nullable(),
  wantsHomeVisitLaunchNotify: z.boolean().optional().default(true),
  homeVisitInterests: z.array(z.string().trim().max(60)).max(10).optional().default([]),
  whatsappOptIn: z.boolean().optional().default(true),
  emailOptIn: z.boolean().optional().default(true),
});

interface CreateCampRegistrationRpcResult {
  id: string;
  bookingCode: string;
  customerCode: string;
  passCodeShort: string;
  freeCbcGranted: boolean;
  freeCbcQueueNumber: number | null;
  freeCbcRemaining: number;
  initialAmount: number;
  totalAmount: number;
  paymentStatus: string;
  slotLabel: string | null;
  slotRemaining: number | null;
}

/**
 * POST /api/camp/[slug]/register
 * Atomic pre-registration for a society health camp (authenticated customer required — nobody can book slots without signing in).
 * Enforces 30-min slot cap (5), 100 FCFS Free CBC quota, and 1 Free CBC per mobile number.
 */
export const POST = withAuth<{ slug: string }>(async (req, { user, params }) => {
  const ip = clientIpFromRequest(req);
  const rl = checkSlidingRateLimit(`camp-reg:${ip}`, { limit: 15, windowMs: 15 * 60 * 1000 });
  if (!rl.allowed) {
    throw tooManyRequests("Too many registration attempts. Please wait a minute and try again.", "rate_limited");
  }

  const body = await parseBody(req, registerSchema);
  const { campRow, societyRow, catalog } = await loadPublicCampBySlug(params.slug);

  if (campRow.status !== "open" && campRow.status !== "live") {
    throw badRequest("Pre-registration is currently closed for this health camp.", "camp_closed");
  }

  const phone10 = normalizePhone10(body.phone);
  if (!phone10) {
    throw badRequest("Enter a valid 10-digit Indian mobile number.", "validation_error");
  }

  const accountUserId = user.id;
  const bookedByUserId = user.id;

  // Defense-in-depth overlap guard: strip individual tests already covered by a selected package
  const uniqueCatalogIds = [...new Set(body.catalogItemIds)];
  const overlappingCodes = new Set(Object.keys(findOverlappingCatalogTestCodes(uniqueCatalogIds, catalog)));
  const catalogById = new Map(catalog.map((item) => [item.id, item]));
  const dedupedCatalogItemIds = uniqueCatalogIds.filter((itemId) => {
    const item = catalogById.get(itemId);
    return !(item && item.itemType === "subsidized_test" && overlappingCodes.has(item.code));
  });

  const passCodeShort = generatePassCodeShort(6);
  const verificationTokenHash = hashToken(`${campRow.id}:${phone10}:${passCodeShort}`);

  const sb = supabaseAdmin();
  const { data: rpcData, error: rpcErr } = await sb.rpc("create_camp_registration", {
    p_camp_id: campRow.id,
    p_slot_id: body.slotId,
    p_phone: phone10,
    p_patient_name: body.patientName,
    p_patient_age: body.patientAge,
    p_patient_gender: body.patientGender,
    p_email: body.email?.trim() ? body.email.trim().toLowerCase() : null,
    p_tower_block: body.towerBlock,
    p_flat_number: body.flatNumber,
    p_account_user_id: accountUserId,
    p_patient_id: null,
    p_booked_by_user_id: bookedByUserId,
    p_family_member_relation: "self",
    p_is_walk_in: body.isWalkIn,
    p_request_free_cbc: body.requestFreeCbc,
    p_allow_paid_fallback: body.allowPaidFallback,
    p_wants_pre_test_doctor_consult: body.wantsPreTestDoctorConsult,
    p_fasting_plan: body.fastingPlan,
    p_source: body.source || (body.isWalkIn ? "canopy_walk_in_qr" : "pre_reg_link"),
    p_utm_source: body.utmSource ?? null,
    p_utm_medium: body.utmMedium ?? null,
    p_utm_campaign: body.utmCampaign ?? null,
    p_wants_home_visit_launch_notify: body.wantsHomeVisitLaunchNotify,
    p_home_visit_interests: body.homeVisitInterests,
    p_whatsapp_opt_in: body.whatsappOptIn,
    p_email_opt_in: body.emailOptIn,
    p_catalog_item_ids: dedupedCatalogItemIds,
    p_pass_code_short: passCodeShort,
    p_verification_token_hash: verificationTokenHash,
  });

  if (rpcErr) {
    const mapped = mapCampRpcError(rpcErr);
    if (mapped?.code === "free_cbc_already_claimed") {
      // Load friendly pass summary so the resident sees their Booking ID & slot immediately
      const { data: existing } = await sb
        .from("camp_registrations")
        .select("id, booking_code, customer_code, status, booked_slot_id, patient_name")
        .eq("camp_id", campRow.id)
        .eq("phone", phone10)
        .neq("status", "cancelled")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      let slotLabel: string | null = null;
      const ex = existing as {
        id: string;
        booking_code: string;
        customer_code: string;
        status: string;
        booked_slot_id: string | null;
        patient_name: string;
      } | null;

      if (ex?.booked_slot_id) {
        const { data: slotData } = await sb
          .from("camp_slots")
          .select("label")
          .eq("id", ex.booked_slot_id)
          .maybeSingle();
        slotLabel = (slotData as Pick<CampSlotRow, "label"> | null)?.label ?? null;
      }

      throw conflict(
        mapped.message,
        "free_cbc_already_claimed",
        ex
          ? {
              existingRegistration: {
                id: ex.id,
                bookingCode: ex.booking_code,
                customerCode: ex.customer_code,
                status: ex.status,
                slotLabel,
                patientName: ex.patient_name,
              },
            }
          : undefined,
      );
    }
    if (mapped) throw mapped;
    throw rpcErr;
  }

  const rpcResult = rpcData as unknown as CreateCampRegistrationRpcResult;

  // If the camp has a default doctor configured by admin, auto-assign this registration right away
  if (campRow.default_doctor_id) {
    await sb
      .from("camp_registrations")
      .update({
        assigned_doctor_id: campRow.default_doctor_id,
        assigned_doctor_at: new Date().toISOString(),
      })
      .eq("id", rpcResult.id)
      .is("assigned_doctor_id", null);
  }

  const { dto } = await loadSinglePatientRegistration(rpcResult.id);

  const selectedIds = new Set(dedupedCatalogItemIds);
  const requiresFasting = catalog.some((item) => selectedIds.has(item.id) && item.requiresFasting);

  // Sync post-camp Home-Visit launch waitlist opt-in (best-effort)
  if (body.wantsHomeVisitLaunchNotify) {
    void syncWaitlistLeadForCampRegistration({
      campId: campRow.id,
      registrationId: dto.id,
      patientName: dto.patientName,
      phone: phone10,
      email: dto.email,
      societyName: societyRow.name,
      locality: societyRow.locality,
      city: societyRow.city,
      pincode: societyRow.pincode,
      towerBlock: dto.towerBlock,
      flatNumber: dto.flatNumber,
      interests: body.homeVisitInterests.length > 0 ? body.homeVisitInterests : ["home_visit"],
    });
  }

  // Non-blocking multi-channel notification (Email + WhatsApp + In-App + Realtime)
  void notifyCampRegistered({
    campId: campRow.id,
    registrationId: dto.id,
    bookingCode: dto.bookingCode,
    customerCode: dto.customerCode,
    patientName: dto.patientName,
    phone: dto.phone,
    email: dto.email,
    accountUserId,
    societyName: societyRow.name,
    campTitle: campRow.title,
    venue: campRow.venue,
    campSlug: campRow.slug,
    whatsappOptIn: body.whatsappOptIn,
    slotLabel: dto.bookedSlot?.label ?? rpcResult.slotLabel ?? "Walk-in",
    wantsDoctorConsult: dto.wantsPreTestDoctorConsult,
    requiresFasting,
  }).catch((err) => {
    console.error("[api/camp/register] notifyCampRegistered failed:", err);
  });

  // Best-effort sync of missing profile phone/gender after Google sign-in so future bookings auto-fill
  if (!user.phone) {
    void (async () => {
      try {
        const { data: existingPhone } = await sb
          .from("profiles")
          .select("id")
          .eq("phone", phone10)
          .neq("id", user.id)
          .maybeSingle();
        if (!existingPhone) {
          await sb
            .from("profiles")
            .update({
              phone: phone10,
              ...(!user.gender ? { gender: body.patientGender } : {}),
            })
            .eq("id", user.id)
            .is("phone", null);
        }
      } catch {
        // non-fatal profile enrichment
      }
    })();
  }

  return json(
    {
      registration: dto,
      freeCbcRemaining: rpcResult.freeCbcRemaining,
      slotRemaining: rpcResult.slotRemaining,
    },
    201,
  );
}, { roles: ["customer"] });
