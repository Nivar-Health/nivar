import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import {
  deduplicateOverlappingCampCatalogIds,
  mapCampRpcError,
  toAdminLabSampleDto,
  toAdminRegistrationDto,
  type CampConsultationRow,
  type CampLabSampleRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampReportRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { badRequest, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const addItemsSchema = z.object({
  catalogItemIds: z.array(z.string().uuid()).max(25).optional().default([]),
  claimFreeCbc: z.boolean().optional().default(false),
  addedVia: z.enum(["doctor_consult", "desk_upsell"]).optional().default("desk_upsell"),
});

const removeItemSchema = z.object({
  catalogItemId: z.string().uuid(),
});

async function hydrateAdminRegistration(
  campId: string,
  registrationId: string,
  includeInternalLab: boolean,
) {
  const sb = supabaseAdmin();
  const [{ data: campData }, { data: regData }] = await Promise.all([
    sb.from("camps").select("*").eq("id", campId).maybeSingle(),
    sb
      .from("camp_registrations")
      .select("*")
      .eq("id", registrationId)
      .eq("camp_id", campId)
      .maybeSingle(),
  ]);
  if (!campData || !regData) throw notFound("Camp registration not found");

  const camp = campData as CampRow;
  const reg = regData as CampRegistrationRow;

  const [
    { data: societyData },
    { data: slotData },
    { data: itemRows },
    { data: vitalsData },
    { data: consultData },
    { data: reportData },
    labSampleRes,
  ] = await Promise.all([
    sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
    reg.booked_slot_id
      ? sb.from("camp_slots").select("*").eq("id", reg.booked_slot_id).maybeSingle()
      : Promise.resolve({ data: null }),
    sb.from("camp_registration_items").select("*").eq("registration_id", reg.id).order("created_at", { ascending: true }),
    sb.from("camp_vitals").select("*").eq("registration_id", reg.id).maybeSingle(),
    sb.from("camp_consultations").select("*").eq("registration_id", reg.id).maybeSingle(),
    sb.from("camp_reports").select("*").eq("registration_id", reg.id).eq("is_latest", true).maybeSingle(),
    includeInternalLab
      ? sb.from("camp_lab_samples").select("*").eq("registration_id", reg.id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const society = societyData as CampSocietyRow;
  const sampleRow = (labSampleRes.data as CampLabSampleRow | null) ?? null;

  return {
    camp,
    reg,
    dto: toAdminRegistrationDto(reg, {
      camp,
      societyName: society.name,
      slot: (slotData as CampSlotRow | null) ?? null,
      items: (itemRows ?? []) as CampRegistrationItemRow[],
      vitals: (vitalsData as CampVitalsRow | null) ?? null,
      consultation: (consultData as CampConsultationRow | null) ?? null,
      latestReport: (reportData as CampReportRow | null) ?? null,
      labSample: includeInternalLab && sampleRow ? toAdminLabSampleDto(sampleRow, null) : null,
    }),
  };
}

/**
 * POST /api/admin/camps/[campId]/registrations/[id]/items
 * Allows Admin / Nurse / Doctor to add subsidized tests/packages OR claim Free CBC
 * for an existing camp registration before blood draw.
 */
export const POST = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }
    const body = await parseBody(req, addItemsSchema);
    if (!body.claimFreeCbc && body.catalogItemIds.length === 0) {
      throw badRequest("Select at least one test/package to add or request Free CBC.", "no_items_selected");
    }

    const sb = supabaseAdmin();
    const { data: existingReg } = await sb
      .from("camp_registrations")
      .select("id, camp_id, booking_code, account_user_id")
      .eq("id", params.id)
      .eq("camp_id", params.campId)
      .maybeSingle();
    if (!existingReg) throw notFound("Camp registration not found");

    let freeCbcResult: Record<string, unknown> | null = null;
    if (body.claimFreeCbc) {
      const { data: cbcRes, error: cbcErr } = await sb.rpc("claim_free_cbc_for_existing_registration", {
        p_registration_id: params.id,
        p_actor_id: user.id,
      });
      if (cbcErr) {
        const mapped = mapCampRpcError(cbcErr);
        if (mapped) throw mapped;
        throw cbcErr;
      }
      freeCbcResult = (cbcRes as Record<string, unknown>) ?? null;
    }

    let addedCount = 0;
    if (body.catalogItemIds.length > 0) {
      const { data: existingItemRows } = await sb
        .from("camp_registration_items")
        .select("catalog_item_id")
        .eq("registration_id", params.id);
      const existingCatalogIds = ((existingItemRows ?? []) as Array<{ catalog_item_id: string }>).map(
        (r) => r.catalog_item_id,
      );
      const safeCatalogItemIds = await deduplicateOverlappingCampCatalogIds(
        params.campId,
        body.catalogItemIds,
        existingCatalogIds,
      );
      if (safeCatalogItemIds.length > 0) {
        const { data: addRes, error: addErr } = await sb.rpc("add_camp_registration_items", {
          p_registration_id: params.id,
          p_catalog_item_ids: safeCatalogItemIds,
          p_added_via: body.addedVia,
          p_actor_id: user.id,
        });
        if (addErr) {
          const mapped = mapCampRpcError(addErr);
          if (mapped) throw mapped;
          throw addErr;
        }
        addedCount = Number((addRes as { addedCount?: number } | null)?.addedCount ?? 0);
      }
    }

    const { reg, dto } = await hydrateAdminRegistration(params.campId, params.id, user.role === "admin");

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_ITEMS_UPDATED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: reg.camp_id,
        bookingCode: reg.booking_code,
        claimFreeCbc: body.claimFreeCbc,
        addedCount,
        addedVia: body.addedVia,
        totalAmount: reg.total_amount,
      },
    });

    void emitCampUpdated({
      campId: reg.camp_id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: reg.status,
      accountUserId: reg.account_user_id,
      reason: "items_updated",
    });

    return json({
      registration: dto,
      addedCount,
      freeCbcResult,
    });
  },
  { roles: ["admin", "nurse", "doctor"] },
);

/**
 * DELETE /api/admin/camps/[campId]/registrations/[id]/items
 * Allows Admin / Doctor to remove a subsidized test/package from a registration before blood draw.
 */
export const DELETE = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

    const url = new URL(req.url);
    const queryItemId = url.searchParams.get("catalogItemId");
    let catalogItemId = queryItemId && UUID_RE.test(queryItemId) ? queryItemId : null;
    if (!catalogItemId) {
      const body = await parseBody(req, removeItemSchema);
      catalogItemId = body.catalogItemId;
    }

    const sb = supabaseAdmin();
    const { data: existingReg } = await sb
      .from("camp_registrations")
      .select("id, camp_id")
      .eq("id", params.id)
      .eq("camp_id", params.campId)
      .maybeSingle();
    if (!existingReg) throw notFound("Camp registration not found");

    const { data: remRes, error: remErr } = await sb.rpc("remove_camp_registration_item", {
      p_registration_id: params.id,
      p_catalog_item_id: catalogItemId,
      p_actor_id: user.id,
    });
    if (remErr) {
      const mapped = mapCampRpcError(remErr);
      if (mapped) throw mapped;
      throw remErr;
    }

    const { reg, dto } = await hydrateAdminRegistration(params.campId, params.id, user.role === "admin");

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_ITEM_REMOVED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: reg.camp_id,
        bookingCode: reg.booking_code,
        removedCatalogItemId: catalogItemId,
        totalAmount: reg.total_amount,
      },
    });

    void emitCampUpdated({
      campId: reg.camp_id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: reg.status,
      accountUserId: reg.account_user_id,
      reason: "item_removed",
    });

    return json({
      registration: dto,
      removed: remRes,
    });
  },
  { roles: ["admin", "doctor"] },
);
