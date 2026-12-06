import "server-only";
import crypto from "node:crypto";
import { broadcastRealtimeMessages } from "./notifications";
import { supabaseAdmin } from "./supabase";

// Direct Meta WhatsApp Business Cloud API (v21.0) Zero-PHI Utility & 2-Way Inbox Adapter.
// - Live mode: WHATSAPP_PHONE_NUMBER_ID + WHATSAPP_ACCESS_TOKEN set AND WHATSAPP_SANDBOX_MODE !== "true".
// - Sandbox/Console mode: persists simulated outbound rows into `public.whatsapp_messages` &
//   `public.notification_logs` and broadcasts `whatsapp:message` to `admin` Realtime so the Admin
//   WhatsApp Console works end-to-end in local dev & QA without Meta credentials.
// - Hard Zero-QXL boundary: partner lab brand names are never emitted in patient-facing messages.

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
  | "nivar_booking_updated"
  | "nivar_camp_registered"
  | "nivar_camp_slot_reminder"
  | "nivar_camp_blood_drawn"
  | "nivar_camp_samples_in_lab"
  | "nivar_camp_report_ready"
  | "nivar_camp_report_pdf"
  | "nivar_camp_noshow_nudge";

export type WhatsAppMessageType =
  | "template"
  | "text"
  | "document"
  | "image"
  | "button"
  | "interactive"
  | "audio"
  | "video"
  | "location"
  | "unknown";

export interface SendWhatsAppTemplateInput {
  templateName: WhatsAppTemplateName;
  phone10: string | null | undefined;
  bodyParams: string[];
  buttonUrlParam?: string;
  recipientUserId?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  campId?: string | null;
  campRegistrationId?: string | null;
  sentByAdminId?: string | null;
  idempotencyKey?: string;
  previewText?: string;
  metadata?: Record<string, unknown>;
}

export interface SendWhatsAppTextInput {
  phone: string | null | undefined;
  body: string;
  recipientUserId?: string | null;
  campId?: string | null;
  campRegistrationId?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  sentByAdminId?: string | null;
  /** Default: true in live Meta Cloud API mode, false in sandbox unless explicitly true. */
  enforce24hWindow?: boolean;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export interface SendWhatsAppDocumentInput {
  phone: string | null | undefined;
  filename: string;
  bookingCode?: string | null;
  /** Patient first name for the template greeting. */
  firstName?: string | null;
  /** What the PDF is, in the patient's words, e.g. "lab report" or "12-lead ECG report". */
  reportLabel?: string;
  /** Names the file `Nivar-Health-<kind>-<booking code>.pdf`. Default "Report". */
  fileKind?: "Report" | "ECG";
  /** @deprecated Template messages carry no caption; kept so older callers still compile. */
  caption?: string;
  pdfBytes: Buffer;
  mimeType?: string;
  mediaFileId?: string | null;
  mediaStoragePath?: string | null;
  recipientUserId?: string | null;
  campId?: string | null;
  campRegistrationId?: string | null;
  bookingId?: string | null;
  sentByAdminId?: string | null;
  /** Overrides WHATSAPP_SEND_REPORT_PDF env gate when an admin explicitly triggers PDF send. */
  forceSend?: boolean;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export interface WhatsAppDispatchResult {
  ok: boolean;
  status: "sent" | "skipped" | "failed";
  skipped?:
    | "opted_out"
    | "invalid_phone"
    | "duplicate"
    | "unconfigured"
    | "window_closed"
    | "feature_disabled"
    | "empty_body"
    /** The link message wasn't needed because the report PDF itself went out. */
    | "covered_by_pdf"
    /** The file can't be sent as a WhatsApp PDF (e.g. a WebP image). */
    | "unsupported_file";
  provider: "meta_cloud" | "console";
  simulated?: boolean;
  windowOpen?: boolean;
  waMessageId?: string | null;
  messageId?: string | null;
  error?: string;
}

export interface WhatsApp24hWindowStatus {
  isOpen: boolean;
  lastInboundAt: string | null;
  expiresAt: string | null;
  remainingMinutes: number;
}

export interface WhatsAppRealtimeMessagePayload {
  id: string | null;
  waMessageId: string | null;
  direction: "inbound" | "outbound";
  phone: string;
  profileId: string | null;
  bookingId: string | null;
  leadId: string | null;
  campId: string | null;
  campRegistrationId: string | null;
  messageType: WhatsAppMessageType;
  templateName: string | null;
  bodyText: string;
  bodyPreview: string;
  status: string;
  provider: "meta_cloud" | "console";
  mediaFileId?: string | null;
  mediaFilename?: string | null;
  mediaMimeType?: string | null;
  sentByAdminId?: string | null;
  readByAdminAt?: string | null;
  createdAt: string;
}

export interface WhatsAppRealtimeStatusPayload {
  id?: string | null;
  waMessageId: string;
  phone?: string | null;
  campRegistrationId?: string | null;
  status: "sent" | "delivered" | "read" | "failed";
  errorMessage?: string | null;
  updatedAt: string;
}

const WHATSAPP_24H_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_WHATSAPP_PDF_BYTES = 15 * 1024 * 1024; // 15 MB
const QXL_LEAK_RE = /\bqxl\b/gi;

export function normalizeWhatsAppPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) return digits;
  return null;
}

export function normalizePhone10(input: string | null | undefined): string | null {
  const wa = normalizeWhatsAppPhone(input);
  return wa ? wa.slice(-10) : null;
}

export function isWhatsAppLiveConfigured(): boolean {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const forceSandbox = process.env.WHATSAPP_SANDBOX_MODE?.trim().toLowerCase() === "true";
  return Boolean(phoneNumberId && accessToken) && !forceSandbox;
}

export function isWhatsAppSandboxMode(): boolean {
  return !isWhatsAppLiveConfigured();
}

/** Report PDFs go to the patient's WhatsApp by default; set `WHATSAPP_SEND_REPORT_PDF=false` to send links only. */
export function isWhatsAppReportPdfEnabled(): boolean {
  return process.env.WHATSAPP_SEND_REPORT_PDF?.trim().toLowerCase() !== "false";
}

/** Belt-and-suspenders guard: strips any accidental internal lab partner mention from patient-facing copy. */
export function sanitizePatientWhatsAppCopy(text: string): string {
  return text.replace(QXL_LEAK_RE, "partner lab").replace(/\s{2,}/g, " ").trim();
}

/** Always rewrites report PDF filenames to a clean Nivar Health filename with zero partner branding. */
export function sanitizeWhatsAppPdfFilename(
  filename: string,
  bookingCode?: string | null,
  kind: "Report" | "ECG" = "Report",
): string {
  if (bookingCode) {
    const safeCode = bookingCode.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
    if (safeCode) return `Nivar-Health-${kind}-${safeCode}.pdf`;
  }
  const base = (filename || `Nivar-Health-${kind}.pdf`)
    .replace(QXL_LEAK_RE, "Nivar")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const withoutExt = base.replace(/\.pdf$/i, "") || "Nivar-Health-Report";
  return `${withoutExt.slice(0, 96)}.pdf`;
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

/** Human-readable preview copy for Meta templates stored in `whatsapp_messages` (zero QXL, zero PHI). */
export function renderWhatsAppTemplatePreview(
  templateName: WhatsAppTemplateName,
  bodyParams: string[],
  buttonUrlParam?: string,
): string {
  const p = (i: number, fallback = "") => (bodyParams[i] ?? fallback).trim();
  const siteOrigin = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.nivarhealth.com").replace(/\/+$/, "");

  let rendered: string;
  switch (templateName) {
    case "nivar_camp_registered":
      rendered = `Hi ${p(0, "there")}, your Salarpuria Sanctity Health Camp slot is confirmed! Booking ID: ${p(1)} · Slot: ${p(2)} IST · Venue: ${p(3, "Society Clubhouse")}. Show your Booking ID or QR at the Nivar canopy.${buttonUrlParam ? ` Camp Pass: ${siteOrigin}/${buttonUrlParam.replace(/^\/+/, "")}` : ""}`;
      break;
    case "nivar_camp_slot_reminder":
      rendered = `Reminder: Your Salarpuria Sanctity Health Camp slot (${p(1)}) starts soon! Show Booking ID ${p(0)} or QR at the Nivar canopy. Arriving early? Walk right in — we'll take you if the desk is free!`;
      break;
    case "nivar_camp_blood_drawn":
      rendered = `Hi ${p(0, "there")}, your blood draw for ${p(1)} at the ${p(2, "Salarpuria Sanctity")} Health Camp is complete! Your digital lab report will be sent right here on WhatsApp and in your Nivar Health account within 12–24 hours.`;
      break;
    case "nivar_camp_samples_in_lab":
      rendered = `Update for ${p(0)}: Your samples have been taken to our NABL-accredited partner lab for processing. We'll notify you as soon as your digital report is ready.`;
      break;
    case "nivar_camp_report_ready":
      rendered = `Hi ${p(0, "there")}, your Nivar Health Camp report (${p(1)}) is ready! View and download it securely in your Nivar account${buttonUrlParam ? `: ${siteOrigin}/${buttonUrlParam.replace(/^\/+/, "")}` : "."}`;
      break;
    case "nivar_camp_report_pdf":
      rendered = `Hi ${p(0, "there")}, your ${p(1, "health camp report")} (${p(2)}) from the Nivar Health Camp is attached as a PDF. Please keep it for your records, and reply here if you have any questions.`;
      break;
    case "nivar_camp_noshow_nudge":
      rendered = `Hi ${p(0, "there")}, we missed you for your ${p(2)} slot (${p(1)}) at ${p(3, "Salarpuria Sanctity")} Health Camp! Our Nivar canopy is still open until ${p(4, "5:00 PM")} — drop by anytime and we'll fit you right in.`;
      break;
    case "nivar_report_ready_secure":
      rendered = `Your Nivar Health report (${p(0)}) is ready. Open securely in your Nivar portal.`;
      break;
    default:
      rendered = bodyParams.length ? `${templateName}: ${bodyParams.join(" · ")}` : `Template: ${templateName}`;
  }
  return sanitizePatientWhatsAppCopy(rendered);
}

/** Broadcast an inbound or outbound WhatsApp message to the Admin Console over Realtime. */
export async function broadcastWhatsAppMessageEvent(message: WhatsAppRealtimeMessagePayload): Promise<void> {
  await broadcastRealtimeMessages([
    {
      topic: "admin",
      event: "whatsapp:message",
      payload: { message },
      private: true,
    },
  ]);
}

/** Broadcast a Meta delivery/read status receipt update to the Admin Console over Realtime. */
export async function broadcastWhatsAppStatusEvent(statusUpdate: WhatsAppRealtimeStatusPayload): Promise<void> {
  await broadcastRealtimeMessages([
    {
      topic: "admin",
      event: "whatsapp:status",
      payload: statusUpdate,
      private: true,
    },
  ]);
}

/**
 * Check whether Meta's 24-hour free-form customer service reply window is currently open for a phone number.
 * Window stays open for 24 hours after the patient's latest inbound WhatsApp message.
 */
export async function checkWhatsApp24hWindow(phone: string | null | undefined): Promise<WhatsApp24hWindowStatus> {
  const phone10 = normalizePhone10(phone);
  if (!phone10) {
    return { isOpen: false, lastInboundAt: null, expiresAt: null, remainingMinutes: 0 };
  }
  try {
    const { data } = await supabaseAdmin()
      .from("whatsapp_messages")
      .select("created_at")
      .eq("phone", phone10)
      .eq("direction", "inbound")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const lastInboundAt = (data as { created_at?: string } | null)?.created_at ?? null;
    if (!lastInboundAt) {
      return { isOpen: false, lastInboundAt: null, expiresAt: null, remainingMinutes: 0 };
    }
    const expiresMs = Date.parse(lastInboundAt) + WHATSAPP_24H_WINDOW_MS;
    const diffMs = expiresMs - Date.now();
    if (!Number.isFinite(diffMs) || diffMs <= 0) {
      return {
        isOpen: false,
        lastInboundAt,
        expiresAt: new Date(expiresMs).toISOString(),
        remainingMinutes: 0,
      };
    }
    return {
      isOpen: true,
      lastInboundAt,
      expiresAt: new Date(expiresMs).toISOString(),
      remainingMinutes: Math.ceil(diffMs / 60_000),
    };
  } catch {
    return { isOpen: false, lastInboundAt: null, expiresAt: null, remainingMinutes: 0 };
  }
}

async function isWhatsAppOptedOut(opts: {
  recipientUserId?: string | null;
  campRegistrationId?: string | null;
}): Promise<boolean> {
  const sb = supabaseAdmin();
  if (opts.recipientUserId) {
    try {
      const { data: prof } = await sb
        .from("profiles")
        .select("whatsapp_opt_in")
        .eq("id", opts.recipientUserId)
        .maybeSingle();
      if (prof && (prof as { whatsapp_opt_in?: boolean | null }).whatsapp_opt_in === false) return true;
    } catch {
      // Best-effort when column absent in minimal test DB
    }
  }
  if (opts.campRegistrationId) {
    try {
      const { data: reg } = await sb
        .from("camp_registrations")
        .select("whatsapp_opt_in")
        .eq("id", opts.campRegistrationId)
        .maybeSingle();
      if (reg && (reg as { whatsapp_opt_in?: boolean | null }).whatsapp_opt_in === false) return true;
    } catch {
      // Best-effort
    }
  }
  return false;
}

async function checkIdempotentDuplicate(idempotencyKey?: string): Promise<string | null | undefined> {
  if (!idempotencyKey) return undefined;
  try {
    const { data: existing } = await supabaseAdmin()
      .from("notification_logs")
      .select("id, provider_message_id")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (existing) {
      return (existing as { provider_message_id?: string | null }).provider_message_id ?? null;
    }
  } catch {
    // Best-effort dedupe check
  }
  return undefined;
}

async function recordNotificationLog(row: {
  templateKey: string;
  recipientUserId?: string | null;
  contactHash: string;
  bookingId?: string | null;
  leadId?: string | null;
  campId?: string | null;
  campRegistrationId?: string | null;
  provider: "meta_cloud" | "console";
  providerMessageId: string | null;
  status: "sent" | "skipped" | "failed";
  errorMessage: string | null;
  idempotencyKey?: string;
}): Promise<void> {
  const sb = supabaseAdmin();
  try {
    const { error } = await sb.from("notification_logs").insert({
      channel: "whatsapp",
      template_key: row.templateKey,
      recipient_user_id: row.recipientUserId ?? null,
      recipient_contact_hash: row.contactHash,
      booking_id: row.bookingId ?? null,
      lead_id: row.leadId ?? null,
      camp_id: row.campId ?? null,
      camp_registration_id: row.campRegistrationId ?? null,
      provider: row.provider,
      provider_message_id: row.providerMessageId,
      status: row.status,
      error_message: row.errorMessage,
      idempotency_key: row.idempotencyKey ?? null,
    });
    if (error && (row.campId || row.campRegistrationId)) {
      await sb.from("notification_logs").insert({
        channel: "whatsapp",
        template_key: row.templateKey,
        recipient_user_id: row.recipientUserId ?? null,
        recipient_contact_hash: row.contactHash,
        booking_id: row.bookingId ?? null,
        lead_id: row.leadId ?? null,
        provider: row.provider,
        provider_message_id: row.providerMessageId,
        status: row.status,
        error_message: row.errorMessage,
        idempotency_key: row.idempotencyKey ?? null,
      });
    }
  } catch {
    // Non-blocking audit insert
  }
}

async function persistOutboundWhatsAppMessage(input: {
  waMessageId: string | null;
  phone10: string;
  profileId?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  campId?: string | null;
  campRegistrationId?: string | null;
  messageType: WhatsAppMessageType;
  templateName?: string | null;
  bodyText: string;
  provider: "meta_cloud" | "console";
  status: "sent" | "failed";
  mediaFileId?: string | null;
  mediaStoragePath?: string | null;
  mediaFilename?: string | null;
  mediaMimeType?: string | null;
  sentByAdminId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<{ id: string | null; createdAt: string }> {
  const sb = supabaseAdmin();
  const safeBody = sanitizePatientWhatsAppCopy(input.bodyText);
  const bodyPreview = safeBody.slice(0, 300);
  const nowIso = new Date().toISOString();

  const fullRow = {
    direction: "outbound" as const,
    wa_message_id: input.waMessageId,
    phone: input.phone10,
    profile_id: input.profileId ?? null,
    booking_id: input.bookingId ?? null,
    lead_id: input.leadId ?? null,
    camp_id: input.campId ?? null,
    camp_registration_id: input.campRegistrationId ?? null,
    message_type: input.messageType,
    template_name: input.templateName ?? null,
    body_text: safeBody.slice(0, 4096),
    body_preview: bodyPreview,
    provider: input.provider,
    status: input.status,
    media_file_id: input.mediaFileId ?? null,
    media_storage_path: input.mediaStoragePath ?? null,
    media_filename: input.mediaFilename ?? null,
    media_mime_type: input.mediaMimeType ?? null,
    sent_by_admin_id: input.sentByAdminId ?? null,
    read_by_admin_at: nowIso,
    metadata: input.metadata ?? {},
  };

  let insertedId: string | null = null;
  let createdAt = nowIso;

  try {
    let { data, error } = await sb.from("whatsapp_messages").insert(fullRow).select("id, created_at").single();
    if (error) {
      // Fallback for minimal pre-migration DB schema
      ({ data, error } = await sb
        .from("whatsapp_messages")
        .insert({
          direction: "outbound",
          wa_message_id: input.waMessageId,
          phone: input.phone10,
          profile_id: input.profileId ?? null,
          booking_id: input.bookingId ?? null,
          lead_id: input.leadId ?? null,
          template_name: input.templateName ?? null,
          body_preview: bodyPreview,
          status: input.status,
        })
        .select("id, created_at")
        .single());
    }
    if (!error && data) {
      insertedId = (data as { id?: string }).id ?? null;
      createdAt = (data as { created_at?: string }).created_at ?? nowIso;
    }
  } catch {
    // Non-blocking persistence
  }

  if (input.status === "sent") {
    await broadcastWhatsAppMessageEvent({
      id: insertedId,
      waMessageId: input.waMessageId,
      direction: "outbound",
      phone: input.phone10,
      profileId: input.profileId ?? null,
      bookingId: input.bookingId ?? null,
      leadId: input.leadId ?? null,
      campId: input.campId ?? null,
      campRegistrationId: input.campRegistrationId ?? null,
      messageType: input.messageType,
      templateName: input.templateName ?? null,
      bodyText: safeBody,
      bodyPreview,
      status: input.status,
      provider: input.provider,
      mediaFileId: input.mediaFileId ?? null,
      mediaFilename: input.mediaFilename ?? null,
      mediaMimeType: input.mediaMimeType ?? null,
      sentByAdminId: input.sentByAdminId ?? null,
      readByAdminAt: nowIso,
      createdAt,
    });
  }

  return { id: insertedId, createdAt };
}

/**
 * Dispatch a Meta-approved zero-PHI Utility template via WhatsApp Cloud API v21.0
 * and record idempotent logs into `public.notification_logs` & `public.whatsapp_messages`.
 * In sandbox/unconfigured mode, still persists to `whatsapp_messages` (`provider='console'`,
 * `status='sent'`, `wa_message_id='mock_...'`) and broadcasts to Admin Realtime.
 */
export async function sendWhatsAppTemplate(input: SendWhatsAppTemplateInput): Promise<WhatsAppDispatchResult> {
  const waPhone = normalizeWhatsAppPhone(input.phone10);
  const live = isWhatsAppLiveConfigured();
  const provider: "meta_cloud" | "console" = live ? "meta_cloud" : "console";

  if (!waPhone) {
    return { ok: false, status: "skipped", skipped: "invalid_phone", provider };
  }

  if (await isWhatsAppOptedOut({ recipientUserId: input.recipientUserId, campRegistrationId: input.campRegistrationId })) {
    return { ok: false, status: "skipped", skipped: "opted_out", provider };
  }

  const dupId = await checkIdempotentDuplicate(input.idempotencyKey);
  if (dupId !== undefined) {
    return { ok: false, status: "skipped", skipped: "duplicate", provider, waMessageId: dupId };
  }

  const contactHash = crypto.createHash("sha256").update(waPhone).digest("hex");
  const phone10 = waPhone.slice(-10);
  const safeParams = input.bodyParams.map((text) => sanitizePatientWhatsAppCopy(String(text)).slice(0, 200));
  const bodyText = sanitizePatientWhatsAppCopy(
    input.previewText || renderWhatsAppTemplatePreview(input.templateName, safeParams, input.buttonUrlParam),
  );

  let status: "sent" | "skipped" | "failed" = "sent";
  let waMessageId: string | null = null;
  let errorMessage: string | null = null;
  let simulated = false;

  if (live) {
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!.trim();
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN!.trim();
    try {
      const components: Array<Record<string, unknown>> = [
        {
          type: "body",
          parameters: safeParams.map((text) => ({ type: "text", text })),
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
  } else {
    simulated = true;
    waMessageId = `mock_${crypto.randomUUID()}`;
    status = "sent";
    if (process.env.NODE_ENV !== "production") {
      console.info(`[whatsapp:sandbox] ${input.templateName} -> ${contactHash.slice(0, 10)}... | ${bodyText.slice(0, 120)}`);
    }
  }

  await recordNotificationLog({
    templateKey: input.templateName,
    recipientUserId: input.recipientUserId,
    contactHash,
    bookingId: input.bookingId,
    leadId: input.leadId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    provider,
    providerMessageId: waMessageId,
    status,
    errorMessage,
    idempotencyKey: input.idempotencyKey,
  });

  let messageId: string | null = null;
  if (status === "sent") {
    const persisted = await persistOutboundWhatsAppMessage({
      waMessageId,
      phone10,
      profileId: input.recipientUserId,
      bookingId: input.bookingId,
      leadId: input.leadId,
      campId: input.campId,
      campRegistrationId: input.campRegistrationId,
      messageType: "template",
      templateName: input.templateName,
      bodyText,
      provider,
      status: "sent",
      sentByAdminId: input.sentByAdminId,
      metadata: {
        ...(input.metadata ?? {}),
        ...(simulated ? { simulated: true } : {}),
        ...(input.buttonUrlParam ? { buttonUrlParam: input.buttonUrlParam } : {}),
      },
    });
    messageId = persisted.id;
  }

  return {
    ok: status === "sent",
    status,
    provider,
    ...(simulated ? { simulated: true } : {}),
    waMessageId,
    messageId,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}

/**
 * Send a free-form text reply via Meta WhatsApp Cloud API v21.0 (Admin WhatsApp Console).
 * Enforces Meta's 24-hour customer service window in live mode (and optionally in sandbox when `enforce24hWindow: true`).
 */
export async function sendWhatsAppText(input: SendWhatsAppTextInput): Promise<WhatsAppDispatchResult> {
  const waPhone = normalizeWhatsAppPhone(input.phone);
  const live = isWhatsAppLiveConfigured();
  const provider: "meta_cloud" | "console" = live ? "meta_cloud" : "console";

  if (!waPhone) {
    return { ok: false, status: "skipped", skipped: "invalid_phone", provider };
  }

  const cleanedBody = sanitizePatientWhatsAppCopy(input.body ?? "").slice(0, 4096);
  if (!cleanedBody) {
    return { ok: false, status: "skipped", skipped: "empty_body", provider, error: "Message text cannot be empty." };
  }

  if (await isWhatsAppOptedOut({ recipientUserId: input.recipientUserId, campRegistrationId: input.campRegistrationId })) {
    return { ok: false, status: "skipped", skipped: "opted_out", provider };
  }

  const dupId = await checkIdempotentDuplicate(input.idempotencyKey);
  if (dupId !== undefined) {
    return { ok: false, status: "skipped", skipped: "duplicate", provider, waMessageId: dupId };
  }

  const phone10 = waPhone.slice(-10);
  const contactHash = crypto.createHash("sha256").update(waPhone).digest("hex");
  const windowStatus = await checkWhatsApp24hWindow(phone10);
  const mustEnforceWindow = input.enforce24hWindow === true || (live && input.enforce24hWindow !== false);
  if (mustEnforceWindow && !windowStatus.isOpen) {
    return {
      ok: false,
      status: "skipped",
      skipped: "window_closed",
      provider,
      windowOpen: false,
      error: "24-hour WhatsApp reply window has closed. Send an approved template message instead.",
    };
  }

  let status: "sent" | "failed" = "sent";
  let waMessageId: string | null = null;
  let errorMessage: string | null = null;
  let simulated = false;

  if (live) {
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!.trim();
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN!.trim();
    try {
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
          type: "text",
          text: { body: cleanedBody, preview_url: false },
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
      errorMessage = err instanceof Error ? err.message : "WhatsApp text send failed";
      console.error("[whatsapp] sendWhatsAppText failed:", errorMessage);
    }
  } else {
    simulated = true;
    waMessageId = `mock_${crypto.randomUUID()}`;
    status = "sent";
    if (process.env.NODE_ENV !== "production") {
      console.info(`[whatsapp:sandbox:text] -> ${contactHash.slice(0, 10)}... | ${cleanedBody.slice(0, 120)}`);
    }
  }

  await recordNotificationLog({
    templateKey: "admin_freeform_reply",
    recipientUserId: input.recipientUserId,
    contactHash,
    bookingId: input.bookingId,
    leadId: input.leadId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    provider,
    providerMessageId: waMessageId,
    status,
    errorMessage,
    idempotencyKey: input.idempotencyKey,
  });

  let messageId: string | null = null;
  if (status === "sent") {
    const persisted = await persistOutboundWhatsAppMessage({
      waMessageId,
      phone10,
      profileId: input.recipientUserId,
      bookingId: input.bookingId,
      leadId: input.leadId,
      campId: input.campId,
      campRegistrationId: input.campRegistrationId,
      messageType: "text",
      bodyText: cleanedBody,
      provider,
      status: "sent",
      sentByAdminId: input.sentByAdminId,
      metadata: {
        ...(input.metadata ?? {}),
        windowOpen: windowStatus.isOpen,
        ...(simulated ? { simulated: true } : {}),
      },
    });
    messageId = persisted.id;
  }

  return {
    ok: status === "sent",
    status,
    provider,
    windowOpen: windowStatus.isOpen,
    ...(simulated ? { simulated: true } : {}),
    waMessageId,
    messageId,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}

/**
 * Meta template that carries the report PDF itself. Register it in WhatsApp Manager before going live:
 *   name `nivar_camp_report_pdf`, category Utility, language English (en_IN)
 *   header: Document
 *   body: "Hi {{1}}, your {{2}} ({{3}}) from the Nivar Health Camp is attached as a PDF.
 *          Please keep it for your records, and reply here if you have any questions."
 * A template (not a plain document message) is required: Meta only delivers plain documents within
 * 24 hours of the patient's last message, and most camp patients have never messaged us.
 */
export const WHATSAPP_REPORT_PDF_TEMPLATE: WhatsAppTemplateName = "nivar_camp_report_pdf";

/** Meta Cloud API message body for the report template, with an uploaded PDF as its document header. */
export function buildReportPdfTemplateMessage(
  waPhone: string,
  mediaId: string,
  filename: string,
  bodyParams: string[],
): Record<string, unknown> {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: waPhone,
    type: "template",
    template: {
      name: WHATSAPP_REPORT_PDF_TEMPLATE,
      language: { code: "en_IN" },
      components: [
        { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename } }] },
        { type: "body", parameters: bodyParams.map((text) => ({ type: "text", text })) },
      ],
    },
  };
}

/**
 * Send a report PDF to the patient's WhatsApp over Meta Cloud API v21.0: upload the file, then send the
 * `nivar_camp_report_pdf` template with the file as its document header.
 * On by default; `WHATSAPP_SEND_REPORT_PDF=false` turns it off unless `forceSend: true`.
 * Always rewrites the filename to a patient-safe Nivar Health filename with zero partner lab branding.
 */
export async function sendWhatsAppDocument(input: SendWhatsAppDocumentInput): Promise<WhatsAppDispatchResult> {
  const waPhone = normalizeWhatsAppPhone(input.phone);
  const live = isWhatsAppLiveConfigured();
  const provider: "meta_cloud" | "console" = live ? "meta_cloud" : "console";

  if (!input.forceSend && !isWhatsAppReportPdfEnabled()) {
    return { ok: false, status: "skipped", skipped: "feature_disabled", provider };
  }

  if (!waPhone) {
    return { ok: false, status: "skipped", skipped: "invalid_phone", provider };
  }

  if (!input.pdfBytes || input.pdfBytes.length === 0 || input.pdfBytes.length > MAX_WHATSAPP_PDF_BYTES) {
    return { ok: false, status: "failed", provider, error: "PDF file must be non-empty and under 15 MB." };
  }

  if (await isWhatsAppOptedOut({ recipientUserId: input.recipientUserId, campRegistrationId: input.campRegistrationId })) {
    return { ok: false, status: "skipped", skipped: "opted_out", provider };
  }

  const dupId = await checkIdempotentDuplicate(input.idempotencyKey);
  if (dupId !== undefined) {
    return { ok: false, status: "skipped", skipped: "duplicate", provider, waMessageId: dupId };
  }

  const mimeType = (input.mimeType || "application/pdf").toLowerCase().trim();
  if (mimeType !== "application/pdf") {
    return { ok: false, status: "failed", provider, error: "Only PDF files can be sent as a WhatsApp report." };
  }

  const phone10 = waPhone.slice(-10);
  const contactHash = crypto.createHash("sha256").update(waPhone).digest("hex");
  const safeFilename = sanitizeWhatsAppPdfFilename(input.filename, input.bookingCode, input.fileKind);
  const bodyParams = [
    input.firstName?.trim() || "there",
    input.reportLabel?.trim() || "health camp report",
    input.bookingCode?.trim() || safeFilename.replace(/\.pdf$/i, ""),
  ].map((text) => sanitizePatientWhatsAppCopy(text).slice(0, 200));
  const bodyText = renderWhatsAppTemplatePreview(WHATSAPP_REPORT_PDF_TEMPLATE, bodyParams);

  let status: "sent" | "failed" = "sent";
  let waMessageId: string | null = null;
  let errorMessage: string | null = null;
  let simulated = false;

  if (live) {
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!.trim();
    const accessToken = process.env.WHATSAPP_ACCESS_TOKEN!.trim();
    try {
      // Step 1: Upload PDF binary to Meta Media API
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", mimeType);
      form.append("file", new Blob([new Uint8Array(input.pdfBytes)], { type: mimeType }), safeFilename);

      const mediaRes = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      });
      if (!mediaRes.ok) {
        const errText = await mediaRes.text().catch(() => "");
        throw new Error(`Meta Media Upload ${mediaRes.status}: ${errText.slice(0, 200)}`);
      }
      const mediaJson = (await mediaRes.json().catch(() => ({}))) as { id?: string };
      if (!mediaJson.id) throw new Error("Meta Media Upload returned no media id");

      // Step 2: Send the report template with the uploaded file as its document header
      const msgRes = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(buildReportPdfTemplateMessage(waPhone, mediaJson.id, safeFilename, bodyParams)),
      });
      if (!msgRes.ok) {
        const errText = await msgRes.text().catch(() => "");
        throw new Error(`Meta Report PDF Send ${msgRes.status}: ${errText.slice(0, 200)}`);
      }
      const msgJson = (await msgRes.json().catch(() => ({}))) as { messages?: Array<{ id?: string }> };
      waMessageId = msgJson.messages?.[0]?.id ?? null;
      status = "sent";
    } catch (err) {
      status = "failed";
      errorMessage = err instanceof Error ? err.message : "WhatsApp document send failed";
      console.error("[whatsapp] sendWhatsAppDocument failed:", errorMessage);
    }
  } else {
    simulated = true;
    waMessageId = `mock_doc_${crypto.randomUUID()}`;
    status = "sent";
    if (process.env.NODE_ENV !== "production") {
      console.info(`[whatsapp:sandbox:doc] ${safeFilename} (${input.pdfBytes.length}B) -> ${contactHash.slice(0, 10)}...`);
    }
  }

  await recordNotificationLog({
    templateKey: WHATSAPP_REPORT_PDF_TEMPLATE,
    recipientUserId: input.recipientUserId,
    contactHash,
    bookingId: input.bookingId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    provider,
    providerMessageId: waMessageId,
    status,
    errorMessage,
    idempotencyKey: input.idempotencyKey,
  });

  let messageId: string | null = null;
  if (status === "sent") {
    const persisted = await persistOutboundWhatsAppMessage({
      waMessageId,
      phone10,
      profileId: input.recipientUserId,
      bookingId: input.bookingId,
      campId: input.campId,
      campRegistrationId: input.campRegistrationId,
      messageType: "document",
      templateName: WHATSAPP_REPORT_PDF_TEMPLATE,
      bodyText,
      provider,
      status: "sent",
      mediaFileId: input.mediaFileId,
      mediaStoragePath: input.mediaStoragePath,
      mediaFilename: safeFilename,
      mediaMimeType: mimeType,
      sentByAdminId: input.sentByAdminId,
      metadata: {
        ...(input.metadata ?? {}),
        sizeBytes: input.pdfBytes.length,
        ...(simulated ? { simulated: true } : {}),
      },
    });
    messageId = persisted.id;
  }

  return {
    ok: status === "sent",
    status,
    provider,
    ...(simulated ? { simulated: true } : {}),
    waMessageId,
    messageId,
    ...(errorMessage ? { error: errorMessage } : {}),
  };
}

/** Fire-and-forget wrapper so WhatsApp notifications NEVER block API requests. */
export function fireWhatsAppTemplate(input: SendWhatsAppTemplateInput): void {
  void sendWhatsAppTemplate(input).catch(() => {});
}
