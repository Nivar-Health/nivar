import { NextResponse } from "next/server";
import { badRequest, errorResponse, json, unauthorized } from "@/server/errors";
import { notifyAdmins } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { verifyMetaWebhookSignature } from "@/server/whatsapp";

/** GET /api/webhooks/whatsapp — Meta WhatsApp Business Cloud API webhook verification challenge. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();

  if (mode === "subscribe" && expected && token === expected && challenge) {
    return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

interface MetaWebhookBody {
  entry?: Array<{
    changes?: Array<{
      value?: {
        statuses?: Array<{ id?: string; status?: string; errors?: Array<{ title?: string }> }>;
        messages?: Array<{
          id?: string;
          from?: string;
          type?: string;
          text?: { body?: string };
          button?: { text?: string };
          interactive?: { button_reply?: { title?: string } };
        }>;
      };
    }>;
  }>;
}

/** POST /api/webhooks/whatsapp — processes Meta delivery receipts & inbound patient messages. */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
    if (!appSecret) {
      return json(
        { error: { message: "WhatsApp webhook secret is not configured", code: "webhook_unconfigured" } },
        503,
      );
    }
    const sig = req.headers.get("x-hub-signature-256");
    if (!verifyMetaWebhookSignature(rawBody, sig, appSecret)) {
      throw unauthorized("Invalid Meta webhook signature", "invalid_signature");
    }

    let body: MetaWebhookBody;
    try {
      body = JSON.parse(rawBody) as MetaWebhookBody;
    } catch {
      throw badRequest("Malformed JSON", "validation_error");
    }

    const sb = supabaseAdmin();

    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const val = change.value;
        if (!val) continue;

        // 1. Delivery receipt updates (sent -> delivered -> read -> failed)
        for (const st of val.statuses ?? []) {
          if (!st.id || !st.status) continue;
          const mappedStatus = ["sent", "delivered", "read", "failed"].includes(st.status) ? st.status : null;
          if (!mappedStatus) continue;
          const errTitle = st.errors?.[0]?.title ?? null;
          await sb
            .from("notification_logs")
            .update({ status: mappedStatus, ...(errTitle ? { error_message: errTitle } : {}) })
            .eq("provider_message_id", st.id);
          await sb.from("whatsapp_messages").update({ status: mappedStatus }).eq("wa_message_id", st.id);
        }

        // 2. Inbound patient messages
        for (const msg of val.messages ?? []) {
          if (!msg.from) continue;
          const digits = msg.from.replace(/\D/g, "");
          const phone10 = digits.length >= 10 ? digits.slice(-10) : digits;
          const preview =
            msg.text?.body ||
            msg.button?.text ||
            msg.interactive?.button_reply?.title ||
            `[${msg.type || "media"} message]`;

          // Match to profile / latest open booking / latest lead
          const [{ data: profile }, { data: lead }] = await Promise.all([
            sb.from("profiles").select("id").eq("phone", phone10).maybeSingle(),
            sb.from("leads").select("id").eq("phone", phone10).order("created_at", { ascending: false }).limit(1).maybeSingle(),
          ]);

          let bookingId: string | null = null;
          if (profile?.id) {
            const { data: latestBooking } = await sb
              .from("bookings")
              .select("id")
              .eq("customer_id", profile.id)
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            bookingId = (latestBooking?.id as string | undefined) ?? null;
          }

          await sb.from("whatsapp_messages").upsert(
            {
              direction: "inbound",
              wa_message_id: msg.id ?? null,
              phone: phone10,
              profile_id: (profile?.id as string | undefined) ?? null,
              booking_id: bookingId,
              lead_id: (lead?.id as string | undefined) ?? null,
              body_preview: preview.slice(0, 300),
              status: "received",
            },
            { onConflict: "wa_message_id" },
          );

          // Notify Admin Ops (Tier-1 non-PHI: never include raw patient text in notification)
          await notifyAdmins({
            title: "New WhatsApp message",
            body: `Inbound message from +91 ${phone10.slice(0, 2)}XXXX${phone10.slice(-4)}. Open Callbacks/Inbox to respond.`,
            bookingId: bookingId ?? undefined,
            leadId: (lead?.id as string | undefined) ?? undefined,
            priority: "action",
            category: "lead",
            href: "/admin/callbacks?status=new",
          });
        }
      }
    }

    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
