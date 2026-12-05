import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import {
  emitCampUpdated,
  formatCampDateLabel,
  notifyCampNoShowNudge,
  notifyCampSlotReminder,
} from "@/server/camp-notifications";
import {
  mapCampRpcError,
  type CampRegistrationRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notifyActionSchema = z.object({
  action: z.enum(["slot_reminder", "noshow_nudge", "mark_no_show", "cancel"]),
  reason: z.string().trim().max(240).optional(),
  sendEmail: z.boolean().optional().default(true),
  /** `day_before` sends the evening-before reminder email; `soon` (default) is the T-60 nudge. */
  lead: z.enum(["day_before", "soon"]).optional(),
});

/**
 * POST /api/admin/camps/[campId]/registrations/[id]/notify
 * Desk actions for sending manual reminders, no-show nudges, marking no-show, or cancelling
 * (the latter two atomically release the 30-min slot & 100-CBC FCFS quota via `cancel_camp_registration`).
 */
export const POST = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) throw notFound("Camp registration not found");
    const body = await parseBody(req, notifyActionSchema);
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
    const [{ data: societyData }, { data: slotData }] = await Promise.all([
      sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
      reg.booked_slot_id
        ? sb.from("camp_slots").select("*").eq("id", reg.booked_slot_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const society = societyData as CampSocietyRow;
    const slotLabel = (slotData as CampSlotRow | null)?.label || "Camp Day Slot";

    if (body.action === "mark_no_show" || body.action === "cancel") {
      const targetStatus = body.action === "mark_no_show" ? "no_show" : "cancelled";
      const { data: rpcRes, error: rpcErr } = await sb.rpc("cancel_camp_registration", {
        p_registration_id: reg.id,
        p_actor_id: user.id,
        p_actor_name: user.name || "Camp Desk",
        p_reason: body.reason || null,
        p_target_status: targetStatus,
      });
      if (rpcErr) {
        const mapped = mapCampRpcError(rpcErr);
        if (mapped) throw mapped;
        throw rpcErr;
      }

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: targetStatus === "no_show" ? "CAMP_MARKED_NO_SHOW" : "CAMP_REGISTRATION_CANCELLED",
        resourceType: "camp_registration",
        resourceId: reg.id,
        reason: body.reason || null,
        metadata: { campId: camp.id, bookingCode: reg.booking_code },
      });

      void emitCampUpdated({
        campId: camp.id,
        registrationId: reg.id,
        bookingCode: reg.booking_code,
        status: targetStatus,
        accountUserId: reg.account_user_id,
        reason: targetStatus,
      });

      return json({ ok: true, action: body.action, result: rpcRes });
    }

    const recipient = {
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
      campDateLabel: formatCampDateLabel(camp.camp_date),
      whatsappOptIn: reg.whatsapp_opt_in,
      sentByAdminId: user.id,
    };

    const outcome =
      body.action === "slot_reminder"
        ? await notifyCampSlotReminder({
            ...recipient,
            slotLabel,
            requiresFasting: reg.fasting_plan === "fasting",
            sendEmail: body.sendEmail,
            lead: body.lead,
          })
        : await notifyCampNoShowNudge({
            ...recipient,
            slotLabel,
          });

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: body.action === "slot_reminder" ? "CAMP_SLOT_REMINDER_SENT" : "CAMP_NOSHOW_NUDGE_SENT",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: { campId: camp.id, bookingCode: reg.booking_code },
    });

    return json({ ok: true, action: body.action, outcome });
  },
  { roles: ["admin", "nurse"] },
);
