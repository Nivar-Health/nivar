import "server-only";
import {
  sendCampBloodDrawnEmail,
  sendCampRegisteredEmail,
  sendCampReportReadyEmail,
  sendCampSlotReminderEmail,
  type CampReminderLead,
  type EmailDispatchResult,
} from "./email";
import {
  broadcastRealtimeMessages,
  createNotificationsForAdmins,
  createNotificationsForUsers,
} from "./notifications";
import {
  isWhatsAppReportPdfEnabled,
  sanitizeWhatsAppPdfFilename,
  sendWhatsAppDocument,
  sendWhatsAppTemplate,
  type WhatsAppDispatchResult,
} from "./whatsapp";

// Camp Notification State Matrix Orchestrator (8 Lifecycle Triggers).
// - Runs Email, WhatsApp Business, In-App Notification, and Realtime broadcasts concurrently
//   via `Promise.allSettled` so a failure in any single channel NEVER blocks canopy operations.
// - Hard Lab Privacy Invariant: internal partner lab names are NEVER emitted in any patient copy.
// - Hard DPDP Email Invariant: camp report emails send ONLY a secure link (NEVER a PDF attachment).

export type CampLifecycleStatus =
  | "confirmed"
  | "checked_in"
  | "vitals_done"
  | "doctor_consulted"
  | "blood_drawn"
  | "samples_in_lab"
  | "report_ready"
  | "completed"
  | "no_show"
  | "cancelled";

export interface CampNotificationRecipient {
  campId: string;
  registrationId: string;
  bookingCode: string;
  customerCode?: string | null;
  patientName: string;
  phone: string | null | undefined;
  email?: string | null;
  accountUserId?: string | null;
  societyName?: string;
  campTitle?: string;
  venue?: string;
  campSlug?: string;
  /** Human date of the camp day, e.g. "Tomorrow, Sat 6 Dec". */
  campDateLabel?: string;
  whatsappOptIn?: boolean;
  emailOptIn?: boolean;
}

/**
 * Formats a camp's `camp_date` (YYYY-MM-DD) for patient copy in IST, e.g. "Tomorrow, Sat 6 Dec".
 * `relativeTo` defaults to now so the day-before send reads as "Tomorrow".
 */
export function formatCampDateLabel(campDate: string | null | undefined, relativeTo: Date = new Date()): string {
  if (!campDate) return "";
  const parts = campDate.trim().slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return "";
  const [y, m, d] = parts;
  // Midday UTC keeps the IST (+5:30) calendar day stable regardless of server timezone.
  const campUtc = Date.UTC(y, m - 1, d, 12);
  const todayIst = new Date(relativeTo.getTime() + 5.5 * 60 * 60 * 1000);
  const todayUtc = Date.UTC(todayIst.getUTCFullYear(), todayIst.getUTCMonth(), todayIst.getUTCDate(), 12);
  const dayDelta = Math.round((campUtc - todayUtc) / 86_400_000);
  // en-IN renders "Sun, 6 Dec"; drop the comma so the relative prefix reads "Tomorrow, Sun 6 Dec".
  const pretty = new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
    .format(new Date(campUtc))
    .replace(/,\s*/g, " ")
    .trim();
  if (dayDelta === 0) return `Today, ${pretty}`;
  if (dayDelta === 1) return `Tomorrow, ${pretty}`;
  return pretty;
}

export interface CampNotificationOutcome {
  email?: EmailDispatchResult | { status: "error"; error: string };
  whatsapp?: WhatsAppDispatchResult | { status: "error"; error: string };
  whatsappDocument?: WhatsAppDispatchResult | { status: "error"; error: string };
  inAppSent: boolean;
  realtimeSent: boolean;
}

export interface CampUpdatedRealtimePayload {
  campId: string;
  registrationId: string;
  bookingCode?: string;
  status?: CampLifecycleStatus;
  accountUserId?: string | null;
  reason?: string;
  updatedAt?: string;
}

const siteOrigin = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://www.nivarhealth.com").replace(/\/+$/, "");

function firstNameOf(fullName: string): string {
  const trimmed = (fullName || "").trim();
  return trimmed ? trimmed.split(/\s+/)[0] : "there";
}

function buildPassUrl(ctx: CampNotificationRecipient): string {
  return `${siteOrigin()}/app/camp/${ctx.registrationId}`;
}

function buildReportUrl(ctx: CampNotificationRecipient, explicitReportUrl?: string | null): string {
  if (explicitReportUrl?.trim()) return explicitReportUrl.trim();
  return `${siteOrigin()}/app/camp/${ctx.registrationId}/report`;
}

function extractRelativePath(urlOrPath: string): string {
  try {
    if (/^https?:\/\//i.test(urlOrPath)) {
      const u = new URL(urlOrPath);
      return `${u.pathname}${u.search}`.replace(/^\/+/, "");
    }
  } catch {
    // Fall through
  }
  return urlOrPath.replace(/^\/+/, "");
}

/** Broadcast `camp:updated` over Supabase Realtime to `admin` and (if linked) `user:<uid>`. */
export async function emitCampUpdated(payload: CampUpdatedRealtimePayload): Promise<boolean> {
  const eventPayload = {
    campId: payload.campId,
    registrationId: payload.registrationId,
    ...(payload.bookingCode ? { bookingCode: payload.bookingCode } : {}),
    ...(payload.status ? { status: payload.status } : {}),
    ...(payload.reason ? { reason: payload.reason } : {}),
    updatedAt: payload.updatedAt ?? new Date().toISOString(),
  };

  const messages: Array<{ topic: string; event: string; payload: unknown; private: boolean }> = [
    { topic: "admin", event: "camp:updated", payload: eventPayload, private: true },
  ];
  if (payload.accountUserId) {
    messages.push({
      topic: `user:${payload.accountUserId}`,
      event: "camp:updated",
      payload: eventPayload,
      private: true,
    });
  }

  await broadcastRealtimeMessages(messages);
  return true;
}

async function sendPatientInAppAndToast(input: {
  accountUserId?: string | null;
  registrationId: string;
  title: string;
  body: string;
  priority: "stat" | "action" | "info";
  category: string;
  href: string;
  metadata?: Record<string, unknown>;
}): Promise<boolean> {
  if (!input.accountUserId) return false;
  await Promise.all([
    createNotificationsForUsers([input.accountUserId], {
      title: input.title,
      body: input.body,
      priority: input.priority,
      category: input.category,
      href: input.href,
      campRegistrationId: input.registrationId,
      metadata: input.metadata,
    }),
    broadcastRealtimeMessages([
      {
        topic: `user:${input.accountUserId}`,
        event: "notify",
        payload: {
          title: input.title,
          body: input.body,
          priority: input.priority,
          category: input.category,
          href: input.href,
        },
        private: true,
      },
    ]),
  ]);
  return true;
}

function settledOrError<T>(
  res: PromiseSettledResult<T> | undefined,
): T | { status: "error"; error: string } | undefined {
  if (!res) return undefined;
  if (res.status === "fulfilled") return res.value;
  return {
    status: "error",
    error: res.reason instanceof Error ? res.reason.message : String(res.reason),
  };
}

// ---------------------------------------------------------------------------
// 1. Pre-Reg / Walk-In Confirmed
// ---------------------------------------------------------------------------

export interface NotifyCampRegisteredInput extends CampNotificationRecipient {
  slotLabel: string;
  wantsDoctorConsult?: boolean;
  requiresFasting?: boolean;
  passUrl?: string;
}

export async function notifyCampRegistered(input: NotifyCampRegisteredInput): Promise<CampNotificationOutcome> {
  const firstName = firstNameOf(input.patientName);
  const societyName = input.societyName || "Salarpuria Sanctity";
  const venue = input.venue || `${societyName} Clubhouse`;
  const passUrl = input.passUrl || buildPassUrl(input);
  const passRel = extractRelativePath(passUrl);

  const [emailRes, waRes, inAppRes, rtRes] = await Promise.allSettled([
    sendCampRegisteredEmail({
      toEmail: input.email,
      recipientUserId: input.accountUserId,
      campId: input.campId,
      campRegistrationId: input.registrationId,
      firstName,
      bookingCode: input.bookingCode,
      customerCode: input.customerCode,
      campTitle: input.campTitle,
      societyName,
      venue,
      slotLabel: input.slotLabel,
      campDateLabel: input.campDateLabel,
      wantsDoctorConsult: input.wantsDoctorConsult,
      requiresFasting: input.requiresFasting,
      passUrl,
    }),
    input.whatsappOptIn === false
      ? Promise.resolve<WhatsAppDispatchResult>({ ok: false, status: "skipped", skipped: "opted_out", provider: "console" })
      : sendWhatsAppTemplate({
          templateName: "nivar_camp_registered",
          phone10: input.phone,
          bodyParams: [firstName, input.bookingCode, input.slotLabel, venue],
          buttonUrlParam: passRel,
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          idempotencyKey: `wa:camp_reg:${input.registrationId}`,
        }),
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: `Camp slot confirmed · ${input.bookingCode}`,
      body: `${societyName} Health Camp · ${input.slotLabel} IST. Show your Booking ID or QR at the Nivar canopy.`,
      priority: "info",
      category: "camp",
      href: `/app/camp/${input.registrationId}`,
      metadata: { campId: input.campId, bookingCode: input.bookingCode, status: "confirmed" },
    }),
    emitCampUpdated({
      campId: input.campId,
      registrationId: input.registrationId,
      bookingCode: input.bookingCode,
      status: "confirmed",
      accountUserId: input.accountUserId,
      reason: "registered",
    }),
  ]);

  return {
    email: settledOrError(emailRes),
    whatsapp: settledOrError(waRes),
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: rtRes.status === "fulfilled" && rtRes.value,
  };
}

// ---------------------------------------------------------------------------
// 2. T-60 Min Slot Reminder
// ---------------------------------------------------------------------------

export interface NotifyCampSlotReminderInput extends CampNotificationRecipient {
  slotLabel: string;
  requiresFasting?: boolean;
  sendEmail?: boolean;
  /** `day_before` sends the evening-before email; `soon` (default) is the T-60 min nudge. */
  lead?: CampReminderLead;
  passUrl?: string;
  sentByAdminId?: string | null;
}

export async function notifyCampSlotReminder(input: NotifyCampSlotReminderInput): Promise<CampNotificationOutcome> {
  const firstName = firstNameOf(input.patientName);
  const societyName = input.societyName || "Salarpuria Sanctity";
  const venue = input.venue || `${societyName} Clubhouse`;
  const passUrl = input.passUrl || buildPassUrl(input);
  const passRel = extractRelativePath(passUrl);
  const isDayBefore = input.lead === "day_before";
  // The approved Meta template `nivar_camp_slot_reminder` is worded "starts soon", so it must not
  // go out the evening before. Day-before reach is Email + In-App until a day-before template is approved.
  const sendWhatsApp = !isDayBefore && input.whatsappOptIn !== false;

  const [emailRes, waRes, inAppRes] = await Promise.allSettled([
    input.sendEmail === false
      ? Promise.resolve<EmailDispatchResult>({ status: "skipped", provider: "console" })
      : sendCampSlotReminderEmail({
          toEmail: input.email,
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          firstName,
          bookingCode: input.bookingCode,
          campTitle: input.campTitle,
          societyName,
          venue,
          slotLabel: input.slotLabel,
          campDateLabel: input.campDateLabel,
          requiresFasting: input.requiresFasting,
          lead: input.lead,
          passUrl,
        }),
    !sendWhatsApp
      ? Promise.resolve<WhatsAppDispatchResult>({
          ok: false,
          status: "skipped",
          skipped: isDayBefore ? "feature_disabled" : "opted_out",
          provider: "console",
        })
      : sendWhatsAppTemplate({
          templateName: "nivar_camp_slot_reminder",
          phone10: input.phone,
          bodyParams: [input.bookingCode, input.slotLabel, venue],
          buttonUrlParam: passRel,
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          sentByAdminId: input.sentByAdminId,
          idempotencyKey: `wa:camp_rem:${input.registrationId}`,
        }),
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: isDayBefore
        ? `Camp slot tomorrow · ${input.bookingCode}`
        : `Camp slot starts soon · ${input.bookingCode}`,
      body: isDayBefore
        ? `Your ${input.slotLabel} IST slot at ${venue} is tomorrow.${input.requiresFasting ? " Stay fasting from 9 PM tonight (plain water is fine)." : " No fasting needed, do have breakfast."}`
        : `Your ${input.slotLabel} IST slot at ${venue} is coming up. Arriving early? Walk right in!`,
      priority: "action",
      category: "camp",
      href: `/app/camp/${input.registrationId}`,
      metadata: {
        campId: input.campId,
        bookingCode: input.bookingCode,
        trigger: "slot_reminder",
        lead: input.lead ?? "soon",
      },
    }),
  ]);

  return {
    email: settledOrError(emailRes),
    whatsapp: settledOrError(waRes),
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: false,
  };
}

// ---------------------------------------------------------------------------
// 3. Checked In at Canopy (In-App + Realtime only — resident is physically present)
// ---------------------------------------------------------------------------

export async function notifyCampCheckedIn(input: CampNotificationRecipient): Promise<CampNotificationOutcome> {
  const [inAppRes, rtRes] = await Promise.allSettled([
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: `Checked in at Nivar canopy · ${input.bookingCode}`,
      body: "Welcome! Please proceed to the Free Vitals station next.",
      priority: "info",
      category: "camp",
      href: `/app/camp/${input.registrationId}`,
      metadata: { campId: input.campId, bookingCode: input.bookingCode, status: "checked_in" },
    }),
    emitCampUpdated({
      campId: input.campId,
      registrationId: input.registrationId,
      bookingCode: input.bookingCode,
      status: "checked_in",
      accountUserId: input.accountUserId,
      reason: "checked_in",
    }),
  ]);

  return {
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: rtRes.status === "fulfilled" && rtRes.value,
  };
}

// ---------------------------------------------------------------------------
// 4. Pre-Test Doctor Consult Completed (In-App + Realtime only)
// ---------------------------------------------------------------------------

export interface NotifyCampConsultCompletedInput extends CampNotificationRecipient {
  addedTestsCount?: number;
}

export async function notifyCampConsultCompleted(
  input: NotifyCampConsultCompletedInput,
): Promise<CampNotificationOutcome> {
  const addedNote =
    input.addedTestsCount && input.addedTestsCount > 0
      ? ` ${input.addedTestsCount} recommended test${input.addedTestsCount === 1 ? "" : "s"} added to your pass.`
      : "";

  const [inAppRes, rtRes] = await Promise.allSettled([
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: `Doctor consultation complete · ${input.bookingCode}`,
      body: `Please proceed to the blood draw station.${addedNote}`,
      priority: "info",
      category: "consult",
      href: `/app/camp/${input.registrationId}`,
      metadata: { campId: input.campId, bookingCode: input.bookingCode, status: "doctor_consulted" },
    }),
    emitCampUpdated({
      campId: input.campId,
      registrationId: input.registrationId,
      bookingCode: input.bookingCode,
      status: "doctor_consulted",
      accountUserId: input.accountUserId,
      reason: "consult_completed",
    }),
  ]);

  return {
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: rtRes.status === "fulfilled" && rtRes.value,
  };
}

// ---------------------------------------------------------------------------
// 5. Blood Draw Successful (Email + WhatsApp + In-App + Realtime)
// ---------------------------------------------------------------------------

export interface NotifyCampBloodDrawnInput extends CampNotificationRecipient {
  passUrl?: string;
  sentByAdminId?: string | null;
}

export async function notifyCampBloodDrawn(input: NotifyCampBloodDrawnInput): Promise<CampNotificationOutcome> {
  const firstName = firstNameOf(input.patientName);
  const societyName = input.societyName || "Salarpuria Sanctity";
  const passUrl = input.passUrl || buildPassUrl(input);
  const passRel = extractRelativePath(passUrl);

  const [emailRes, waRes, inAppRes, rtRes] = await Promise.allSettled([
    sendCampBloodDrawnEmail({
      toEmail: input.email,
      recipientUserId: input.accountUserId,
      campId: input.campId,
      campRegistrationId: input.registrationId,
      firstName,
      bookingCode: input.bookingCode,
      societyName,
      passUrl,
    }),
    input.whatsappOptIn === false
      ? Promise.resolve<WhatsAppDispatchResult>({ ok: false, status: "skipped", skipped: "opted_out", provider: "console" })
      : sendWhatsAppTemplate({
          templateName: "nivar_camp_blood_drawn",
          phone10: input.phone,
          bodyParams: [firstName, input.bookingCode, societyName],
          buttonUrlParam: passRel,
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          sentByAdminId: input.sentByAdminId,
          idempotencyKey: `wa:camp_draw:${input.registrationId}`,
        }),
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: `Blood draw successful · ${input.bookingCode}`,
      body: "Your digital lab report will be sent on WhatsApp and appear right here within 12–24 hours.",
      priority: "action",
      category: "camp",
      href: `/app/camp/${input.registrationId}`,
      metadata: { campId: input.campId, bookingCode: input.bookingCode, status: "blood_drawn" },
    }),
    emitCampUpdated({
      campId: input.campId,
      registrationId: input.registrationId,
      bookingCode: input.bookingCode,
      status: "blood_drawn",
      accountUserId: input.accountUserId,
      reason: "blood_drawn",
    }),
  ]);

  return {
    email: settledOrError(emailRes),
    whatsapp: settledOrError(waRes),
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: rtRes.status === "fulfilled" && rtRes.value,
  };
}

// ---------------------------------------------------------------------------
// 6. 2-Hr Courier Dispatched -> Samples Taken to Lab (patient-safe partner lab copy only)
// ---------------------------------------------------------------------------

export interface NotifyCampSamplesInLabInput extends CampNotificationRecipient {
  sendWhatsApp?: boolean;
  sentByAdminId?: string | null;
}

export async function notifyCampSamplesInLab(input: NotifyCampSamplesInLabInput): Promise<CampNotificationOutcome> {
  const sendWa = input.sendWhatsApp !== false && input.whatsappOptIn !== false;

  const [waRes, inAppRes, rtRes] = await Promise.allSettled([
    sendWa
      ? sendWhatsAppTemplate({
          templateName: "nivar_camp_samples_in_lab",
          phone10: input.phone,
          bodyParams: [input.bookingCode],
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          sentByAdminId: input.sentByAdminId,
          idempotencyKey: `wa:camp_lab:${input.registrationId}`,
          previewText: `Update for ${input.bookingCode}: Your samples have been taken to our NABL-accredited partner lab for processing. We'll notify you as soon as your digital report is ready.`,
        })
      : Promise.resolve<WhatsAppDispatchResult>({ ok: false, status: "skipped", skipped: "opted_out", provider: "console" }),
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: `Samples taken to lab · ${input.bookingCode}`,
      body: "Your samples have been taken to our NABL-accredited partner lab for processing.",
      priority: "info",
      category: "camp",
      href: `/app/camp/${input.registrationId}`,
      metadata: { campId: input.campId, bookingCode: input.bookingCode, status: "samples_in_lab" },
    }),
    emitCampUpdated({
      campId: input.campId,
      registrationId: input.registrationId,
      bookingCode: input.bookingCode,
      status: "samples_in_lab",
      accountUserId: input.accountUserId,
      reason: "samples_in_lab",
    }),
  ]);

  return {
    whatsapp: settledOrError(waRes),
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: rtRes.status === "fulfilled" && rtRes.value,
  };
}

// ---------------------------------------------------------------------------
// 7. Report Uploaded & Published
//    STRICT RULE: Email = secure link ONLY (NO PDF attachment, NO PHI, NO internal lab name).
//    WhatsApp = report ready template + secure link (+ optional sanitized PDF media when enabled).
//    In-App = clickable notification -> /app/camp/:id/report + Realtime update.
// ---------------------------------------------------------------------------

export interface NotifyCampReportReadyInput extends CampNotificationRecipient {
  /** Secure portal URL or expiring token URL (`/app/camp/:id/report` or `/camp/report/:token`). */
  reportUrl?: string | null;
  version?: number;
  /** Optional raw PDF bytes ONLY for WhatsApp Document delivery (NEVER attached to Email!). */
  pdfBytes?: Buffer | null;
  mediaFileId?: string | null;
  mediaStoragePath?: string | null;
  sendWhatsAppPdf?: boolean;
  sentByAdminId?: string | null;
}

export async function notifyCampReportReady(input: NotifyCampReportReadyInput): Promise<CampNotificationOutcome> {
  const firstName = firstNameOf(input.patientName);
  const societyName = input.societyName || "Salarpuria Sanctity";
  const version = input.version ?? 1;
  const reportUrl = buildReportUrl(input, input.reportUrl);
  const reportRel = extractRelativePath(reportUrl);
  const shouldSendPdfOnWhatsApp =
    Boolean(input.pdfBytes && input.pdfBytes.length > 0) &&
    input.whatsappOptIn !== false &&
    (input.sendWhatsAppPdf === true || isWhatsAppReportPdfEnabled());

  const [emailRes, waRes, waDocRes, inAppRes, rtRes] = await Promise.allSettled([
    // STRICT: Link-only DPDP email — NO PDF attachment ever
    sendCampReportReadyEmail({
      toEmail: input.email,
      recipientUserId: input.accountUserId,
      campId: input.campId,
      campRegistrationId: input.registrationId,
      firstName,
      bookingCode: input.bookingCode,
      societyName,
      reportUrl,
      version,
    }),
    input.whatsappOptIn === false
      ? Promise.resolve<WhatsAppDispatchResult>({ ok: false, status: "skipped", skipped: "opted_out", provider: "console" })
      : sendWhatsAppTemplate({
          templateName: "nivar_camp_report_ready",
          phone10: input.phone,
          bodyParams: [firstName, input.bookingCode, societyName],
          buttonUrlParam: reportRel,
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          sentByAdminId: input.sentByAdminId,
          idempotencyKey: `wa:camp_rep:${input.registrationId}:v${version}`,
        }),
    shouldSendPdfOnWhatsApp && input.pdfBytes
      ? sendWhatsAppDocument({
          phone: input.phone,
          filename: sanitizeWhatsAppPdfFilename(`Nivar-Health-Report-${input.bookingCode}.pdf`, input.bookingCode),
          bookingCode: input.bookingCode,
          caption: `Your ${societyName} Health Camp lab report (${input.bookingCode}).`,
          pdfBytes: input.pdfBytes,
          mediaFileId: input.mediaFileId,
          mediaStoragePath: input.mediaStoragePath,
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          sentByAdminId: input.sentByAdminId,
          forceSend: input.sendWhatsAppPdf === true,
          idempotencyKey: `wa:camp_rep_pdf:${input.registrationId}:v${version}`,
        })
      : Promise.resolve<WhatsAppDispatchResult>({
          ok: false,
          status: "skipped",
          skipped: "feature_disabled",
          provider: "console",
        }),
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: `Your camp lab report is ready · ${input.bookingCode}`,
      body: `View and download your ${societyName} Health Camp report securely in your Nivar account.`,
      priority: "action",
      category: "report",
      href: `/app/camp/${input.registrationId}/report`,
      metadata: { campId: input.campId, bookingCode: input.bookingCode, status: "report_ready", version },
    }),
    emitCampUpdated({
      campId: input.campId,
      registrationId: input.registrationId,
      bookingCode: input.bookingCode,
      status: "report_ready",
      accountUserId: input.accountUserId,
      reason: "report_ready",
    }),
  ]);

  return {
    email: settledOrError(emailRes),
    whatsapp: settledOrError(waRes),
    whatsappDocument: settledOrError(waDocRes),
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: rtRes.status === "fulfilled" && rtRes.value,
  };
}

// ---------------------------------------------------------------------------
// 8. No-Show Gentle Nudge (WhatsApp + In-App)
// ---------------------------------------------------------------------------

export interface NotifyCampNoShowNudgeInput extends CampNotificationRecipient {
  slotLabel: string;
  campEndTimeLabel?: string;
  sentByAdminId?: string | null;
}

export async function notifyCampNoShowNudge(input: NotifyCampNoShowNudgeInput): Promise<CampNotificationOutcome> {
  const firstName = firstNameOf(input.patientName);
  const societyName = input.societyName || "Salarpuria Sanctity";
  const campEndTime = input.campEndTimeLabel || "5:00 PM";

  const [waRes, inAppRes] = await Promise.allSettled([
    input.whatsappOptIn === false
      ? Promise.resolve<WhatsAppDispatchResult>({ ok: false, status: "skipped", skipped: "opted_out", provider: "console" })
      : sendWhatsAppTemplate({
          templateName: "nivar_camp_noshow_nudge",
          phone10: input.phone,
          bodyParams: [firstName, input.bookingCode, input.slotLabel, societyName, campEndTime],
          recipientUserId: input.accountUserId,
          campId: input.campId,
          campRegistrationId: input.registrationId,
          sentByAdminId: input.sentByAdminId,
          idempotencyKey: `wa:camp_noshow:${input.registrationId}`,
        }),
    sendPatientInAppAndToast({
      accountUserId: input.accountUserId,
      registrationId: input.registrationId,
      title: `Canopy is still open · ${input.bookingCode}`,
      body: `We missed you for ${input.slotLabel} IST at ${societyName}. Drop by anytime before ${campEndTime} and we'll fit you right in!`,
      priority: "info",
      category: "camp",
      href: `/app/camp/${input.registrationId}`,
      metadata: { campId: input.campId, bookingCode: input.bookingCode, trigger: "noshow_nudge" },
    }),
  ]);

  return {
    whatsapp: settledOrError(waRes),
    inAppSent: inAppRes.status === "fulfilled" && inAppRes.value,
    realtimeSent: false,
  };
}

// ---------------------------------------------------------------------------
// Bonus Operational Safety Helper: STAT Critical Canopy Vitals Alert (Zero-PHI to Admins)
// ---------------------------------------------------------------------------

export async function notifyCampCriticalVitals(input: {
  campId: string;
  registrationId: string;
  bookingCode: string;
  alertCode: string;
  news2Score: number;
}): Promise<void> {
  const title = `STAT CANOPY ALERT · ${input.bookingCode}`;
  const body = `Alert ${input.alertCode} (NEWS2 ${input.news2Score}). Immediate canopy doctor review required.`;
  await Promise.allSettled([
    createNotificationsForAdmins({
      title,
      body,
      priority: "stat",
      category: "clinical_alert",
      href: `/admin/camp?registrationId=${input.registrationId}`,
      campRegistrationId: input.registrationId,
      metadata: {
        campId: input.campId,
        bookingCode: input.bookingCode,
        alertCode: input.alertCode,
        news2Score: input.news2Score,
      },
    }),
    broadcastRealtimeMessages([
      {
        topic: "admin",
        event: "notify",
        payload: {
          title,
          body,
          priority: "stat",
          category: "clinical_alert",
          href: `/admin/camp?registrationId=${input.registrationId}`,
        },
        private: true,
      },
    ]),
  ]);
}
