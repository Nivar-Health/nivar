import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { notifyCampConsultCompleted } from "@/server/camp-notifications";
import {
  deduplicateOverlappingCampCatalogIds,
  mapCampRpcError,
  toCampConsultationDto,
  type CampConsultationRow,
  type CampRegistrationRow,
  type CampRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const consultSchema = z.object({
  consultTiming: z.enum(["pre_test", "post_test", "both"]).optional().default("pre_test"),
  chiefComplaints: z.string().trim().max(600).optional().default(""),
  clinicalSummary: z.string().trim().max(1200).optional().default(""),
  fastingGuidanceNote: z.string().trim().max(400).optional().default(""),
  recommendedCatalogItemIds: z.array(z.string().uuid()).max(20).optional().default([]),
  addCatalogItemIds: z.array(z.string().uuid()).max(20).optional().default([]),
  followUpRecommended: z.boolean().optional().default(false),
  followUpNote: z.string().trim().max(400).nullable().optional(),
  payment: z
    .object({
      method: z.enum(["upi", "bank_transfer", "cash", "card", "netbanking"]).optional(),
      paidAmount: z.coerce.number().int().min(0).optional(),
      paymentReference: z.string().trim().max(100).optional(),
      waived: z.boolean().optional(),
    })
    .optional(),
});

/**
 * PUT /api/admin/camps/[campId]/registrations/[id]/consult
 * Records pre-test/post-test doctor consult notes, optionally adds subsidized tests/packages
 * via `add_camp_registration_items(added_via = 'doctor_consult')`, and optionally captures desk payment.
 */
export const PUT = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) throw notFound("Camp registration not found");
    const body = await parseBody(req, consultSchema);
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
      throw conflict("Cannot record consultation on a cancelled registration.", "invalid_state");
    }

    const nowIso = new Date().toISOString();

    // 1. Add doctor-recommended subsidized tests/packages atomically (measures upsell lift!)
    let addedCount = 0;
    let totals = {
      initialAmount: reg.initial_amount,
      addonAmount: reg.addon_amount,
      totalAmount: reg.total_amount,
      paymentStatus: reg.payment_status,
    };

    let safeAddCatalogItemIds: string[] = [];
    if (body.addCatalogItemIds.length > 0) {
      const { data: existingItemRows } = await sb
        .from("camp_registration_items")
        .select("catalog_item_id")
        .eq("registration_id", reg.id);
      const existingCatalogIds = ((existingItemRows ?? []) as Array<{ catalog_item_id: string }>).map(
        (r) => r.catalog_item_id,
      );
      safeAddCatalogItemIds = await deduplicateOverlappingCampCatalogIds(
        camp.id,
        body.addCatalogItemIds,
        existingCatalogIds,
      );
    }

    if (safeAddCatalogItemIds.length > 0) {
      const { data: addRes, error: addErr } = await sb.rpc("add_camp_registration_items", {
        p_registration_id: reg.id,
        p_catalog_item_ids: safeAddCatalogItemIds,
        p_added_via: "doctor_consult",
        p_actor_id: user.id,
      });
      if (addErr) {
        const mapped = mapCampRpcError(addErr);
        if (mapped) throw mapped;
        throw addErr;
      }
      const parsed = addRes as {
        addedCount: number;
        initialAmount: number;
        addonAmount: number;
        totalAmount: number;
        paymentStatus: CampRegistrationRow["payment_status"];
      };
      addedCount = parsed.addedCount;
      totals = {
        initialAmount: parsed.initialAmount,
        addonAmount: parsed.addonAmount,
        totalAmount: parsed.totalAmount,
        paymentStatus: parsed.paymentStatus,
      };
    }

    // 2. Upsert consultation record
    const allRecommended = [...new Set([...body.recommendedCatalogItemIds, ...body.addCatalogItemIds])];
    const { data: savedConsult, error: cErr } = await sb
      .from("camp_consultations")
      .upsert(
        {
          registration_id: reg.id,
          camp_id: camp.id,
          doctor_id: user.id,
          doctor_name_snapshot: user.name || "Nivar Consulting Doctor",
          consult_timing: body.consultTiming,
          chief_complaints: body.chiefComplaints,
          clinical_summary: body.clinicalSummary,
          fasting_guidance_note: body.fastingGuidanceNote,
          recommended_catalog_item_ids: allRecommended,
          follow_up_recommended: body.followUpRecommended,
          follow_up_note: body.followUpNote ?? null,
          consulted_at: nowIso,
        },
        { onConflict: "registration_id" },
      )
      .select("*")
      .single();
    if (cErr) throw cErr;

    // 3. Advance status + optional payment capture
    const revivingFromNoShow = reg.status === "no_show";
    const shouldAdvance = ["confirmed", "checked_in", "vitals_done", "no_show"].includes(reg.status);
    const nextStatus = shouldAdvance ? "doctor_consulted" : reg.status;
    const timeline = Array.isArray(reg.timeline) ? [...reg.timeline] : [];
    if (shouldAdvance) {
      timeline.push({
        status: "doctor_consulted",
        at: nowIso,
        by: user.name || "Camp Doctor",
        note:
          addedCount > 0
            ? `Doctor consultation completed (${addedCount} additional test${addedCount === 1 ? "" : "s"} added)`
            : "Doctor consultation completed",
      });
    }

    const patch: Record<string, unknown> = {
      status: nextStatus,
      ...(revivingFromNoShow ? { free_cbc_granted: false } : {}),
      actual_checkin_at: reg.actual_checkin_at ?? nowIso,
      checked_in_by: reg.checked_in_by ?? user.id,
      consult_completed_at: nowIso,
      timeline,
      version: (reg.version ?? 1) + 1,
    };

    if (body.payment) {
      if (body.payment.waived) {
        patch.payment_status = "waived";
        patch.payment_collected_by = user.id;
        patch.paid_at = nowIso;
        totals.paymentStatus = "waived";
      } else if (body.payment.paidAmount !== undefined) {
        const paid = Math.max(body.payment.paidAmount, 0);
        const payStatus =
          totals.totalAmount === 0
            ? "not_required"
            : paid >= totals.totalAmount
              ? "paid"
              : paid > 0
                ? "partial"
                : "pending";
        patch.paid_amount = paid;
        patch.payment_status = payStatus;
        if (body.payment.method) patch.payment_method = body.payment.method;
        if (body.payment.paymentReference) patch.payment_reference = body.payment.paymentReference;
        patch.paid_at = paid > 0 ? nowIso : reg.paid_at;
        patch.payment_collected_by = user.id;
        totals.paymentStatus = payStatus;
      }
    }

    const { error: updErr } = await sb.from("camp_registrations").update(patch).eq("id", reg.id);
    if (updErr) {
      const mapped = mapCampRpcError(updErr);
      if (mapped) throw mapped;
      if (updErr.code === "23505") {
        throw conflict("This mobile number already has another active registration for this camp.", "duplicate_registration");
      }
      throw updErr;
    }

    const { data: societyData } = await sb.from("camp_societies").select("*").eq("id", camp.society_id).single();
    const society = societyData as CampSocietyRow;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_CONSULT_RECORDED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: camp.id,
        bookingCode: reg.booking_code,
        addedTestsCount: addedCount,
        totalAmount: totals.totalAmount,
        paymentStatus: totals.paymentStatus,
      },
    });

    void notifyCampConsultCompleted({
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
      addedTestsCount: addedCount,
    });

    return json({
      consultation: toCampConsultationDto(savedConsult as CampConsultationRow),
      addedTestsCount: addedCount,
      totals,
      status: nextStatus,
    });
  },
  { roles: ["admin", "doctor"] },
);
