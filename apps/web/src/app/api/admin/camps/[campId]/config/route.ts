import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import {
  mapCampRpcError,
  toAdminCampCatalogItemDto,
  toCampPublicDto,
  toCampSlotDto,
  validateSafeMeetUrl,
  type CampCatalogItemRow,
  type CampCatalogLabMappingRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { badRequest, conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { dateSchema, parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const catalogUpsertSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().max(40).optional(),
  itemType: z.enum(["free_vital", "free_lab", "subsidized_test", "subsidized_package"]),
  name: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().max(200).optional(),
  description: z.string().trim().max(600).optional(),
  includedTests: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  requiresFasting: z.boolean().optional(),
  fastingHours: z.coerce.number().int().min(1).max(24).nullable().optional(),
  campPrice: z.coerce.number().int().min(0).max(100000),
  mrpPrice: z.coerce.number().int().min(0).max(200000).optional(),
  isFree: z.boolean().optional(),
  isFeatured: z.boolean().optional(),
  badgeText: z.string().trim().max(60).nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
  labMapping: z
    .object({
      qxlTestCode: z.string().trim().max(80).optional(),
      qxlTestName: z.string().trim().max(160).optional(),
      sampleTubeTypes: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
      partnerCostPrice: z.coerce.number().int().min(0).max(100000).optional(),
      internalNotes: z.string().trim().max(400).optional(),
    })
    .optional(),
});

function generateCatalogCode(itemType: string, name: string, usedCodes: Set<string>): string {
  const prefix =
    itemType === "subsidized_package"
      ? "PKG"
      : itemType === "free_vital" || itemType === "free_lab"
        ? "FREE"
        : "TEST";
  const slugPart =
    name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24) || "ITEM";
  let candidate = `${prefix}_${slugPart}`;
  let suffix = 2;
  while (usedCodes.has(candidate)) {
    candidate = `${prefix}_${slugPart.slice(0, 20)}_${suffix}`;
    suffix++;
  }
  usedCodes.add(candidate);
  return candidate;
}

const patchConfigSchema = z.object({
  camp: z
    .object({
      title: z.string().trim().min(2).max(140).optional(),
      subtitle: z.string().trim().max(240).optional(),
      missionStatement: z.string().trim().max(1000).optional(),
      venue: z.string().trim().max(240).optional(),
      campDate: dateSchema.optional(),
      dateTbd: z.boolean().optional(),
      startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
      endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
      slotIntervalMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional(),
      defaultSlotCapacity: z.coerce.number().int().min(1).max(50).optional(),
      freeCbcQuota: z.coerce.number().int().min(0).max(5000).optional(),
      freeCbcMode: z.enum(["capped_fcfs", "unlimited"]).optional(),
      oneFreeCbcPerPhone: z.boolean().optional(),
      allowMultiFamilyMembers: z.boolean().optional(),
      preTestConsultEnabled: z.boolean().optional(),
      pricingStatus: z.enum(["provisional", "finalized", "coming_soon"]).optional(),
      pricingBannerNote: z.string().trim().max(400).optional(),
      status: z.enum(["draft", "open", "live", "paused", "completed", "cancelled"]).optional(),
      isFeaturedPilot: z.boolean().optional(),
      defaultMeetUrl: z.string().trim().max(400).nullable().optional(),
      defaultDoctorId: z.string().uuid().nullable().optional(),
    })
    .optional(),
  society: z
    .object({
      name: z.string().trim().min(2).max(120).optional(),
      locality: z.string().trim().max(120).optional(),
      pincode: z.string().trim().max(10).optional(),
      towers: z.array(z.string().trim().min(1).max(40)).max(40).optional(),
      totalUnits: z.coerce.number().int().positive().max(20000).nullable().optional(),
      rwaContactName: z.string().trim().max(120).nullable().optional(),
      rwaContactPhone: z.string().trim().max(24).nullable().optional(),
      internalNotes: z.string().trim().max(600).optional(),
    })
    .optional(),
  upsertCatalogItems: z.array(catalogUpsertSchema).max(60).optional(),
  updateSlots: z
    .array(
      z.object({
        id: z.string().uuid(),
        capacity: z.coerce.number().int().min(0).max(50).optional(),
        isActive: z.boolean().optional(),
      }),
    )
    .max(60)
    .optional(),
  generateSlots: z
    .object({
      slotDate: dateSchema,
      startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
      endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
      intervalMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional().default(30),
      capacity: z.coerce.number().int().min(1).max(50).optional().default(5),
    })
    .optional(),
});

async function loadFullAdminConfig(campId: string) {
  const sb = supabaseAdmin();
  const { data: campData, error: cErr } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
  if (cErr) throw cErr;
  if (!campData) throw notFound("Camp not found");
  const camp = campData as CampRow;

  const [{ data: socData }, { data: socInternal }, { data: catalogRows }, { data: mapRows }, { data: slotRows }] =
    await Promise.all([
      sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
      sb.from("camp_society_internal").select("*").eq("society_id", camp.society_id).maybeSingle(),
      sb
        .from("camp_catalog_items")
        .select("*")
        .eq("camp_id", campId)
        .order("sort_order", { ascending: true }),
      sb.from("camp_catalog_lab_mappings").select("*"),
      sb
        .from("camp_slots")
        .select("*")
        .eq("camp_id", campId)
        .order("slot_date", { ascending: true })
        .order("start_time", { ascending: true }),
    ]);

  const society = socData as CampSocietyRow;
  const mapById = new Map(((mapRows ?? []) as CampCatalogLabMappingRow[]).map((m) => [m.catalog_item_id, m]));
  const catalog = ((catalogRows ?? []) as CampCatalogItemRow[]).map((item) =>
    toAdminCampCatalogItemDto(item, mapById.get(item.id) ?? null),
  );
  const slots = ((slotRows ?? []) as CampSlotRow[]).map(toCampSlotDto);

  const internal = socInternal as {
    rwa_contact_name?: string | null;
    rwa_contact_phone?: string | null;
    internal_notes?: string;
  } | null;

  return {
    camp: toCampPublicDto(camp, society),
    societyMeta: {
      totalUnits: society.total_units ?? null,
      rwaContactName: internal?.rwa_contact_name ?? null,
      rwaContactPhone: internal?.rwa_contact_phone ?? null,
      internalNotes: internal?.internal_notes ?? "",
    },
    catalog,
    slots,
  };
}

/** GET /api/admin/camps/[campId]/config (ADMIN ONLY) */
export const GET = withAuth<{ campId: string }>(
  async (_req, { params }) => {
    if (!UUID_RE.test(params.campId)) throw notFound("Camp not found");
    return json(await loadFullAdminConfig(params.campId));
  },
  { roles: ["admin"] },
);

/**
 * PATCH /api/admin/camps/[campId]/config (ADMIN ONLY)
 * Allows admins to update camp metadata/date/quota/pricing status, edit/add subsidized
 * catalog tests & packages + internal QXL codes/COGS, toggle/resize slots, or generate new 30-min slots.
 */
export const PATCH = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    const campId = params.campId;
    if (!UUID_RE.test(campId)) throw notFound("Camp not found");

    const body = await parseBody(req, patchConfigSchema);
    const sb = supabaseAdmin();

    const { data: campData } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
    if (!campData) throw notFound("Camp not found");
    const camp = campData as CampRow;

    if (body.camp) {
      const c = body.camp;
      const patch: Record<string, unknown> = {};
      if (c.title !== undefined) patch.title = c.title;
      if (c.subtitle !== undefined) patch.subtitle = c.subtitle;
      if (c.missionStatement !== undefined) patch.mission_statement = c.missionStatement;
      if (c.venue !== undefined) patch.venue = c.venue;
      if (c.campDate !== undefined) patch.camp_date = c.campDate;
      if (c.dateTbd !== undefined) patch.date_tbd = c.dateTbd;
      if (c.startTime !== undefined) patch.start_time = c.startTime;
      if (c.endTime !== undefined) patch.end_time = c.endTime;
      if (c.slotIntervalMinutes !== undefined) patch.slot_interval_minutes = c.slotIntervalMinutes;
      if (c.defaultSlotCapacity !== undefined) patch.default_slot_capacity = c.defaultSlotCapacity;
      if (c.freeCbcQuota !== undefined) patch.free_cbc_quota = c.freeCbcQuota;
      if (c.freeCbcMode !== undefined) patch.free_cbc_mode = c.freeCbcMode;
      if (c.oneFreeCbcPerPhone !== undefined) patch.one_free_cbc_per_phone = c.oneFreeCbcPerPhone;
      if (c.allowMultiFamilyMembers !== undefined) patch.allow_multi_family_members = c.allowMultiFamilyMembers;
      if (c.preTestConsultEnabled !== undefined) patch.pre_test_consult_enabled = c.preTestConsultEnabled;
      if (c.pricingStatus !== undefined) patch.pricing_status = c.pricingStatus;
      if (c.pricingBannerNote !== undefined) patch.pricing_banner_note = c.pricingBannerNote;
      if (c.status !== undefined) patch.status = c.status;
      if (c.isFeaturedPilot !== undefined) patch.is_featured_pilot = c.isFeaturedPilot;
      if (c.defaultMeetUrl !== undefined) {
        patch.default_meet_url = validateSafeMeetUrl(c.defaultMeetUrl);
      }
      if (c.defaultDoctorId !== undefined) {
        if (c.defaultDoctorId) {
          const { data: doc } = await sb
            .from("profiles")
            .select("id")
            .eq("id", c.defaultDoctorId)
            .eq("role", "doctor")
            .eq("is_active", true)
            .maybeSingle();
          if (!doc) throw badRequest("Selected default doctor is not an active doctor account.", "invalid_doctor");
        }
        patch.default_doctor_id = c.defaultDoctorId;
      }

      if (Object.keys(patch).length > 0) {
        const { error } = await sb.from("camps").update(patch).eq("id", campId);
        if (error) throw error;
      }
    }

    if (body.society) {
      const s = body.society;
      const socPatch: Record<string, unknown> = {};
      if (s.name !== undefined) socPatch.name = s.name;
      if (s.locality !== undefined) socPatch.locality = s.locality;
      if (s.pincode !== undefined) socPatch.pincode = s.pincode;
      if (s.towers !== undefined) socPatch.towers = s.towers;
      if (s.totalUnits !== undefined) socPatch.total_units = s.totalUnits;
      if (Object.keys(socPatch).length > 0) {
        const { error } = await sb.from("camp_societies").update(socPatch).eq("id", camp.society_id);
        if (error) throw error;
      }

      if (
        s.rwaContactName !== undefined ||
        s.rwaContactPhone !== undefined ||
        s.internalNotes !== undefined
      ) {
        const { error: socIntErr } = await sb.from("camp_society_internal").upsert(
          {
            society_id: camp.society_id,
            ...(s.rwaContactName !== undefined ? { rwa_contact_name: s.rwaContactName } : {}),
            ...(s.rwaContactPhone !== undefined ? { rwa_contact_phone: s.rwaContactPhone } : {}),
            ...(s.internalNotes !== undefined ? { internal_notes: s.internalNotes } : {}),
          },
          { onConflict: "society_id" },
        );
        if (socIntErr) throw socIntErr;
      }
    }

    if (body.upsertCatalogItems && body.upsertCatalogItems.length > 0) {
      // Load existing catalog items & QXL lab mappings so omitted metadata fields on partial
      // pricing edits are always preserved instead of being wiped back to empty defaults.
      const { data: existingCatalogRows, error: existingCatalogErr } = await sb
        .from("camp_catalog_items")
        .select("*")
        .eq("camp_id", campId);
      if (existingCatalogErr) throw existingCatalogErr;

      const existingById = new Map<string, CampCatalogItemRow>();
      const existingByCode = new Map<string, CampCatalogItemRow>();
      for (const row of (existingCatalogRows ?? []) as CampCatalogItemRow[]) {
        existingById.set(row.id, row);
        existingByCode.set(row.code.toUpperCase(), row);
      }

      const existingMapByItemId = new Map<string, CampCatalogLabMappingRow>();
      const existingIds = [...existingById.keys()];
      if (existingIds.length > 0) {
        const { data: existingMaps, error: existingMapsErr } = await sb
          .from("camp_catalog_lab_mappings")
          .select("*")
          .in("catalog_item_id", existingIds);
        if (existingMapsErr) throw existingMapsErr;
        for (const m of (existingMaps ?? []) as CampCatalogLabMappingRow[]) {
          existingMapByItemId.set(m.catalog_item_id, m);
        }
      }

      const usedCodes = new Set(existingByCode.keys());
      for (const item of body.upsertCatalogItems) {
        const existingByIdMatch = item.id ? existingById.get(item.id) : undefined;
        const explicitCode = (item.code ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
        const codeUpper =
          explicitCode && explicitCode.length >= 2
            ? explicitCode
            : existingByIdMatch?.code.toUpperCase() ?? generateCatalogCode(item.itemType, item.name, usedCodes);
        usedCodes.add(codeUpper);
        const existing = existingByIdMatch ?? existingByCode.get(codeUpper);
        const isFree =
          (item.isFree ?? existing?.is_free ?? false) ||
          item.itemType === "free_vital" ||
          item.itemType === "free_lab";
        const rowPayload = {
          ...(item.id ? { id: item.id } : existing?.id ? { id: existing.id } : {}),
          camp_id: campId,
          code: codeUpper,
          item_type: item.itemType,
          name: item.name,
          subtitle: item.subtitle !== undefined ? item.subtitle : (existing?.subtitle ?? ""),
          description: item.description !== undefined ? item.description : (existing?.description ?? ""),
          included_tests: item.includedTests !== undefined ? item.includedTests : (existing?.included_tests ?? []),
          requires_fasting:
            item.requiresFasting !== undefined ? item.requiresFasting : (existing?.requires_fasting ?? false),
          fasting_hours: item.fastingHours !== undefined ? item.fastingHours : (existing?.fasting_hours ?? null),
          camp_price: isFree ? 0 : item.campPrice,
          mrp_price: item.mrpPrice !== undefined ? item.mrpPrice : (existing?.mrp_price ?? 0),
          is_free: isFree,
          is_featured: item.isFeatured !== undefined ? item.isFeatured : (existing?.is_featured ?? false),
          badge_text: item.badgeText !== undefined ? item.badgeText : (existing?.badge_text ?? null),
          sort_order: item.sortOrder !== undefined ? item.sortOrder : (existing?.sort_order ?? 50),
          is_active: item.isActive !== undefined ? item.isActive : (existing?.is_active ?? true),
        };

        const { data: savedItem, error: itemErr } = await sb
          .from("camp_catalog_items")
          .upsert(rowPayload, { onConflict: "camp_id,code" })
          .select("id")
          .single();
        if (itemErr) {
          if (itemErr.code === "23505") {
            throw conflict(`Catalog code "${codeUpper}" already exists in this camp.`, "duplicate_code");
          }
          throw itemErr;
        }

        if (item.labMapping) {
          const savedId = (savedItem as { id: string }).id;
          const existingMap = existingMapByItemId.get(savedId);
          const { error: mapErr } = await sb.from("camp_catalog_lab_mappings").upsert(
            {
              catalog_item_id: savedId,
              lab_partner: "QXL",
              qxl_test_code:
                item.labMapping.qxlTestCode !== undefined
                  ? item.labMapping.qxlTestCode
                  : (existingMap?.qxl_test_code ?? ""),
              qxl_test_name:
                item.labMapping.qxlTestName !== undefined
                  ? item.labMapping.qxlTestName || existingMap?.qxl_test_name || item.name
                  : (existingMap?.qxl_test_name || item.name),
              sample_tube_types:
                item.labMapping.sampleTubeTypes !== undefined
                  ? item.labMapping.sampleTubeTypes
                  : (existingMap?.sample_tube_types ?? []),
              partner_cost_price:
                item.labMapping.partnerCostPrice !== undefined
                  ? item.labMapping.partnerCostPrice
                  : (existingMap?.partner_cost_price ?? 0),
              internal_notes:
                item.labMapping.internalNotes !== undefined
                  ? item.labMapping.internalNotes
                  : (existingMap?.internal_notes ?? ""),
            },
            { onConflict: "catalog_item_id" },
          );
          if (mapErr) throw mapErr;
        }
      }
    }

    if (body.updateSlots && body.updateSlots.length > 0) {
      for (const slot of body.updateSlots) {
        const slotPatch: Record<string, unknown> = {};
        if (slot.capacity !== undefined) slotPatch.capacity = slot.capacity;
        if (slot.isActive !== undefined) slotPatch.is_active = slot.isActive;
        if (Object.keys(slotPatch).length > 0) {
          const { error } = await sb
            .from("camp_slots")
            .update(slotPatch)
            .eq("id", slot.id)
            .eq("camp_id", campId);
          if (error) throw error;
        }
      }
    }

    let generatedSlotsCount = 0;
    if (body.generateSlots) {
      const g = body.generateSlots;
      const { data: genRes, error: genErr } = await sb.rpc("generate_camp_slots", {
        p_camp_id: campId,
        p_slot_date: g.slotDate,
        p_start_time: g.startTime,
        p_end_time: g.endTime,
        p_interval_min: g.intervalMinutes,
        p_capacity: g.capacity,
      });
      if (genErr) {
        const mapped = mapCampRpcError(genErr);
        if (mapped) throw mapped;
        throw genErr;
      }
      generatedSlotsCount = Number(genRes ?? 0);
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_CONFIG_UPDATED",
      resourceType: "camp",
      resourceId: campId,
      metadata: {
        updatedCamp: Boolean(body.camp),
        updatedSociety: Boolean(body.society),
        upsertedItems: body.upsertCatalogItems?.length ?? 0,
        updatedSlots: body.updateSlots?.length ?? 0,
        generatedSlotsCount,
      },
    });

    const refreshed = await loadFullAdminConfig(campId);
    return json({ ...refreshed, generatedSlotsCount });
  },
  { roles: ["admin"] },
);

/**
 * DELETE /api/admin/camps/[campId]/config?catalogItemId=<uuid> | ?slotId=<uuid> (ADMIN ONLY)
 * - Catalog items: hard-deletes if 0 registration references exist; cleanly archives (`is_active = false`)
 *   if referenced by existing bookings so FK integrity never throws a 500.
 * - Slots: deletes empty slots (`booked_count = 0`); rejects deleting slots that have active bookings.
 */
export const DELETE = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    const campId = params.campId;
    if (!UUID_RE.test(campId)) throw notFound("Camp not found");

    const url = new URL(req.url);
    const catalogItemId = url.searchParams.get("catalogItemId");
    const slotId = url.searchParams.get("slotId");

    if (!catalogItemId && !slotId) {
      throw badRequest("Specify catalogItemId or slotId to delete.", "missing_target");
    }

    const sb = supabaseAdmin();

    if (catalogItemId) {
      if (!UUID_RE.test(catalogItemId)) throw notFound("Catalog item not found");
      const { data: itemRow } = await sb
        .from("camp_catalog_items")
        .select("id, code, name")
        .eq("id", catalogItemId)
        .eq("camp_id", campId)
        .maybeSingle();
      if (!itemRow) throw notFound("Catalog item not found");

      const item = itemRow as { id: string; code: string; name: string };
      if (item.code === "FREE_VITALS" || item.code === "FREE_CBC") {
        throw conflict("Core camp complimentary items (FREE_VITALS / FREE_CBC) cannot be deleted; edit or deactivate instead.", "protected_item");
      }

      const { count, error: cntErr } = await sb
        .from("camp_registration_items")
        .select("id", { count: "exact", head: true })
        .eq("catalog_item_id", item.id);
      if (cntErr) throw cntErr;

      if ((count ?? 0) > 0) {
        const { error: archErr } = await sb
          .from("camp_catalog_items")
          .update({ is_active: false })
          .eq("id", item.id)
          .eq("camp_id", campId);
        if (archErr) throw archErr;

        await writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: "CAMP_CATALOG_ITEM_ARCHIVED",
          resourceType: "camp_catalog_item",
          resourceId: item.id,
          metadata: { campId, code: item.code, name: item.name, referenceCount: count ?? 0 },
        });

        const refreshed = await loadFullAdminConfig(campId);
        return json({
          ...refreshed,
          deleted: false,
          archived: true,
          reason: "Referenced by existing bookings — archived instead of deleted.",
        });
      }

      const { error: delErr } = await sb
        .from("camp_catalog_items")
        .delete()
        .eq("id", item.id)
        .eq("camp_id", campId);
      if (delErr) throw delErr;

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "CAMP_CATALOG_ITEM_DELETED",
        resourceType: "camp_catalog_item",
        resourceId: item.id,
        metadata: { campId, code: item.code, name: item.name },
      });

      const refreshed = await loadFullAdminConfig(campId);
      return json({
        ...refreshed,
        deleted: true,
        archived: false,
      });
    }

    // Delete empty slot
    if (!slotId || !UUID_RE.test(slotId)) throw notFound("Slot not found");
    const { data: slotRow } = await sb
      .from("camp_slots")
      .select("id, label, booked_count")
      .eq("id", slotId)
      .eq("camp_id", campId)
      .maybeSingle();
    if (!slotRow) throw notFound("Slot not found");

    const slot = slotRow as { id: string; label: string; booked_count: number };
    if (slot.booked_count > 0) {
      throw conflict("Cannot delete a slot with existing bookings. Pause it instead.", "slot_has_bookings");
    }

    const { error: delSlotErr } = await sb.from("camp_slots").delete().eq("id", slot.id).eq("camp_id", campId);
    if (delSlotErr) throw delSlotErr;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_SLOT_DELETED",
      resourceType: "camp_slot",
      resourceId: slot.id,
      metadata: { campId, label: slot.label },
    });

    const refreshed = await loadFullAdminConfig(campId);
    return json({ ...refreshed, deleted: true });
  },
  { roles: ["admin"] },
);
