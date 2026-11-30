import crypto from "node:crypto";
import { badRequest, errorResponse, json, unauthorized } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

// Supabase Auth "Send SMS Hook" -> MSG91 India DLT OTP API (#10A).
// Configure in Supabase Dashboard > Auth > Hooks > Send SMS Hook:
//   URL: https://www.nivarhealth.com/api/webhooks/supabase/send-sms
//   Secret: SUPABASE_SMS_HOOK_SECRET (format `v1,whsec_<base64>`)

function verifyStandardWebhookSignature(req: Request, rawBody: string, secret: string): boolean {
  const msgId = req.headers.get("webhook-id") || "";
  const msgTimestamp = req.headers.get("webhook-timestamp") || "";
  const msgSignature = req.headers.get("webhook-signature") || "";
  if (!msgId || !msgTimestamp || !msgSignature) return false;

  // Reject stale replay attempts (> 5 min skew)
  const ts = Number(msgTimestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;

  const cleanSecret = secret.replace(/^v1,whsec_/, "").replace(/^whsec_/, "");
  const secretBytes = Buffer.from(cleanSecret, "base64");
  const signedPayload = `${msgId}.${msgTimestamp}.${rawBody}`;
  const expected = crypto.createHmac("sha256", secretBytes).update(signedPayload, "utf8").digest("base64");

  const candidates = msgSignature
    .split(/\s+/)
    .map((part) => (part.includes(",") ? part.split(",")[1] : part))
    .filter(Boolean);

  const expBuf = Buffer.from(expected, "utf8");
  return candidates.some((sig) => {
    const sigBuf = Buffer.from(sig, "utf8");
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  });
}

/** POST /api/webhooks/supabase/send-sms — dispatches Supabase OTP via MSG91 India DLT Flow API. */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const hookSecret = process.env.SUPABASE_SMS_HOOK_SECRET?.trim();
    if (!hookSecret) {
      return json(
        { error: { http_code: 503, message: "SUPABASE_SMS_HOOK_SECRET is not configured" } },
        503,
      );
    }
    if (!verifyStandardWebhookSignature(req, rawBody, hookSecret)) {
      throw unauthorized("Invalid webhook signature", "invalid_signature");
    }

    let payload: { user?: { phone?: string; id?: string }; sms?: { otp?: string } };
    try {
      payload = JSON.parse(rawBody) as { user?: { phone?: string; id?: string }; sms?: { otp?: string } };
    } catch {
      throw badRequest("Malformed JSON payload", "validation_error");
    }

    const rawPhone = (payload.user?.phone || "").replace(/\D/g, "");
    const otp = (payload.sms?.otp || "").trim();
    if (!rawPhone || !otp) {
      throw badRequest("Missing user.phone or sms.otp", "validation_error");
    }

    const mobile = rawPhone.length === 10 ? `91${rawPhone}` : rawPhone;
    const contactHash = crypto.createHash("sha256").update(mobile).digest("hex");
    const msg91Key = process.env.MSG91_AUTH_KEY?.trim();
    const templateId = process.env.MSG91_OTP_TEMPLATE_ID?.trim();

    let status: "sent" | "skipped" | "failed" = "skipped";
    let providerMessageId: string | null = null;
    let errorMessage: string | null = null;

    if (msg91Key && templateId) {
      const res = await fetch("https://control.msg91.com/api/v5/otp", {
        method: "POST",
        headers: {
          authkey: msg91Key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          template_id: templateId,
          mobile,
          otp,
          ...(process.env.MSG91_SENDER_ID ? { sender: process.env.MSG91_SENDER_ID } : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const resText = await res.text().catch(() => "");
      if (!res.ok) {
        status = "failed";
        errorMessage = `MSG91 ${res.status}: ${resText.slice(0, 180)}`;
        console.error("[send-sms]", errorMessage);
        return json({ error: { http_code: 502, message: "SMS gateway delivery failed" } }, 502);
      }
      try {
        const parsed = JSON.parse(resText) as { request_id?: string };
        providerMessageId = parsed.request_id ?? null;
      } catch {
        // ignore
      }
      status = "sent";
    } else if (process.env.ALLOW_DEV_SMS_LOG === "true" && process.env.NODE_ENV !== "production") {
      console.info(`[send-sms:dev] OTP for ${contactHash.slice(0, 10)}...: ${otp}`);
      status = "skipped";
    } else {
      return json(
        { error: { http_code: 503, message: "MSG91 SMS provider is not configured on this environment" } },
        503,
      );
    }

    try {
      await supabaseAdmin().from("notification_logs").insert({
        channel: "sms",
        template_key: "auth_otp",
        recipient_user_id: payload.user?.id ?? null,
        recipient_contact_hash: contactHash,
        provider: msg91Key ? "msg91" : "console",
        provider_message_id: providerMessageId,
        status,
        error_message: errorMessage,
      });
    } catch {
      // Non-blocking audit insert
    }

    return json({});
  } catch (err) {
    return errorResponse(err);
  }
}
