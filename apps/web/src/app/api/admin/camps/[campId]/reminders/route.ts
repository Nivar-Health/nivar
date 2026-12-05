import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { formatCampDateLabel, notifyCampSlotReminder } from "@/server/camp-notifications";
import type { CampRegistrationRow, CampRow, CampSlotRow, CampSocietyRow } from "@/server/camp-service";
import { json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Keep provider fan-out gentle so a 150-registration camp never trips Resend/Meta rate limits.
const BATCH_SIZE = 5;

const bulkReminderSchema = z.object({
  lead: z.enum(["day_before", "soon"]).default("day_before"),
  /** Optional 30-min slot filter so the desk can remind one slot at a time. */
  slotId: z.string().uuid().optional(),
});

/**
 * POST /api/admin/camps/[campId]/reminders
 * Sends the slot reminder to every still-confirmed registration of a camp in one desk action.
 * `lead: "day_before"` sends the evening-before email (+ in-app); `lead: "soon"` is the T-60 nudge
 * which also fires the approved WhatsApp template. Respects per-registration email/WhatsApp opt-outs.
 */
export const POST = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId)) throw notFound("Camp not found");
    const body = await parseBody(req, bulkReminderSchema);
    const sb = supabaseAdmin();

    const { data: campData } = await sb.from("camps").select("*").eq("id", params.campId).maybeSingle();
    if (!campData) throw notFound("Camp not found");
    const camp = campData as CampRow;

    let regQuery = sb
      .from("camp_registrations")
      .select("*")
      .eq("camp_id", camp.id)
      .eq("status", "confirmed")
      .order("booked_slot_start_at", { ascending: true, nullsFirst: false });
    if (body.slotId) regQuery = regQuery.eq("booked_slot_id", body.slotId);

    const [{ data: societyData }, { data: slotData }, { data: regData }] = await Promise.all([
      sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
      sb.from("camp_slots").select("*").eq("camp_id", camp.id),
      regQuery,
    ]);

    const society = societyData as CampSocietyRow;
    const slotLabelById = new Map((slotData as CampSlotRow[] | null ?? []).map((s) => [s.id, s.label]));
    const registrations = (regData as CampRegistrationRow[] | null) ?? [];
    const campDateLabel = formatCampDateLabel(camp.camp_date);

    const summary = { total: registrations.length, emailSent: 0, whatsappSent: 0, skipped: 0, failed: 0 };

    for (let i = 0; i < registrations.length; i += BATCH_SIZE) {
      const batch = registrations.slice(i, i + BATCH_SIZE);
      const outcomes = await Promise.allSettled(
        batch.map((reg) =>
          notifyCampSlotReminder({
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
            campDateLabel,
            whatsappOptIn: reg.whatsapp_opt_in,
            slotLabel: slotLabelById.get(reg.booked_slot_id ?? "") || "Camp Day Slot",
            requiresFasting: reg.fasting_plan === "fasting",
            sendEmail: reg.email_opt_in !== false,
            lead: body.lead,
            sentByAdminId: user.id,
          }),
        ),
      );

      for (const res of outcomes) {
        if (res.status === "rejected") {
          summary.failed += 1;
          continue;
        }
        const { email, whatsapp } = res.value;
        if (email?.status === "sent") summary.emailSent += 1;
        else if (email?.status === "failed" || email?.status === "error") summary.failed += 1;
        else summary.skipped += 1;
        if (whatsapp?.status === "sent") summary.whatsappSent += 1;
      }
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_BULK_SLOT_REMINDERS_SENT",
      resourceType: "camp",
      resourceId: camp.id,
      metadata: { lead: body.lead, slotId: body.slotId ?? null, ...summary },
    });

    return json({ ok: true, lead: body.lead, summary });
  },
  { roles: ["admin", "nurse"] },
);
