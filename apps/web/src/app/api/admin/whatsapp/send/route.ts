import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { badRequest, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";
import {
  isWhatsAppSandboxMode,
  normalizePhone10,
  sendWhatsAppTemplate,
  sendWhatsAppText,
  type WhatsAppTemplateName,
} from "@/server/whatsapp";

const ALLOWED_TEMPLATES = [
  "nivar_camp_registered",
  "nivar_camp_slot_reminder",
  "nivar_camp_blood_drawn",
  "nivar_camp_samples_in_lab",
  "nivar_camp_report_ready",
  "nivar_camp_noshow_nudge",
  "nivar_booking_confirmed",
  "nivar_nurse_assigned",
  "nivar_nurse_en_route",
  "nivar_nurse_arrived",
  "nivar_consult_starting",
  "nivar_report_ready_secure",
  "nivar_payment_receipt",
  "nivar_lead_received",
  "nivar_visit_feedback",
  "nivar_booking_updated",
] as const;

const sendSchema = z.object({
  phone: z.string().trim().min(10).max(20),
  mode: z.enum(["text", "template"]),
  body: z.string().trim().max(4096).optional(),
  templateName: z.enum(ALLOWED_TEMPLATES).optional(),
  bodyParams: z.array(z.string().max(200)).max(10).optional(),
  buttonUrlParam: z.string().max(300).optional(),
  campId: z.string().uuid().optional().nullable(),
  campRegistrationId: z.string().uuid().optional().nullable(),
  bookingId: z.string().uuid().optional().nullable(),
});

function formatEndTimeLabel(raw: string | null | undefined): string {
  if (!raw) return "5:00 PM";
  const [hStr, mStr] = raw.split(":");
  const h = Number(hStr);
  const m = Number(mStr ?? "0");
  if (!Number.isFinite(h)) return "5:00 PM";
  const h12 = h % 12 || 12;
  const suffix = h < 12 ? "AM" : "PM";
  return `${h12}:${String(Number.isFinite(m) ? m : 0).padStart(2, "0")} ${suffix}`;
}

/**
 * POST /api/admin/whatsapp/send
 * Sends either a free-form 24h reply (`mode: "text"`) or an approved template (`mode: "template"`),
 * auto-interpolating linked Society Camp registration variables when sending camp quick-templates.
 */
export const POST = withAuth(
  async (req, { user }) => {
    const input = await parseBody(req, sendSchema);
    const phone10 = normalizePhone10(input.phone);
    if (!phone10) {
      throw badRequest("Enter a valid 10-digit Indian mobile number.", "invalid_phone");
    }

    const sb = supabaseAdmin();

    // Resolve linked profile & camp registration context
    const [profileRes, regRes] = await Promise.all([
      sb.from("profiles").select("id, name").eq("phone", phone10).eq("role", "customer").maybeSingle(),
      input.campRegistrationId
        ? sb
            .from("camp_registrations")
            .select("id, camp_id, booked_slot_id, booking_code, patient_name")
            .eq("id", input.campRegistrationId)
            .maybeSingle()
        : sb
            .from("camp_registrations")
            .select("id, camp_id, booked_slot_id, booking_code, patient_name")
            .eq("phone", phone10)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
    ]);

    const profile = profileRes.data as { id: string; name: string } | null;
    const reg = regRes.data as {
      id: string;
      camp_id: string;
      booked_slot_id: string | null;
      booking_code: string;
      patient_name: string;
    } | null;

    const campId = input.campId ?? reg?.camp_id ?? null;
    const campRegistrationId = input.campRegistrationId ?? reg?.id ?? null;

    if (input.mode === "text") {
      if (!input.body || !input.body.trim()) {
        throw badRequest("Enter a reply message to send.", "empty_body");
      }

      const result = await sendWhatsAppText({
        phone: phone10,
        body: input.body,
        recipientUserId: profile?.id ?? null,
        campId,
        campRegistrationId,
        bookingId: input.bookingId ?? null,
        sentByAdminId: user.id,
      });

      await writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "ADMIN_WHATSAPP_SEND",
        resourceType: campRegistrationId ? "camp_registration" : "whatsapp_thread",
        resourceId: campRegistrationId ?? phone10,
        metadata: {
          mode: "text",
          status: result.status,
          skipped: result.skipped ?? null,
          provider: result.provider,
          waMessageId: result.waMessageId ?? null,
        },
      });

      let message = null;
      if (result.messageId) {
        const { data: mRow } = await sb.from("whatsapp_messages").select("*").eq("id", result.messageId).maybeSingle();
        message = mRow ?? null;
      }

      return json({ ok: result.ok, result, message, sandboxMode: isWhatsAppSandboxMode() }, result.ok ? 201 : 200);
    }

    // Template send path
    if (!input.templateName) {
      throw badRequest("Select a WhatsApp template to send.", "template_required");
    }

    let bodyParams = input.bodyParams;
    let buttonUrlParam = input.buttonUrlParam;

    if (!bodyParams || bodyParams.length === 0) {
      let societyName = "Salarpuria Sanctity";
      let venue = "Salarpuria Sanctity Clubhouse";
      let slotLabel = "your booked slot";
      let endTimeLabel = "5:00 PM";

      if (reg) {
        const [campRes, slotRes] = await Promise.all([
          sb
            .from("camps")
            .select("venue, end_time, society:camp_societies(name)")
            .eq("id", reg.camp_id)
            .maybeSingle(),
          reg.booked_slot_id
            ? sb.from("camp_slots").select("label").eq("id", reg.booked_slot_id).maybeSingle()
            : Promise.resolve({ data: null }),
        ]);

        const campRow = campRes.data as {
          venue?: string;
          end_time?: string;
          society?: { name?: string } | Array<{ name?: string }> | null;
        } | null;
        const soc = Array.isArray(campRow?.society) ? campRow?.society[0] : campRow?.society;
        if (soc?.name) societyName = soc.name;
        if (campRow?.venue) venue = campRow.venue;
        endTimeLabel = formatEndTimeLabel(campRow?.end_time);
        const slotRow = slotRes.data as { label?: string } | null;
        if (slotRow?.label) slotLabel = slotRow.label;
      }

      const displayName = (reg?.patient_name || profile?.name || "there").trim();
      const firstName = displayName.split(/\s+/)[0] || "there";
      const bookingCode = reg?.booking_code || "your booking";

      switch (input.templateName as WhatsAppTemplateName) {
        case "nivar_camp_registered":
          bodyParams = [firstName, bookingCode, slotLabel, venue];
          if (!buttonUrlParam && reg?.id) buttonUrlParam = `app/camp/${reg.id}`;
          break;
        case "nivar_camp_slot_reminder":
          bodyParams = [bookingCode, slotLabel, venue];
          if (!buttonUrlParam && reg?.id) buttonUrlParam = `app/camp/${reg.id}`;
          break;
        case "nivar_camp_blood_drawn":
          bodyParams = [firstName, bookingCode, societyName];
          if (!buttonUrlParam && reg?.id) buttonUrlParam = `app/camp/${reg.id}`;
          break;
        case "nivar_camp_samples_in_lab":
          bodyParams = [bookingCode];
          break;
        case "nivar_camp_report_ready":
          bodyParams = [firstName, bookingCode, societyName];
          if (!buttonUrlParam && reg?.id) buttonUrlParam = `app/camp/${reg.id}/report`;
          break;
        case "nivar_camp_noshow_nudge":
          bodyParams = [firstName, bookingCode, slotLabel, societyName, endTimeLabel];
          break;
        default:
          bodyParams = [bookingCode];
          break;
      }
    }

    const result = await sendWhatsAppTemplate({
      templateName: input.templateName as WhatsAppTemplateName,
      phone10,
      bodyParams,
      buttonUrlParam,
      recipientUserId: profile?.id ?? null,
      campId,
      campRegistrationId,
      bookingId: input.bookingId ?? null,
      sentByAdminId: user.id,
      metadata: { triggeredByAdminConsole: true },
    });

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ADMIN_WHATSAPP_SEND",
      resourceType: campRegistrationId ? "camp_registration" : "whatsapp_thread",
      resourceId: campRegistrationId ?? phone10,
      metadata: {
        mode: "template",
        templateName: input.templateName,
        status: result.status,
        skipped: result.skipped ?? null,
        provider: result.provider,
        waMessageId: result.waMessageId ?? null,
      },
    });

    let message = null;
    if (result.messageId) {
      const { data: mRow } = await sb.from("whatsapp_messages").select("*").eq("id", result.messageId).maybeSingle();
      message = mRow ?? null;
    }

    return json({ ok: result.ok, result, message, sandboxMode: isWhatsAppSandboxMode() }, result.ok ? 201 : 200);
  },
  { roles: ["admin"] },
);
