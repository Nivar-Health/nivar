import "server-only";
import crypto from "node:crypto";
import { supabaseAdmin } from "./supabase";

// Direct Meta WhatsApp Business Cloud API (v21.0) Zero-PHI Utility Adapter (#13).
// Gracefully no-ops when WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN are unset.

export type WhatsAppTemplateName =
  | "nivar_booking_confirmed"
  | "nivar_nurse_assigned"
  | "nivar_nurse_en_route"
  | "nivar_nurse_arrived"
  | "nivar_consult_starting"
  | "nivar_report_ready_secure"
  | "nivar_payment_receipt"
  | "nivar_lead_received"
  | "nivar_visit_feedback"
  | "nivar_booking_updated";

export interface SendWhatsAppTemplateInput {
  templateName: WhatsAppTemplateName;
  phone10: string | null | undefined;
  bodyParams: string[];
  buttonUrlParam?: string;
  recipientUserId?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  idempotencyKey?: string;
  previewText?: string;
}

export interface WhatsAppDispatchResult {
  ok: boolean;
  status: "sent" | "skipped" | "failed";
  skipped?: "opted_out" | "invalid_phone" | "duplicate" | "unconfigured";
  provider: "meta_cloud" | "console";
  waMessageId?: string | null;
  error?: string;
}

function normalizeWhatsAppPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) return digits;
  return null;
}

/** Verify Meta Cloud API `X-Hub-Signature-256` webhook header using timing-safe HMAC-SHA256 (fail-closed). */
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string | null | undefined,
): boolean {
  if (!appSecret) return false;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const provided = signatureHeader.slice("sha256=".length).trim();
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Dispatch a Meta-approved zero-PHI Utility template via WhatsApp Cloud API v21.0
 * and record idempotent logs into `public.notification_logs` & `public.whatsapp_messages`.
 */
export async function sendWhatsAppTemplate(input: SendWhatsAppTemplateInput): Promise<WhatsAppDispatchResult> {
  const waPhone = normalizeWhatsAppPhone(input.phone10);
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const configured = Boolean(phoneNumberId && accessToken);

  if (!waPhone) {
    return { ok: false, status: "skipped", skipped: "invalid_phone", provider: configured ? "meta_cloud" : "console" };
  }

  // Enforce DPDP WhatsApp communication opt-out centrally across all callers
  if (input.recipientUserId) {
    try {
      const { data: prof } = await supabaseAdmin()
        .from("profiles")
        .select("whatsapp_opt_in")
        .eq("id", input.recipientUserId)
        .maybeSingle();
      if (prof && prof.whatsapp_opt_in === false) {
        return {
          ok: false,
          status: "skipped",
          skipped: "opted_out",
          provider: configured ? "meta_cloud" : "console",
        };
      }
    } catch {
      // If column not yet present in minimal local DB, continue best-effort
    }
  }

  const contactHash = crypto.createHash("sha256").update(waPhone).digest("hex");
  const phone10 = waPhone.slice(-10);

  if (input.idempotencyKey) {
    try {
      const { data: existing } = await supabaseAdmin()
        .from("notification_logs")
        .select("id, provider_message_id")
        .eq("idempotency_key", input.idempotencyKey)
        .maybeSingle();
      if (existing) {
        return {
          ok: false,
          status: "skipped",
          skipped: "duplicate",
          provider: configured ? "meta_cloud" : "console",
          waMessageId: (existing as { provider_message_id?: string | null }).provider_message_id ?? null,
        };
      }
    } catch {
      // Best-effort dedupe check
    }
  }

  let status: "sent" | "skipped" | "failed" = "skipped";
  let waMessageId: string | null = null;
  let errorMessage: string | null = null;

  if (configured) {
    try {
      const components: Array<Record<string, unknown>> = [
        {
          type: "body",
          parameters: input.bodyParams.map((text) => ({ type: "text", text: String(text).slice(0, 200) })),
        },
      ];
      if (input.buttonUrlParam) {
        components.push({
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [{ type: "text", text: input.buttonUrlParam }],
        });
      }

      const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: waPhone,
          type: "template",
          template: {
            name: input.templateName,
            language: { code: "en_IN" },
            components,
          },
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Meta Graph ${res.status}: ${errText.slice(0, 200)}`);
      }
      const data = (await res.json().catch(() => ({}))) as { messages?: Array<{ id?: string }> };
      waMessageId = data.messages?.[0]?.id ?? null;
      status = "sent";
    } catch (err) {
      status = "failed";
      errorMessage = err instanceof Error ? err.message : "WhatsApp dispatch failed";
      console.error(`[whatsapp] ${input.templateName} failed:`, errorMessage);
    }
  } else if (process.env.NODE_ENV !== "production") {
    console.info(`[whatsapp:console] ${input.templateName} -> ${contactHash.slice(0, 10)}...`);
  }

  const sb = supabaseAdmin();
  try {
    await sb.from("notification_logs").insert({
      channel: "whatsapp",
      template_key: input.templateName,
      recipient_user_id: input.recipientUserId ?? null,
      recipient_contact_hash: contactHash,
      booking_id: input.bookingId ?? null,
      lead_id: input.leadId ?? null,
      provider: configured ? "meta_cloud" : "console",
      provider_message_id: waMessageId,
      status,
      error_message: errorMessage,
      idempotency_key: input.idempotencyKey ?? null,
    });
  } catch {
    // Non-blocking
  }

  if (status === "sent") {
    try {
      await sb.from("whatsapp_messages").insert({
        direction: "outbound",
        wa_message_id: waMessageId,
        phone: phone10,
        profile_id: input.recipientUserId ?? null,
        booking_id: input.bookingId ?? null,
        lead_id: input.leadId ?? null,
        template_name: input.templateName,
        body_preview: (input.previewText || `Template: ${input.templateName}`).slice(0, 300),
        status: "sent",
      });
    } catch {
      // Non-blocking
    }
  }

  return {
    ok: status === "sent",
    status,
    ...(status === "skipped" ? { skipped: "unconfigured" as const } : {}),
    provider: configured ? "meta_cloud" : "console",
    waMessageId,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}

/** Fire-and-forget wrapper so WhatsApp notifications NEVER block API requests. */
export function fireWhatsAppTemplate(input: SendWhatsAppTemplateInput): void {
  void sendWhatsAppTemplate(input).catch(() => {});
}
