import crypto from "node:crypto";
import { z } from "zod";
import { withAuth } from "@/server/auth";
import { badRequest, forbidden, json } from "@/server/errors";
import { notifyAdmins } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";
import { broadcastWhatsAppMessageEvent, normalizePhone10 } from "@/server/whatsapp";

const simulateSchema = z.object({
  phone: z.string().trim().min(10).max(20),
  body: z.string().trim().min(1, "Enter a message to simulate").max(2000),
});

function isSimulationAllowed(): boolean {
  return (
    process.env.NODE_ENV !== "production" ||
    process.env.NEXT_PUBLIC_DEMO_MODE === "true" ||
    process.env.WHATSAPP_SANDBOX_MODE === "true"
  );
}

/**
 * POST /api/admin/whatsapp/simulate-inbound
 * Dev / demo / sandbox helper that simulates an inbound WhatsApp reply from a resident,
 * linking their profile & latest camp registration and broadcasting live to Admin Realtime.
 */
export const POST = withAuth(
  async (req) => {
    if (!isSimulationAllowed()) {
      throw forbidden("Simulated WhatsApp inbound messages are disabled in production.", "sandbox_disabled");
    }

    const { phone, body } = await parseBody(req, simulateSchema);
    const phone10 = normalizePhone10(phone);
    if (!phone10) {
      throw badRequest("Enter a valid 10-digit Indian mobile number.", "invalid_phone");
    }

    const sb = supabaseAdmin();
    const [profileRes, leadRes, regRes] = await Promise.all([
      sb.from("profiles").select("id").eq("phone", phone10).eq("role", "customer").maybeSingle(),
      sb.from("leads").select("id").eq("phone", phone10).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      sb
        .from("camp_registrations")
        .select("id, camp_id, booking_code")
        .eq("phone", phone10)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const profileId = (profileRes.data as { id?: string } | null)?.id ?? null;
    const leadId = (leadRes.data as { id?: string } | null)?.id ?? null;
    const reg = regRes.data as { id?: string; camp_id?: string; booking_code?: string } | null;

    let bookingId: string | null = null;
    if (profileId) {
      const { data: bRow } = await sb
        .from("bookings")
        .select("id")
        .eq("customer_id", profileId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      bookingId = (bRow as { id?: string } | null)?.id ?? null;
    }

    const waMessageId = `mock_in_${crypto.randomUUID()}`;
    const bodyPreview = body.slice(0, 300);

    const { data: inserted, error } = await sb
      .from("whatsapp_messages")
      .insert({
        direction: "inbound",
        wa_message_id: waMessageId,
        phone: phone10,
        profile_id: profileId,
        booking_id: bookingId,
        lead_id: leadId,
        camp_id: reg?.camp_id ?? null,
        camp_registration_id: reg?.id ?? null,
        message_type: "text",
        body_text: body,
        body_preview: bodyPreview,
        provider: "console",
        status: "received",
        read_by_admin_at: null,
        metadata: { simulated: true },
      })
      .select("*")
      .single();
    if (error) throw error;

    const row = inserted as { id: string; created_at: string };

    await broadcastWhatsAppMessageEvent({
      id: row.id,
      waMessageId,
      direction: "inbound",
      phone: phone10,
      profileId,
      bookingId,
      leadId,
      campId: reg?.camp_id ?? null,
      campRegistrationId: reg?.id ?? null,
      messageType: "text",
      templateName: null,
      bodyText: body,
      bodyPreview,
      status: "received",
      provider: "console",
      readByAdminAt: null,
      createdAt: row.created_at,
    });

    const maskedPhone = `+91 ${phone10.slice(0, 2)}XXXX${phone10.slice(-4)}`;
    const tag = reg?.booking_code ? ` (${reg.booking_code})` : "";
    await notifyAdmins({
      title: `New WhatsApp message${tag}`,
      body: `Inbound message from ${maskedPhone}. Open WhatsApp Inbox to reply.`,
      priority: "action",
      category: "whatsapp",
      href: `/admin/whatsapp?phone=${encodeURIComponent(phone10)}`,
      metadata: { phone10, simulated: true, ...(reg?.id ? { campRegistrationId: reg.id } : {}) },
    });

    return json({ ok: true, message: inserted }, 201);
  },
  { roles: ["admin"] },
);
