import { z } from "zod";
import { findOverlappingCatalogTestCodes } from "@/lib/camp-types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import {
  mapCampRpcError,
  toCampCatalogItemDto,
  type CampCatalogItemRow,
} from "@/server/camp-service";
import { badRequest, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, uuidSchema } from "@/server/validate";
import { assertUserCanAccessCampRegistration, loadSinglePatientRegistration } from "../../../_lib";

const PRE_BLOOD_DRAW_STATUSES = new Set(["confirmed", "checked_in", "vitals_done", "doctor_consulted"]);

const addItemsSchema = z
  .object({
    catalogItemIds: z.array(uuidSchema).max(20).optional().default([]),
    claimFreeCbc: z.boolean().optional().default(false),
  })
  .refine((data) => data.catalogItemIds.length > 0 || data.claimFreeCbc, {
    message: "Select at least one test, package, or complimentary CBC to add.",
  });

/**
 * POST /api/camp/registrations/[id]/items
 * Patient self-service endpoint to add subsidized camp tests/packages (or claim an available
 * complimentary CBC on a Vitals-Only pass) anytime before blood sample collection.
 * Strictly Pay-at-Camp-Desk only (UPI / Cash at canopy).
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const { row, dto } = await loadSinglePatientRegistration(params.id);
    assertUserCanAccessCampRegistration(user, row);

    if (!PRE_BLOOD_DRAW_STATUSES.has(row.status)) {
      throw badRequest(
        "Additional tests can only be added before blood sample collection begins.",
        "cannot_modify_items",
      );
    }

    const body = await parseBody(req, addItemsSchema);
    const sb = supabaseAdmin();

    // Load active catalog to filter out duplicates & package-covered individual tests
    let filteredCatalogIds: string[] = [];
    if (body.catalogItemIds.length > 0) {
      const { data: catalogData, error: catalogErr } = await sb
        .from("camp_catalog_items")
        .select("*")
        .eq("camp_id", row.camp_id)
        .eq("is_active", true);
      if (catalogErr) throw catalogErr;

      const catalog = ((catalogData ?? []) as unknown as CampCatalogItemRow[]).map(toCampCatalogItemDto);
      const catalogById = new Map(catalog.map((item) => [item.id, item]));
      const existingCatalogIds = new Set(dto.items.map((item) => item.catalogItemId));

      const candidateIds = [...new Set(body.catalogItemIds)].filter((itemId) => {
        if (existingCatalogIds.has(itemId)) return false;
        const item = catalogById.get(itemId);
        return Boolean(
          item &&
            (item.itemType === "subsidized_package" ||
              item.itemType === "subsidized_test" ||
              item.code === "FREE_ECG"),
        );
      });

      const combinedIds = [...existingCatalogIds, ...candidateIds];
      const overlappingCodes = new Set(Object.keys(findOverlappingCatalogTestCodes(combinedIds, catalog)));

      filteredCatalogIds = candidateIds.filter((itemId) => {
        const item = catalogById.get(itemId);
        return !(item && item.itemType === "subsidized_test" && overlappingCodes.has(item.code));
      });
    }

    if (body.claimFreeCbc) {
      const { error: cbcErr } = await sb.rpc("claim_free_cbc_for_existing_registration", {
        p_registration_id: row.id,
        p_actor_id: user.id,
      });
      if (cbcErr) {
        const mapped = mapCampRpcError(cbcErr);
        if (mapped) throw mapped;
        throw cbcErr;
      }
    }

    if (filteredCatalogIds.length > 0) {
      const { error: addErr } = await sb.rpc("add_camp_registration_items", {
        p_registration_id: row.id,
        p_catalog_item_ids: filteredCatalogIds,
        p_added_via: "desk_upsell",
        p_actor_id: user.id,
      });
      if (addErr) {
        const mapped = mapCampRpcError(addErr);
        if (mapped) throw mapped;
        throw addErr;
      }
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_PATIENT_ITEMS_ADDED",
      resourceType: "camp_registration",
      resourceId: row.id,
      metadata: {
        campId: row.camp_id,
        bookingCode: row.booking_code,
        addedCatalogItemIds: filteredCatalogIds,
        claimFreeCbc: body.claimFreeCbc,
      },
    });

    const refreshed = await loadSinglePatientRegistration(row.id);
    void emitCampUpdated({
      campId: row.camp_id,
      registrationId: row.id,
      bookingCode: row.booking_code,
      status: refreshed.dto.status,
      accountUserId: row.account_user_id,
      reason: "items_added",
    });

    return json({ registration: refreshed.dto });
  },
  { roles: ["customer"] },
);
