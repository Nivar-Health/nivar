import { NextResponse } from "next/server";
import { badRequest, errorResponse, json, unauthorized } from "@/server/errors";
import { notifyAdmins } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import {
  broadcastWhatsAppMessageEvent,
  broadcastWhatsAppStatusEvent,
  verifyMetaWebhookSignature,
  type WhatsAppMessageType,
} from "@/server/whatsapp";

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

interface MetaInboundMessage {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  image?: { id?: string; mime_type?: string; caption?: string };
  document?: { id?: string; filename?: string; mime_type?: string; caption?: string };
  audio?: { id?: string; mime_type?: string };
  video?: { id?: string; mime_type?: string; caption?: string };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
}

interface MetaWebhookBody {
  entry?: Array<{
    changes?: Array<{
      value?: {
        statuses?: Array<{
          id?: string;
          status?: string;
          recipient_id?: string;
          timestamp?: string;
          errors?: Array<{ code?: number; title?: string; message?: string }>;
        }>;
        messages?: MetaInboundMessage[];
      };
    }>;
  }>;
}

function parseInboundMessage(msg: MetaInboundMessage): {
  messageType: WhatsAppMessageType;
  bodyText: string;
  mediaFilename: string | null;
  mediaMimeType: string | null;
  metaExtras: Record<string, unknown>;
} {
  const rawType = (msg.type || "").toLowerCase();
  if (rawType === "text" || msg.text?.body) {
    return {
      messageType: "text",
      bodyText: (msg.text?.body || "").trim() || "[Empty message]",
      mediaFilename: null,
      mediaMimeType: null,
      metaExtras: {},
    };
  }
  if (rawType === "button" || msg.button?.text) {
    return {
      messageType: "button",
      bodyText: (msg.button?.text || "[Quick reply]").trim(),
      mediaFilename: null,
      mediaMimeType: null,
      metaExtras: msg.button?.payload ? { buttonPayload: msg.button.payload } : {},
    };
  }
  if (rawType === "interactive" || msg.interactive) {
    const title =
      msg.interactive?.button_reply?.title ||
      msg.interactive?.list_reply?.title ||
      "[Interactive reply]";
    return {
      messageType: "interactive",
      bodyText: title.trim(),
      mediaFilename: null,
      mediaMimeType: null,
      metaExtras: {
        interactiveType: msg.interactive?.type ?? null,
        replyId: msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? null,
      },
    };
  }
  if (rawType === "document" || msg.document) {
    const fname = msg.document?.filename || "document";
    const body = msg.document?.caption?.trim() || `[Document: ${fname}]`;
    return {
      messageType: "document",
      bodyText: body,
      mediaFilename: msg.document?.filename ?? null,
      mediaMimeType: msg.document?.mime_type ?? null,
      metaExtras: msg.document?.id ? { waMediaId: msg.document.id } : {},
    };
  }
  if (rawType === "image" || msg.image) {
    return {
      messageType: "image",
      bodyText: msg.image?.caption?.trim() || "[Image attachment]",
      mediaFilename: null,
      mediaMimeType: msg.image?.mime_type ?? null,
      metaExtras: msg.image?.id ? { waMediaId: msg.image.id } : {},
    };
  }
  if (rawType === "audio" || msg.audio) {
    return {
      messageType: "audio",
      bodyText: "[Voice/audio message]",
      mediaFilename: null,
      mediaMimeType: msg.audio?.mime_type ?? null,
      metaExtras: msg.audio?.id ? { waMediaId: msg.audio.id } : {},
    };
  }
  if (rawType === "video" || msg.video) {
    return {
      messageType: "video",
      bodyText: msg.video?.caption?.trim() || "[Video attachment]",
      mediaFilename: null,
      mediaMimeType: msg.video?.mime_type ?? null,
      metaExtras: msg.video?.id ? { waMediaId: msg.video.id } : {},
    };
  }
  if (rawType === "location" || msg.location) {
    const label = [msg.location?.name, msg.location?.address].filter(Boolean).join(" — ");
    return {
      messageType: "location",
      bodyText: label ? `[Location: ${label}]` : "[Shared location]",
      mediaFilename: null,
      mediaMimeType: null,
      metaExtras: {
        lat: msg.location?.latitude ?? null,
        lng: msg.location?.longitude ?? null,
      },
    };
  }
  return {
    messageType: "unknown",
    bodyText: `[${rawType || "media"} message]`,
    mediaFilename: null,
    mediaMimeType: null,
    metaExtras: {},
  };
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
          const mappedStatus = (["sent", "delivered", "read", "failed"] as const).find((s) => s === st.status);
          if (!mappedStatus) continue;
          const errTitle = st.errors?.[0]?.title ?? st.errors?.[0]?.message ?? null;

          const [, msgUpdate] = await Promise.all([
            sb
              .from("notification_logs")
              .update({ status: mappedStatus, ...(errTitle ? { error_message: errTitle } : {}) })
              .eq("provider_message_id", st.id),
            sb
              .from("whatsapp_messages")
              .update({ status: mappedStatus })
              .eq("wa_message_id", st.id)
              .select("id, phone, camp_registration_id")
              .maybeSingle(),
          ]);

          const row = msgUpdate.data as { id?: string; phone?: string; camp_registration_id?: string | null } | null;
          const recipientDigits = st.recipient_id?.replace(/\D/g, "") ?? "";
          const fallbackPhone = recipientDigits.length >= 10 ? recipientDigits.slice(-10) : null;

          await broadcastWhatsAppStatusEvent({
            id: row?.id ?? null,
            waMessageId: st.id,
            phone: row?.phone ?? fallbackPhone,
            campRegistrationId: row?.camp_registration_id ?? null,
            status: mappedStatus,
            errorMessage: errTitle,
            updatedAt: new Date().toISOString(),
          });
        }

        // 2. Inbound patient messages
        for (const msg of val.messages ?? []) {
          if (!msg.from) continue;
          const digits = msg.from.replace(/\D/g, "");
          const phone10 = digits.length >= 10 ? digits.slice(-10) : digits;
          const parsed = parseInboundMessage(msg);
          const bodyText = parsed.bodyText.slice(0, 4096);
          const bodyPreview = bodyText.slice(0, 300);

          // Match to profile, latest lead, and latest Society Health Camp registration in parallel
          const [profileRes, leadRes, campRegRes] = await Promise.all([
            sb.from("profiles").select("id").eq("phone", phone10).eq("role", "customer").limit(1).maybeSingle(),
            sb.from("leads").select("id").eq("phone", phone10).order("created_at", { ascending: false }).limit(1).maybeSingle(),
            sb
              .from("camp_registrations")
              .select("id, camp_id, booking_code")
              .eq("phone", phone10)
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle()
              .then(
                (r) => r,
                () => ({ data: null }),
              ),
          ]);

          const profileId = (profileRes.data as { id?: string } | null)?.id ?? null;
          const leadId = (leadRes.data as { id?: string } | null)?.id ?? null;
          const campReg = campRegRes.data as { id?: string; camp_id?: string; booking_code?: string } | null;
          const campId = campReg?.camp_id ?? null;
          const campRegistrationId = campReg?.id ?? null;

          let bookingId: string | null = null;
          if (profileId) {
            const { data: latestBooking } = await sb
              .from("bookings")
              .select("id")
              .eq("customer_id", profileId)
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            bookingId = (latestBooking as { id?: string } | null)?.id ?? null;
          }

          const nowIso = new Date().toISOString();
          const fullRow = {
            direction: "inbound" as const,
            wa_message_id: msg.id ?? null,
            phone: phone10,
            profile_id: profileId,
            booking_id: bookingId,
            lead_id: leadId,
            camp_id: campId,
            camp_registration_id: campRegistrationId,
            message_type: parsed.messageType,
            body_text: bodyText,
            body_preview: bodyPreview,
            provider: "meta_cloud" as const,
            status: "received",
            read_by_admin_at: null,
            media_filename: parsed.mediaFilename,
            media_mime_type: parsed.mediaMimeType,
            metadata: {
              ...parsed.metaExtras,
              ...(msg.timestamp ? { waTimestamp: msg.timestamp } : {}),
            },
          };

          let insertedId: string | null = null;
          let createdAt = nowIso;

          let upserted: { id?: string; created_at?: string } | null = null;
          const firstUpsert = await sb
            .from("whatsapp_messages")
            .upsert(fullRow, { onConflict: "wa_message_id" })
            .select("id, created_at")
            .maybeSingle();

          if (firstUpsert.error) {
            // Graceful fallback for pre-migration minimal schema
            const fallbackUpsert = await sb
              .from("whatsapp_messages")
              .upsert(
                {
                  direction: "inbound",
                  wa_message_id: msg.id ?? null,
                  phone: phone10,
                  profile_id: profileId,
                  booking_id: bookingId,
                  lead_id: leadId,
                  body_preview: bodyPreview,
                  status: "received",
                },
                { onConflict: "wa_message_id" },
              )
              .select("id, created_at")
              .maybeSingle();
            upserted = fallbackUpsert.data as { id?: string; created_at?: string } | null;
          } else {
            upserted = firstUpsert.data as { id?: string; created_at?: string } | null;
          }

          if (upserted) {
            insertedId = (upserted as { id?: string }).id ?? null;
            createdAt = (upserted as { created_at?: string }).created_at ?? nowIso;
          }

          // Broadcast live inbound message to Admin WhatsApp Console
          await broadcastWhatsAppMessageEvent({
            id: insertedId,
            waMessageId: msg.id ?? null,
            direction: "inbound",
            phone: phone10,
            profileId,
            bookingId,
            leadId,
            campId,
            campRegistrationId,
            messageType: parsed.messageType,
            templateName: null,
            bodyText,
            bodyPreview,
            status: "received",
            provider: "meta_cloud",
            mediaFilename: parsed.mediaFilename,
            mediaMimeType: parsed.mediaMimeType,
            readByAdminAt: null,
            createdAt,
          });

          // Notify Admin Ops (Tier-1 non-PHI: NEVER include raw patient message text in notification)
          const maskedPhone = phone10.length >= 6 ? `+91 ${phone10.slice(0, 2)}XXXX${phone10.slice(-4)}` : phone10;
          const campTag = campReg?.booking_code ? ` (${campReg.booking_code})` : "";
          await notifyAdmins({
            title: `New WhatsApp message${campTag}`,
            body: `Inbound message from ${maskedPhone}. Open WhatsApp Inbox to reply.`,
            bookingId: bookingId ?? undefined,
            leadId: leadId ?? undefined,
            priority: "action",
            category: "whatsapp",
            href: `/admin/whatsapp?phone=${encodeURIComponent(phone10)}`,
            metadata: {
              phone10,
              ...(campRegistrationId ? { campRegistrationId } : {}),
              ...(campId ? { campId } : {}),
            },
          });
        }
      }
    }

    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
