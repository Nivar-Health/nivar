import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import {
  mapCampRpcError,
  toCampCatalogItemDto,
  toCampSlotDto,
  type CampCatalogItemRow,
  type CampRow,
  type CampSlotRow,
} from "@/server/camp-service";
import { badRequest, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, uuidSchema } from "@/server/validate";
import { assertUserCanAccessCampRegistration, loadSinglePatientRegistration } from "../../_lib";

const PRE_BLOOD_DRAW_STATUSES = new Set(["confirmed", "checked_in", "vitals_done", "doctor_consulted"]);

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("cancel"),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("reschedule"),
    slotId: uuidSchema,
  }),
]);

/**
 * GET /api/camp/registrations/[id]
 * Returns a single hydrated patient-safe Digital Camp Pass, plus active slots (when reschedulable)
 * and active subsidized catalog items (when pre-blood-draw add-ons are allowed).
 */
export const GET = withAuth<{ id: string }>(async (_req, { user, params }) => {
  const { row, dto } = await loadSinglePatientRegistration(params.id);
  assertUserCanAccessCampRegistration(user, row);

  const sb = supabaseAdmin();
  const canReschedule = row.status === "confirmed" || row.status === "checked_in";
  const canAddTests = PRE_BLOOD_DRAW_STATUSES.has(row.status);

  const [slotsRes, catalogRes, campMetaRes] = await Promise.all([
    canReschedule
      ? sb
          .from("camp_slots")
          .select("*")
          .eq("camp_id", row.camp_id)
          .eq("is_active", true)
          .order("slot_date", { ascending: true })
          .order("start_time", { ascending: true })
      : Promise.resolve({ data: null, error: null }),
    canAddTests
      ? sb
          .from("camp_catalog_items")
          .select("*")
          .eq("camp_id", row.camp_id)
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .order("name", { ascending: true })
      : Promise.resolve({ data: null, error: null }),
    canAddTests && !row.free_cbc_granted
      ? sb
          .from("camps")
          .select("free_cbc_mode, free_cbc_quota, free_cbc_claimed_count")
          .eq("id", row.camp_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const availableSlots = slotsRes.data
    ? (slotsRes.data as unknown as CampSlotRow[]).map(toCampSlotDto)
    : null;
  const availableCatalogItems = catalogRes.data
    ? (catalogRes.data as unknown as CampCatalogItemRow[])
        .filter(
          (item) =>
            item.item_type === "subsidized_package" ||
            item.item_type === "subsidized_test" ||
            item.code === "FREE_ECG",
        )
        .map(toCampCatalogItemDto)
    : [];

  let freeCbcAvailable = false;
  if (campMetaRes.data) {
    const cm = campMetaRes.data as unknown as Pick<
      CampRow,
      "free_cbc_mode" | "free_cbc_quota" | "free_cbc_claimed_count"
    >;
    freeCbcAvailable = cm.free_cbc_mode === "unlimited" || cm.free_cbc_claimed_count < cm.free_cbc_quota;
  }

  return json({
    registration: dto,
    slots: availableSlots,
    availableCatalogItems,
    freeCbcAvailable,
  });
});

/**
 * PATCH /api/camp/registrations/[id]
 * Allows the resident (or admin) to cancel or reschedule their 30-min slot before blood draw.
 */
export const PATCH = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const { row } = await loadSinglePatientRegistration(params.id);
    assertUserCanAccessCampRegistration(user, row);

    const body = await parseBody(req, patchSchema);
    const sb = supabaseAdmin();
    const actorName = user.name?.trim() || (user.role === "admin" ? "Admin" : "Resident");

    if (body.action === "cancel") {
      if (["blood_drawn", "samples_in_lab", "report_ready", "completed"].includes(row.status)) {
        throw badRequest(
          "Your registration cannot be cancelled after blood sample collection has started.",
          "cannot_cancel_after_blood_draw",
        );
      }

      const { error: rpcErr } = await sb.rpc("cancel_camp_registration", {
        p_registration_id: row.id,
        p_actor_id: user.id,
        p_actor_name: actorName,
        p_reason: body.reason?.trim() || "Cancelled by resident",
        p_target_status: "cancelled",
      });
      if (rpcErr) {
        const mapped = mapCampRpcError(rpcErr);
        if (mapped) throw mapped;
        throw rpcErr;
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "CAMP_REGISTRATION_CANCELLED",
        resourceType: "camp_registration",
        resourceId: row.id,
        reason: body.reason?.trim() || "Cancelled by resident",
        metadata: { campId: row.camp_id, bookingCode: row.booking_code },
      });

      const refreshed = await loadSinglePatientRegistration(row.id);
      void emitCampUpdated({
        campId: row.camp_id,
        registrationId: row.id,
        bookingCode: row.booking_code,
        status: "cancelled",
        accountUserId: row.account_user_id,
        reason: "cancelled",
      });

      return json({ registration: refreshed.dto });
    }

    // action === "reschedule"
    if (row.status !== "confirmed" && row.status !== "checked_in") {
      throw badRequest("You can only change your slot before check-in or blood draw.", "cannot_reschedule");
    }

    const { error: rpcErr } = await sb.rpc("reschedule_camp_registration_slot", {
      p_registration_id: row.id,
      p_new_slot_id: body.slotId,
      p_actor_name: actorName,
    });
    if (rpcErr) {
      const mapped = mapCampRpcError(rpcErr);
      if (mapped) throw mapped;
      throw rpcErr;
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_SLOT_RESCHEDULED",
      resourceType: "camp_registration",
      resourceId: row.id,
      metadata: {
        campId: row.camp_id,
        bookingCode: row.booking_code,
        previousSlotId: row.booked_slot_id,
        newSlotId: body.slotId,
      },
    });

    const refreshed = await loadSinglePatientRegistration(row.id);
    void emitCampUpdated({
      campId: row.camp_id,
      registrationId: row.id,
      bookingCode: row.booking_code,
      status: refreshed.dto.status,
      accountUserId: row.account_user_id,
      reason: "rescheduled",
    });

    return json({ registration: refreshed.dto });
  },
  { roles: ["customer", "admin"] },
);
