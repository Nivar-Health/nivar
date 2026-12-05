import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated, notifyCampBloodDrawn } from "@/server/camp-notifications";
import {
  deduplicateOverlappingCampCatalogIds,
  mapCampRpcError,
  toAdminLabSampleDto,
  type CampCatalogLabMappingRow,
  type CampLabSampleRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { badRequest, conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bloodDrawSchema = z.object({
  mode: z.enum(["blood_draw", "vitals_only_complete"]).optional().default("blood_draw"),
  tubeId: z.string().trim().max(80).optional(),
  tubeTypes: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  addCatalogItemIds: z.array(z.string().uuid()).max(20).optional().default([]),
  note: z.string().trim().max(300).optional(),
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
 * POST /api/admin/camps/[campId]/registrations/[id]/blood-draw
 * - mode = "blood_draw": records tube barcode, inserts internal `camp_lab_samples` populated with
 *   QXL test codes from `camp_catalog_lab_mappings`, advances status -> `blood_drawn`, and fires
 *   `notifyCampBloodDrawn` (Email + WhatsApp + In-App + Realtime).
 * - mode = "vitals_only_complete": completes a resident who opted for Free Vitals only.
 */
export const POST = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) throw notFound("Camp registration not found");
    const body = await parseBody(req, bloodDrawSchema);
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
      throw conflict("Cannot complete blood draw on a cancelled registration.", "invalid_state");
    }

    const nowIso = new Date().toISOString();

    const revivingFromNoShow = reg.status === "no_show";

    if (body.mode === "vitals_only_complete") {
      const timeline = [
        ...(Array.isArray(reg.timeline) ? reg.timeline : []),
        {
          status: "completed",
          at: nowIso,
          by: user.name || "Camp Nurse",
          note: body.note || "Free basic vitals screening completed at camp desk.",
        },
      ];
      const { error: updErr } = await sb
        .from("camp_registrations")
        .update({
          status: "completed",
          ...(revivingFromNoShow ? { free_cbc_granted: false } : {}),
          actual_checkin_at: reg.actual_checkin_at ?? nowIso,
          checked_in_by: reg.checked_in_by ?? user.id,
          timeline,
          version: (reg.version ?? 1) + 1,
        })
        .eq("id", reg.id);
      if (updErr) {
        const mapped = mapCampRpcError(updErr);
        if (mapped) throw mapped;
        if (updErr.code === "23505") {
          throw conflict("This mobile number already has another active registration for this camp.", "duplicate_registration");
        }
        throw updErr;
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "CAMP_VITALS_ONLY_COMPLETED",
        resourceType: "camp_registration",
        resourceId: reg.id,
        metadata: { campId: camp.id, bookingCode: reg.booking_code },
      });

      void emitCampUpdated({
        campId: camp.id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        status: "completed",
        accountUserId: reg.account_user_id,
        reason: "vitals_only_complete",
      });

      return json({ status: "completed", registrationId: reg.id });
    }

    const tubeId = (body.tubeId || "").trim().toUpperCase();
    if (!tubeId || tubeId.length < 2) {
      throw badRequest("Enter the blood sample tube barcode / vial ID.", "tube_id_required");
    }

    // Optional desk add-ons right before blood draw (overlap-guarded)
    let latestTotal = reg.total_amount;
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
          p_added_via: "desk_upsell",
          p_actor_id: user.id,
        });
        if (addErr) {
          const mapped = mapCampRpcError(addErr);
          if (mapped) throw mapped;
          throw addErr;
        }
        latestTotal = (addRes as { totalAmount: number }).totalAmount;
      }
    }

    // Lookup internal QXL codes & required tubes from selected items (NEVER exposed to patients)
    const { data: regItems } = await sb
      .from("camp_registration_items")
      .select("catalog_item_id, item_code_snapshot, item_type_snapshot")
      .eq("registration_id", reg.id);
    const catalogIds = ((regItems ?? []) as Array<Pick<CampRegistrationItemRow, "catalog_item_id">>).map(
      (i) => i.catalog_item_id,
    );

    let qxlCodes: string[] = [];
    const inferredTubes = new Set<string>();
    if (catalogIds.length > 0) {
      const { data: mapRows } = await sb
        .from("camp_catalog_lab_mappings")
        .select("*")
        .in("catalog_item_id", catalogIds);
      for (const m of (mapRows ?? []) as CampCatalogLabMappingRow[]) {
        if (m.qxl_test_code) qxlCodes.push(m.qxl_test_code);
        for (const t of m.sample_tube_types ?? []) inferredTubes.add(t);
      }
    }
    if (qxlCodes.length === 0 && reg.free_cbc_granted) qxlCodes = ["QXL-CBC"];
    const finalTubes =
      body.tubeTypes && body.tubeTypes.length > 0
        ? body.tubeTypes
        : inferredTubes.size > 0
          ? [...inferredTubes]
          : ["EDTA"];

    const { data: sampleRow, error: sampleErr } = await sb
      .from("camp_lab_samples")
      .upsert(
        {
          registration_id: reg.id,
          camp_id: camp.id,
          tube_id: tubeId,
          tube_types: finalTubes,
          qxl_test_codes: [...new Set(qxlCodes)],
          sample_status: "drawn",
          drawn_at: nowIso,
          drawn_by: user.id,
        },
        { onConflict: "registration_id" },
      )
      .select("*")
      .single();

    if (sampleErr) {
      if (sampleErr.code === "23505") {
        throw conflict(`Tube ID "${tubeId}" is already assigned to another sample in this camp.`, "duplicate_tube_id");
      }
      throw sampleErr;
    }

    const timeline = [
      ...(Array.isArray(reg.timeline) ? reg.timeline : []),
      {
        status: "blood_drawn",
        at: nowIso,
        by: user.name || "Camp Nurse",
        note: "Blood draw successful! Your report will be delivered in 12–24 hours.",
      },
    ];

    const patch: Record<string, unknown> = {
      status: "blood_drawn",
      ...(revivingFromNoShow ? { free_cbc_granted: false } : {}),
      actual_checkin_at: reg.actual_checkin_at ?? nowIso,
      checked_in_by: reg.checked_in_by ?? user.id,
      blood_drawn_at: nowIso,
      blood_drawn_by: user.id,
      timeline,
      version: (reg.version ?? 1) + 1,
    };

    if (body.payment) {
      if (body.payment.waived) {
        patch.payment_status = "waived";
        patch.payment_collected_by = user.id;
        patch.paid_at = nowIso;
      } else if (body.payment.paidAmount !== undefined) {
        const paid = Math.max(body.payment.paidAmount, 0);
        patch.paid_amount = paid;
        patch.payment_status =
          latestTotal === 0 ? "not_required" : paid >= latestTotal ? "paid" : paid > 0 ? "partial" : "pending";
        if (body.payment.method) patch.payment_method = body.payment.method;
        if (body.payment.paymentReference) patch.payment_reference = body.payment.paymentReference;
        patch.paid_at = paid > 0 ? nowIso : reg.paid_at;
        patch.payment_collected_by = user.id;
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
      action: "CAMP_BLOOD_DRAWN",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: { campId: camp.id, bookingCode: reg.booking_code, tubeId },
    });

    const notificationOutcome = await notifyCampBloodDrawn({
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
      sentByAdminId: user.id,
    });

    return json({
      status: "blood_drawn",
      registrationId: reg.id,
      tubeId,
      ...(user.role === "admin" ? { labSample: toAdminLabSampleDto(sampleRow as CampLabSampleRow, null) } : {}),
      notifications: notificationOutcome,
    });
  },
  { roles: ["admin", "nurse"] },
);
