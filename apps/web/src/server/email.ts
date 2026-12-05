import "server-only";
import crypto from "node:crypto";
import { supabaseAdmin } from "./supabase";

// Provider-agnostic Zero-PHI Healthcare Email Lifecycle Adapter (#11).
// Supports:
//   - Resend REST API (EMAIL_PROVIDER=resend + RESEND_API_KEY)
//   - AWS SES v2 ap-south-1 Mumbai via SigV4 (EMAIL_PROVIDER=ses + AWS_SES_* keys)
//   - Console dev logger fallback when credentials are unset (zero external crash)
//
// DPDP Act 2023 Compliance ("Secure Doorbell Pattern"):
//   ZERO PHI (no vitals, diagnoses, ECG, SOAP notes, prescriptions, or attached PDFs)
//   is ever included in any email subject, body, or log row.

export type EmailProviderName = "resend" | "ses" | "console";

export type LifecycleEmailTemplateKey =
  | "welcome_signup"
  | "booking_confirmed"
  | "care_team_assigned"
  | "payment_receipt"
  | "report_ready"
  | "booking_rescheduled"
  | "booking_cancelled"
  | "post_visit_feedback"
  | "inactive_wellness_checkin"
  | "waitlist_zone_launched"
  | "camp_registered"
  | "camp_slot_reminder"
  | "camp_blood_drawn"
  | "camp_report_ready"
  | "camp_payment_receipt";

export interface EmailRenderResult {
  from: string;
  subject: string;
  html: string;
  text: string;
}

export interface SendLifecycleEmailInput {
  templateKey: LifecycleEmailTemplateKey;
  toEmail: string | null | undefined;
  recipientUserId?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  campId?: string | null;
  campRegistrationId?: string | null;
  idempotencyKey?: string;
  vars: Record<string, string | number | boolean | null | undefined>;
}

export interface EmailDispatchResult {
  status: "sent" | "skipped" | "failed";
  provider: EmailProviderName;
  providerMessageId?: string | null;
  error?: string;
}

const SITE_ORIGIN = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://www.nivarhealth.com").replace(/\/+$/, "");
const CARE_FROM = () => process.env.EMAIL_FROM_CARE || "Nivar Health <care@nivarhealth.com>";
const REPORTS_FROM = () => process.env.EMAIL_FROM_REPORTS || "Nivar Health Reports <reports@nivarhealth.com>";

function resolveProvider(): EmailProviderName {
  const configured = (process.env.EMAIL_PROVIDER || "").toLowerCase().trim();
  if (configured === "resend" && process.env.RESEND_API_KEY) return "resend";
  if (configured === "ses" && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) return "ses";
  if (configured === "console") return "console";
  if (process.env.RESEND_API_KEY) return "resend";
  if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY && process.env.AWS_SES_REGION) return "ses";
  return "console";
}

function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function strVar(vars: Record<string, unknown>, key: string, fallback = ""): string {
  const v = vars[key];
  return v === null || v === undefined ? fallback : String(v);
}

function wrapBrandedEmail(opts: {
  title: string;
  preheader: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const ctaBlock =
    opts.ctaLabel && opts.ctaUrl
      ? `<p style="margin:24px 0;"><a href="${escapeHtml(opts.ctaUrl)}" style="display:inline-block;background:#014C5E;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 24px;border-radius:999px;font-size:15px;">${escapeHtml(opts.ctaLabel)}</a></p>`
      : "";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>${escapeHtml(opts.title)}</title></head>
<body style="margin:0;padding:0;background:#F5F9FA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0C252F;">
  <div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(opts.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #D8E6E9;border-radius:16px;overflow:hidden;">
        <tr><td style="background:#014C5E;padding:20px 28px;color:#ffffff;">
          <div style="font-size:20px;font-weight:700;letter-spacing:-0.02em;">nivar.</div>
          <div style="font-size:12px;color:#CFE7E5;margin-top:2px;">At-Home Clinical Care &amp; Telemedicine · Bengaluru</div>
        </td></tr>
        <tr><td style="padding:28px;font-size:15px;line-height:1.6;color:#173440;">
          ${opts.bodyHtml}
          ${ctaBlock}
        </td></tr>
        <tr><td style="background:#F6FAFB;border-top:1px solid #E3EEF0;padding:16px 28px;font-size:12px;color:#58717A;line-height:1.5;">
          ${opts.footerNote ? `<p style="margin:0 0 8px 0;">${opts.footerNote}</p>` : ""}
          <p style="margin:0;">Nivar Health · HSR Layout, Bengaluru · 7 AM – 8 PM IST · ₹0 travel fee.<br/>
          Not an emergency service. In a medical emergency, call <strong>112</strong> or <strong>108</strong> immediately.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Renders DPDP-compliant zero-PHI HTML + plain text for each lifecycle email template. */
export function renderLifecycleEmail(
  templateKey: LifecycleEmailTemplateKey,
  vars: Record<string, string | number | boolean | null | undefined>,
): EmailRenderResult {
  const origin = SITE_ORIGIN();
  const firstName = strVar(vars, "firstName", "there");
  const bookingCode = strVar(vars, "bookingCode", "");
  const bookingId = strVar(vars, "bookingId", "");
  const visitUrl = bookingId ? `${origin}/app/bookings/${bookingId}` : `${origin}/app`;
  const reportUrl = bookingId ? `${origin}/app/bookings/${bookingId}/report` : `${origin}/app`;

  switch (templateKey) {
    case "welcome_signup": {
      const subject = "Welcome to Nivar Health — calm, clinical care at home in Bengaluru";
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Welcome to <strong>Nivar Health</strong>. Whether you are arranging a check-up for yourself or looking after parents in Bengaluru, our full-time KSNC registered nurses and KMC doctors come to your doorstep with <strong>₹0 travel fee</strong>.</p>
        <p>Currently serving HSR Layout (560102) and nearby border pockets from 7 AM to 8 PM IST.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: "Full-time KSNC registered nurses, live Smart ECG & KMC doctor video consults at home.",
          bodyHtml,
          ctaLabel: "Book a Home Visit →",
          ctaUrl: `${origin}/book`,
        }),
        text: `Hi ${firstName},\n\nWelcome to Nivar Health! Book an at-home clinical visit in Bengaluru (₹0 travel fee): ${origin}/book`,
      };
    }

    case "booking_confirmed": {
      const schedule = strVar(vars, "scheduleLabel", "your chosen slot");
      const area = strVar(vars, "area", "Bengaluru");
      const amount = strVar(vars, "amount", "0");
      const paymentLabel = strVar(vars, "paymentStatusLabel", "Confirmed");
      const subject = `Visit confirmed (${bookingCode}) — ${schedule}`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Your Nivar home health visit <strong>${escapeHtml(bookingCode)}</strong> is confirmed for <strong>${escapeHtml(schedule)} IST</strong> in ${escapeHtml(area)}.</p>
        <p><strong>Total:</strong> ₹${escapeHtml(amount)} (₹0 travel fee · ${escapeHtml(paymentLabel)}).</p>
        <p><strong>Quick prep:</strong> Wear a loose short-sleeved top, rest calmly for 5 minutes before vitals, and keep any current medication strips handy.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: "Your Nivar home visit is confirmed with ₹0 travel fee.",
          bodyHtml,
          ctaLabel: "Track Your Visit Live →",
          ctaUrl: visitUrl,
          footerNote: "Free cancellation or rescheduling anytime until your nurse starts the trip.",
        }),
        text: `Hi ${firstName},\n\nYour Nivar visit ${bookingCode} is confirmed for ${schedule} IST in ${area}. Total: Rs. ${amount} (${paymentLabel}). Track live: ${visitUrl}`,
      };
    }

    case "care_team_assigned": {
      const nurseName = strVar(vars, "nurseName", "Your Nivar nurse");
      const doctorName = strVar(vars, "doctorName", "Your Nivar doctor");
      const schedule = strVar(vars, "scheduleLabel", "your chosen slot");
      const subject = `Care team ready for visit ${bookingCode}`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Your Nivar clinical care team for visit <strong>${escapeHtml(bookingCode)}</strong> (${escapeHtml(schedule)} IST) is locked in:</p>
        <ul><li><strong>Bedside Nurse (KSNC):</strong> ${escapeHtml(nurseName)}</li><li><strong>Consulting Doctor (KMC):</strong> ${escapeHtml(doctorName)}</li></ul>
        <p>If your apartment uses MyGate or security entry, please keep gate approval ready for your nurse.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `${nurseName} & ${doctorName} are assigned to your home visit.`,
          bodyHtml,
          ctaLabel: "View Care Team & Track Live →",
          ctaUrl: visitUrl,
        }),
        text: `Hi ${firstName},\n\nCare team assigned for visit ${bookingCode}: Nurse ${nurseName}, Doctor ${doctorName}. View visit: ${visitUrl}`,
      };
    }

    case "payment_receipt": {
      const amount = strVar(vars, "amount", "0");
      const method = strVar(vars, "method", "UPI");
      const txnId = strVar(vars, "txnId", bookingCode);
      const subject = `Payment receipt for visit ${bookingCode} — ₹${amount} paid`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Thank you! We received your payment of <strong>₹${escapeHtml(amount)}</strong> via <strong>${escapeHtml(method)}</strong> for visit <strong>${escapeHtml(bookingCode)}</strong>.</p>
        <p><strong>Transaction Reference:</strong> ${escapeHtml(txnId)}<br/><strong>Home Visit &amp; Travel Fee:</strong> ₹0</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `Receipt ${txnId} for ₹${amount} paid.`,
          bodyHtml,
          ctaLabel: "View Visit & Receipt →",
          ctaUrl: visitUrl,
        }),
        text: `Hi ${firstName},\n\nPayment receipt for ${bookingCode}: Rs. ${amount} paid via ${method} (Ref: ${txnId}). View visit: ${visitUrl}`,
      };
    }

    case "report_ready": {
      const doctorName = strVar(vars, "doctorName", "Your Nivar doctor");
      const subject = `Your doctor-signed visit report is ready (${bookingCode})`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p><strong>${escapeHtml(doctorName)}</strong> has reviewed your readings and digitally signed your visit report for <strong>${escapeHtml(bookingCode)}</strong>.</p>
        <p><strong>Why isn't the PDF attached?</strong> To protect your medical privacy under India's <strong>DPDP Act 2023</strong>, Nivar never sends clinical readings, diagnoses, or prescriptions in plain email.</p>
        <p>Open your secure portal below to view your summary, download the official signed PDF, or create a 30-minute encrypted share link for family.</p>`;
      return {
        from: REPORTS_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `${doctorName} has signed your report. Open securely in your Nivar portal.`,
          bodyHtml,
          ctaLabel: "Open Signed Report Securely →",
          ctaUrl: reportUrl,
        }),
        text: `Hi ${firstName},\n\n${doctorName} has signed your clinical report for visit ${bookingCode}. For DPDP privacy, open securely in your portal: ${reportUrl}`,
      };
    }

    case "booking_rescheduled": {
      const newSchedule = strVar(vars, "newScheduleLabel", "your new slot");
      const subject = `Visit ${bookingCode} rescheduled to ${newSchedule}`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Your Nivar home visit <strong>${escapeHtml(bookingCode)}</strong> has been moved to <strong>${escapeHtml(newSchedule)} IST</strong>.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `Updated slot: ${newSchedule} IST.`,
          bodyHtml,
          ctaLabel: "View Updated Visit →",
          ctaUrl: visitUrl,
        }),
        text: `Hi ${firstName},\n\nVisit ${bookingCode} has been rescheduled to ${newSchedule} IST. View visit: ${visitUrl}`,
      };
    }

    case "booking_cancelled": {
      const refunded = Boolean(vars.refunded);
      const amount = strVar(vars, "amount", "0");
      const subject = `Visit ${bookingCode} cancelled${refunded ? " — refund initiated" : ""}`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Your Nivar home visit <strong>${escapeHtml(bookingCode)}</strong> has been cancelled.</p>
        ${refunded ? `<p>A full refund of <strong>₹${escapeHtml(amount)}</strong> has been initiated and typically reflects within 3–5 business days.</p>` : `<p>No cancellation charge applies.</p>`}`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: refunded ? `Full refund of ₹${amount} initiated.` : "Your visit has been cancelled.",
          bodyHtml,
          ctaLabel: "Book a New Slot →",
          ctaUrl: `${origin}/book`,
        }),
        text: `Hi ${firstName},\n\nVisit ${bookingCode} has been cancelled.${refunded ? ` Refund of Rs. ${amount} initiated.` : ""} Rebook anytime: ${origin}/book`,
      };
    }

    case "post_visit_feedback": {
      const nurseName = strVar(vars, "nurseName", "your nurse");
      const subject = `How was your Nivar home visit (${bookingCode})?`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>We hope you and your family are feeling well after visit <strong>${escapeHtml(bookingCode)}</strong> with ${escapeHtml(nurseName)}.</p>
        <p>Could you take 15 seconds to rate the visit? Every score and note is reviewed by our clinical lead in Bengaluru.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: "Takes 15 seconds — help us make at-home clinical care even better.",
          bodyHtml,
          ctaLabel: "Rate Your Visit (1–5 ★) →",
          ctaUrl: `${visitUrl}#rate`,
        }),
        text: `Hi ${firstName},\n\nHow was your Nivar visit (${bookingCode})? Share quick feedback here: ${visitUrl}#rate`,
      };
    }

    case "inactive_wellness_checkin": {
      const subject = "A quick 60-second home BP habit (and checking in on your family)";
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Hope you and your family in Bengaluru are keeping well.</p>
        <p><strong>One quick clinical tip:</strong> When checking blood pressure at home, rest quietly for 5 minutes with feet flat on the floor and arm supported at heart height — measuring right after walking can add 8–12 mmHg.</p>
        <p>Whenever your family needs an at-home nurse, Smart ECG, or KMC doctor video check-in, we're right around the corner.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: "A simple tip for accurate home BP readings from Nivar clinicians.",
          bodyHtml,
          ctaLabel: "Explore At-Home Check-Ups →",
          ctaUrl: `${origin}/book`,
          footerNote: `Manage notification preferences anytime in your <a href="${escapeHtml(origin)}/app/profile">Nivar Profile</a>.`,
        }),
        text: `Hi ${firstName},\n\nChecking in from Nivar Health Bengaluru. Book an at-home check-up anytime: ${origin}/book`,
      };
    }

    case "waitlist_zone_launched": {
      const zoneName = strVar(vars, "zoneName", "your Bengaluru neighbourhood");
      const subject = `We're now live in ${zoneName}! Nivar home nursing has arrived`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Great news — <strong>Nivar Health is now live in ${escapeHtml(zoneName)}</strong>!</p>
        <p>You joined our priority waitlist earlier. Our full-time KSNC registered nurses are now ready to visit <strong>7 AM – 8 PM daily</strong> with <strong>₹0 travel fee</strong>.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `Nivar home nursing & Smart ECG is now serving ${zoneName}.`,
          bodyHtml,
          ctaLabel: `Book Your First Visit in ${zoneName} →`,
          ctaUrl: `${origin}/book`,
        }),
        text: `Hi ${firstName},\n\nNivar Health is now live in ${zoneName}! Book your first at-home visit (Rs. 0 travel fee): ${origin}/book`,
      };
    }

    case "camp_registered": {
      const societyName = strVar(vars, "societyName", "Salarpuria Sanctity");
      const campTitle = strVar(vars, "campTitle", `${societyName} Health Camp`);
      const venue = strVar(vars, "venue", `${societyName} Clubhouse`);
      const slotLabel = strVar(vars, "slotLabel", "your chosen slot");
      const customerCode = strVar(vars, "customerCode", "");
      const wantsDoctorConsult = Boolean(vars.wantsDoctorConsult);
      const requiresFasting = Boolean(vars.requiresFasting);
      const campRegistrationId = strVar(vars, "campRegistrationId", "");
      const passUrl =
        strVar(vars, "passUrl", "") ||
        (campRegistrationId ? `${origin}/app/camp/${campRegistrationId}` : `${origin}/camp/salarpuria-sanctity`);
      const subject = `Camp slot confirmed (${bookingCode}) — ${campTitle}`;
      const fastingLine = requiresFasting
        ? "Your selected tests need 10–12 hours of overnight fasting (plain water is fine; avoid tea, coffee, or food before blood draw)."
        : "No fasting is required for Free Vitals or your Free CBC test — feel free to have breakfast.";
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Your spot for the <strong>${escapeHtml(campTitle)}</strong> is confirmed!</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background:#F4F9FA;border:1px solid #D8E6E9;border-radius:12px;">
          <tr><td style="padding:14px 18px;font-size:14px;line-height:1.7;">
            <div><strong>Booking ID:</strong> ${escapeHtml(bookingCode)}</div>
            ${customerCode ? `<div><strong>Customer ID:</strong> ${escapeHtml(customerCode)}</div>` : ""}
            <div><strong>Slot:</strong> ${escapeHtml(slotLabel)} IST</div>
            <div><strong>Venue:</strong> ${escapeHtml(venue)}</div>
            <div><strong>Pre-Test Doctor Consult:</strong> ${wantsDoctorConsult ? "Opted in (free live consult before blood draw)" : "Direct to vitals &amp; blood draw (you can still ask for a doctor at the canopy)"}</div>
          </td></tr>
        </table>
        <p><strong>Prep note:</strong> ${escapeHtml(fastingLine)}</p>
        <p style="font-size:13px;color:#46626C;">Slots help us keep wait times under 10 minutes — if you arrive early and the desk is free, we'll happily take you right away. Show your Booking ID or QR code at the Nivar canopy.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `Booking ID ${bookingCode} confirmed for ${slotLabel} IST at ${venue}.`,
          bodyHtml,
          ctaLabel: "Open Digital Camp Pass & QR →",
          ctaUrl: passUrl,
          footerNote: "All blood diagnostics are processed by NABL-accredited partner labs. Digital reports arrive within 12–24 hours.",
        }),
        text: `Hi ${firstName},\n\nYour ${campTitle} slot is confirmed!\nBooking ID: ${bookingCode}${customerCode ? `\nCustomer ID: ${customerCode}` : ""}\nSlot: ${slotLabel} IST\nVenue: ${venue}\n\n${fastingLine}\n\nShow your Booking ID or QR code at the Nivar canopy: ${passUrl}`,
      };
    }

    case "camp_slot_reminder": {
      const societyName = strVar(vars, "societyName", "Salarpuria Sanctity");
      const campTitle = strVar(vars, "campTitle", `${societyName} Health Camp`);
      const venue = strVar(vars, "venue", `${societyName} Clubhouse`);
      const slotLabel = strVar(vars, "slotLabel", "your slot");
      const requiresFasting = Boolean(vars.requiresFasting);
      const campRegistrationId = strVar(vars, "campRegistrationId", "");
      const passUrl =
        strVar(vars, "passUrl", "") ||
        (campRegistrationId ? `${origin}/app/camp/${campRegistrationId}` : `${origin}/camp/salarpuria-sanctity`);
      const subject = `Starting soon: ${campTitle} (${bookingCode}) — ${slotLabel}`;
      const prepLine = requiresFasting
        ? "Remember to stay fasting (plain water is completely fine) until your blood draw."
        : "No fasting is required for Free Vitals or Free CBC — drink a glass of water before stepping down.";
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>A quick reminder that your <strong>${escapeHtml(campTitle)}</strong> slot (<strong>${escapeHtml(slotLabel)} IST</strong>) at <strong>${escapeHtml(venue)}</strong> is coming up soon.</p>
        <p><strong>Booking ID:</strong> ${escapeHtml(bookingCode)}</p>
        <p>${escapeHtml(prepLine)}</p>
        <p><strong>Arriving early?</strong> Walk right up to the Nivar canopy — if the desk is free, we'll check you in immediately.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `Your camp slot (${slotLabel} IST) starts soon. Show Booking ID ${bookingCode} at the canopy.`,
          bodyHtml,
          ctaLabel: "Open Camp Pass & QR →",
          ctaUrl: passUrl,
        }),
        text: `Hi ${firstName},\n\nReminder: Your ${campTitle} slot (${slotLabel} IST) at ${venue} starts soon.\nBooking ID: ${bookingCode}\n${prepLine}\nArriving early? Walk right in — we'll take you if the desk is free.\nCamp Pass: ${passUrl}`,
      };
    }

    case "camp_blood_drawn": {
      const societyName = strVar(vars, "societyName", "Salarpuria Sanctity");
      const campRegistrationId = strVar(vars, "campRegistrationId", "");
      const passUrl =
        strVar(vars, "passUrl", "") ||
        (campRegistrationId ? `${origin}/app/camp/${campRegistrationId}` : `${origin}/app`);
      const subject = `Blood sample collected (${bookingCode}) — report ready in 12–24 hrs`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Thank you for visiting the <strong>${escapeHtml(societyName)} Health Camp</strong>! Your blood sample for <strong>${escapeHtml(bookingCode)}</strong> has been collected safely by our registered nurse.</p>
        <p><strong>What happens next?</strong> Your samples are sent to our NABL-accredited partner lab for processing. Your digital report will be delivered via <strong>WhatsApp</strong> and will appear securely in your <strong>Nivar Health account within 12–24 hours</strong>.</p>
        <p>If you were fasting this morning, please have water and a light meal now.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: "Blood draw complete. Your digital report will arrive on WhatsApp & your Nivar account in 12–24 hrs.",
          bodyHtml,
          ctaLabel: "Track Your Report Status →",
          ctaUrl: passUrl,
        }),
        text: `Hi ${firstName},\n\nYour blood sample for ${bookingCode} at the ${societyName} Health Camp has been collected successfully. Your digital report will arrive via WhatsApp and your Nivar Health account within 12-24 hours.\n\nTrack live status: ${passUrl}`,
      };
    }

    case "camp_report_ready": {
      const societyName = strVar(vars, "societyName", "Salarpuria Sanctity");
      const campRegistrationId = strVar(vars, "campRegistrationId", "");
      const campReportUrl =
        strVar(vars, "reportUrl", "") ||
        (campRegistrationId ? `${origin}/app/camp/${campRegistrationId}/report` : `${origin}/app`);
      const subject = `Your Nivar Health Camp report is ready (${bookingCode})`;
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Your lab report for the <strong>${escapeHtml(societyName)} Health Camp</strong> (<strong>${escapeHtml(bookingCode)}</strong>) is ready to view and download.</p>
        <p><strong>Why isn't the PDF attached?</strong> To safeguard your medical privacy under India's <strong>DPDP Act 2023</strong>, Nivar Health never sends lab values or clinical PDFs as plain email attachments.</p>
        <p>Use the secure link below to view your report and download your official PDF directly from your Nivar Health account.</p>`;
      return {
        from: REPORTS_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `Your ${societyName} Health Camp report (${bookingCode}) is ready — open securely via link.`,
          bodyHtml,
          ctaLabel: "View & Download Secure Report →",
          ctaUrl: campReportUrl,
          footerNote: "This email intentionally contains a secure access link only (no PDF attachment or clinical values).",
        }),
        text: `Hi ${firstName},\n\nYour ${societyName} Health Camp lab report (${bookingCode}) is ready.\nFor your privacy under the DPDP Act 2023, no PDF is attached to this email. View and download securely here:\n${campReportUrl}`,
      };
    }

    case "camp_payment_receipt": {
      // Zero-PHI: amount, method and references only. Tests/packages appear solely on the in-app PDF receipt.
      const societyName = strVar(vars, "societyName", "Salarpuria Sanctity");
      const campTitle = strVar(vars, "campTitle", `${societyName} Health Camp`);
      const receiptNo = strVar(vars, "receiptNo", bookingCode ? `RCPT-${bookingCode}` : "");
      const amount = strVar(vars, "amount", "0");
      const method = strVar(vars, "method", "");
      const paidOn = strVar(vars, "paidOn", "");
      const reference = strVar(vars, "reference", "");
      const campRegistrationId = strVar(vars, "campRegistrationId", "");
      const receiptUrl =
        strVar(vars, "receiptUrl", "") ||
        (campRegistrationId ? `${origin}/app/camp/${campRegistrationId}#receipt` : `${origin}/app`);
      const subject = `Payment received — ₹${amount} for your health camp (${bookingCode})`;
      const row = (label: string, value: string) =>
        value
          ? `<tr><td style="padding:3px 16px 3px 0;color:#58717A;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:3px 0;font-weight:600;color:#0C252F;">${escapeHtml(value)}</td></tr>`
          : "";
      const bodyHtml = `<p>Hi ${escapeHtml(firstName)},</p>
        <p>Thank you! We've received your payment for the <strong>${escapeHtml(campTitle)}</strong>.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0;background:#F4F9FA;border:1px solid #D8E6E9;border-radius:12px;">
          <tr><td style="padding:16px 18px;">
            <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#58717A;font-weight:600;">Amount received</div>
            <div style="font-size:26px;font-weight:700;color:#013A48;margin:2px 0 10px 0;">₹${escapeHtml(amount)}</div>
            <table role="presentation" cellspacing="0" cellpadding="0" style="font-size:14px;line-height:1.5;">
              ${row("Receipt no.", receiptNo)}
              ${row("Booking ID", bookingCode)}
              ${row("Paid on", paidOn)}
              ${row("Payment method", method)}
              ${row("Reference / UTR", reference)}
            </table>
          </td></tr>
        </table>
        <p>Your receipt (PDF) is ready in your Digital Camp Pass. Open it below and tap <strong>Download receipt</strong>.</p>`;
      return {
        from: CARE_FROM(),
        subject,
        html: wrapBrandedEmail({
          title: subject,
          preheader: `Receipt ${receiptNo} · ₹${amount} received with thanks.`,
          bodyHtml,
          ctaLabel: "Download Receipt (PDF) →",
          ctaUrl: receiptUrl,
          footerNote:
            "For your privacy, the itemised receipt (with the tests you chose) is kept in your secure Nivar account, not in this email.",
        }),
        text: `Hi ${firstName},\n\nThank you! We've received your payment for the ${campTitle}.\n\nAmount received: Rs. ${amount}\nReceipt no.: ${receiptNo}\nBooking ID: ${bookingCode}${paidOn ? `\nPaid on: ${paidOn}` : ""}${method ? `\nPayment method: ${method}` : ""}${reference ? `\nReference / UTR: ${reference}` : ""}\n\nDownload your receipt (PDF) from your Digital Camp Pass: ${receiptUrl}`,
      };
    }
  }
}

async function sendViaResend(email: EmailRenderResult, to: string, idempotencyKey?: string): Promise<string | null> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY missing");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({
      from: email.from,
      to: [to],
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Resend ${res.status}: ${errText.slice(0, 200)}`);
  }
  const json = (await res.json().catch(() => ({}))) as { id?: string };
  return json.id ?? null;
}

/** Minimal zero-dependency AWS Signature V4 POST for SES v2 SendEmail (`ap-south-1`). */
async function sendViaSes(email: EmailRenderResult, to: string): Promise<string | null> {
  const region = process.env.AWS_SES_REGION || "ap-south-1";
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID || "";
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY || "";
  if (!accessKeyId || !secretAccessKey) throw new Error("AWS SES credentials missing");

  const host = `email.${region}.amazonaws.com`;
  const path = "/v2/email/outbound-emails";
  const payload = JSON.stringify({
    FromEmailAddress: email.from,
    Destination: { ToAddresses: [to] },
    Content: {
      Simple: {
        Subject: { Data: email.subject, Charset: "UTF-8" },
        Body: {
          Html: { Data: email.html, Charset: "UTF-8" },
          Text: { Data: email.text, Charset: "UTF-8" },
        },
      },
    },
  });

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const sha256Hex = (data: string) => crypto.createHash("sha256").update(data, "utf8").digest("hex");
  const hmac = (key: Buffer | string, data: string) => crypto.createHmac("sha256", key).update(data, "utf8").digest();

  const payloadHash = sha256Hex(payload);
  const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-date";
  const canonicalRequest = `POST\n${path}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const credentialScope = `${dateStamp}/${region}/ses/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${sha256Hex(canonicalRequest)}`;

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "ses");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Amz-Date": amzDate,
      Authorization: authorization,
    },
    body: payload,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`AWS SES ${res.status}: ${errText.slice(0, 200)}`);
  }
  const json = (await res.json().catch(() => ({}))) as { MessageId?: string };
  return json.MessageId ?? null;
}

/**
 * Send a DPDP-safe lifecycle email with idempotent zero-PHI logging into `public.notification_logs`.
 * Gracefully no-ops (`console` provider) when credentials are unset.
 */
export async function sendLifecycleEmail(input: SendLifecycleEmailInput): Promise<EmailDispatchResult> {
  const toEmail = (input.toEmail ?? "").trim().toLowerCase();
  const provider = resolveProvider();
  if (!toEmail || !toEmail.includes("@")) {
    return { status: "skipped", provider };
  }

  const contactHash = crypto.createHash("sha256").update(toEmail).digest("hex");
  const rendered = renderLifecycleEmail(input.templateKey, input.vars);

  // Dedupe via idempotency_key when provided
  if (input.idempotencyKey) {
    try {
      const { data: existing } = await supabaseAdmin()
        .from("notification_logs")
        .select("id, status, provider_message_id")
        .eq("idempotency_key", input.idempotencyKey)
        .maybeSingle();
      if (existing) {
        return {
          status: "skipped",
          provider,
          providerMessageId: (existing as { provider_message_id?: string | null }).provider_message_id ?? null,
        };
      }
    } catch {
      // Table may not exist in minimal local dev; proceed best-effort
    }
  }

  let status: "sent" | "skipped" | "failed" = "skipped";
  let providerMessageId: string | null = null;
  let errorMessage: string | null = null;

  try {
    if (provider === "resend") {
      providerMessageId = await sendViaResend(rendered, toEmail, input.idempotencyKey);
      status = "sent";
    } else if (provider === "ses") {
      providerMessageId = await sendViaSes(rendered, toEmail);
      status = "sent";
    } else {
      if (process.env.NODE_ENV !== "production") {
        console.info(`[email:console] ${input.templateKey} -> ${contactHash.slice(0, 10)}... | "${rendered.subject}"`);
      }
      status = "skipped";
    }
  } catch (err) {
    status = "failed";
    errorMessage = err instanceof Error ? err.message : "Email dispatch failed";
    console.error(`[email:${provider}] ${input.templateKey} failed:`, errorMessage);
  }

  try {
    const { error } = await supabaseAdmin().from("notification_logs").insert({
      channel: "email",
      template_key: input.templateKey,
      recipient_user_id: input.recipientUserId ?? null,
      recipient_contact_hash: contactHash,
      booking_id: input.bookingId ?? null,
      lead_id: input.leadId ?? null,
      camp_id: input.campId ?? null,
      camp_registration_id: input.campRegistrationId ?? null,
      provider,
      provider_message_id: providerMessageId,
      status,
      error_message: errorMessage,
      idempotency_key: input.idempotencyKey ?? null,
    });
    if (error && (input.campId || input.campRegistrationId)) {
      // Graceful fallback if camp columns are not yet present in a minimal local DB
      await supabaseAdmin().from("notification_logs").insert({
        channel: "email",
        template_key: input.templateKey,
        recipient_user_id: input.recipientUserId ?? null,
        recipient_contact_hash: contactHash,
        booking_id: input.bookingId ?? null,
        lead_id: input.leadId ?? null,
        provider,
        provider_message_id: providerMessageId,
        status,
        error_message: errorMessage,
        idempotency_key: input.idempotencyKey ?? null,
      });
    }
  } catch {
    // Non-blocking audit log insert
  }

  return { status, provider, providerMessageId, ...(errorMessage ? { error: errorMessage } : {}) };
}

/** Fire-and-forget wrapper so lifecycle emails NEVER block or fail API latency. */
export function fireLifecycleEmail(input: SendLifecycleEmailInput): void {
  void sendLifecycleEmail(input).catch(() => {});
}

// ---------------------------------------------------------------------------
// Society Health Camp Zero-PHI Doorbell Email Helpers (NEVER attach PDFs)
// ---------------------------------------------------------------------------

export interface CampRegisteredEmailInput {
  toEmail: string | null | undefined;
  recipientUserId?: string | null;
  campId?: string | null;
  campRegistrationId: string;
  firstName: string;
  bookingCode: string;
  customerCode?: string | null;
  campTitle?: string;
  societyName?: string;
  venue?: string;
  slotLabel: string;
  wantsDoctorConsult?: boolean;
  requiresFasting?: boolean;
  passUrl?: string;
  idempotencyKey?: string;
}

export async function sendCampRegisteredEmail(input: CampRegisteredEmailInput): Promise<EmailDispatchResult> {
  return sendLifecycleEmail({
    templateKey: "camp_registered",
    toEmail: input.toEmail,
    recipientUserId: input.recipientUserId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    idempotencyKey: input.idempotencyKey ?? `email:camp_reg:${input.campRegistrationId}`,
    vars: {
      firstName: input.firstName,
      bookingCode: input.bookingCode,
      customerCode: input.customerCode ?? "",
      campTitle: input.campTitle ?? `${input.societyName || "Salarpuria Sanctity"} Health Camp`,
      societyName: input.societyName ?? "Salarpuria Sanctity",
      venue: input.venue ?? `${input.societyName || "Salarpuria Sanctity"} Clubhouse`,
      slotLabel: input.slotLabel,
      wantsDoctorConsult: Boolean(input.wantsDoctorConsult),
      requiresFasting: Boolean(input.requiresFasting),
      campRegistrationId: input.campRegistrationId,
      passUrl: input.passUrl ?? "",
    },
  });
}

export interface CampSlotReminderEmailInput {
  toEmail: string | null | undefined;
  recipientUserId?: string | null;
  campId?: string | null;
  campRegistrationId: string;
  firstName: string;
  bookingCode: string;
  campTitle?: string;
  societyName?: string;
  venue?: string;
  slotLabel: string;
  requiresFasting?: boolean;
  passUrl?: string;
  idempotencyKey?: string;
}

export async function sendCampSlotReminderEmail(input: CampSlotReminderEmailInput): Promise<EmailDispatchResult> {
  return sendLifecycleEmail({
    templateKey: "camp_slot_reminder",
    toEmail: input.toEmail,
    recipientUserId: input.recipientUserId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    idempotencyKey: input.idempotencyKey ?? `email:camp_rem:${input.campRegistrationId}`,
    vars: {
      firstName: input.firstName,
      bookingCode: input.bookingCode,
      campTitle: input.campTitle ?? `${input.societyName || "Salarpuria Sanctity"} Health Camp`,
      societyName: input.societyName ?? "Salarpuria Sanctity",
      venue: input.venue ?? `${input.societyName || "Salarpuria Sanctity"} Clubhouse`,
      slotLabel: input.slotLabel,
      requiresFasting: Boolean(input.requiresFasting),
      campRegistrationId: input.campRegistrationId,
      passUrl: input.passUrl ?? "",
    },
  });
}

export interface CampBloodDrawnEmailInput {
  toEmail: string | null | undefined;
  recipientUserId?: string | null;
  campId?: string | null;
  campRegistrationId: string;
  firstName: string;
  bookingCode: string;
  societyName?: string;
  passUrl?: string;
  idempotencyKey?: string;
}

export async function sendCampBloodDrawnEmail(input: CampBloodDrawnEmailInput): Promise<EmailDispatchResult> {
  return sendLifecycleEmail({
    templateKey: "camp_blood_drawn",
    toEmail: input.toEmail,
    recipientUserId: input.recipientUserId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    idempotencyKey: input.idempotencyKey ?? `email:camp_draw:${input.campRegistrationId}`,
    vars: {
      firstName: input.firstName,
      bookingCode: input.bookingCode,
      societyName: input.societyName ?? "Salarpuria Sanctity",
      campRegistrationId: input.campRegistrationId,
      passUrl: input.passUrl ?? "",
    },
  });
}

export interface CampReportReadyEmailInput {
  toEmail: string | null | undefined;
  recipientUserId?: string | null;
  campId?: string | null;
  campRegistrationId: string;
  firstName: string;
  bookingCode: string;
  societyName?: string;
  /** Strictly secure portal or token URL ONLY — never attach a PDF to email. */
  reportUrl: string;
  version?: number;
  idempotencyKey?: string;
}

export async function sendCampReportReadyEmail(input: CampReportReadyEmailInput): Promise<EmailDispatchResult> {
  const ver = input.version ?? 1;
  return sendLifecycleEmail({
    templateKey: "camp_report_ready",
    toEmail: input.toEmail,
    recipientUserId: input.recipientUserId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    idempotencyKey: input.idempotencyKey ?? `email:camp_rep:${input.campRegistrationId}:v${ver}`,
    vars: {
      firstName: input.firstName,
      bookingCode: input.bookingCode,
      societyName: input.societyName ?? "Salarpuria Sanctity",
      campRegistrationId: input.campRegistrationId,
      reportUrl: input.reportUrl,
    },
  });
}

/** One receipt email per camp registration: the dedupe key checked in `notification_logs`. */
export function campReceiptEmailIdempotencyKey(campRegistrationId: string): string {
  return `email:camp_receipt:${campRegistrationId}`;
}

export interface CampPaymentReceiptEmailInput {
  toEmail: string | null | undefined;
  recipientUserId?: string | null;
  campId?: string | null;
  campRegistrationId: string;
  firstName: string;
  bookingCode: string;
  receiptNo: string;
  amountPaid: number;
  methodLabel: string;
  paidOnLabel?: string;
  reference?: string | null;
  campTitle?: string;
  societyName?: string;
  /** Patient pass URL anchored at the receipt (`/app/camp/:id#receipt`). The PDF itself stays in-app. */
  receiptUrl?: string;
  idempotencyKey?: string;
}

/**
 * "Payment received" email with the receipt summary and a secure link to download the PDF in the app.
 * Link-only like every camp email: the itemised PDF lists tests, so it is never attached.
 */
export async function sendCampPaymentReceiptEmail(input: CampPaymentReceiptEmailInput): Promise<EmailDispatchResult> {
  return sendLifecycleEmail({
    templateKey: "camp_payment_receipt",
    toEmail: input.toEmail,
    recipientUserId: input.recipientUserId,
    campId: input.campId,
    campRegistrationId: input.campRegistrationId,
    idempotencyKey: input.idempotencyKey ?? campReceiptEmailIdempotencyKey(input.campRegistrationId),
    vars: {
      firstName: input.firstName,
      bookingCode: input.bookingCode,
      receiptNo: input.receiptNo,
      amount: Math.max(0, Math.round(input.amountPaid)).toLocaleString("en-IN"),
      method: input.methodLabel,
      paidOn: input.paidOnLabel ?? "",
      reference: input.reference ?? "",
      campTitle: input.campTitle ?? `${input.societyName || "Salarpuria Sanctity"} Health Camp`,
      societyName: input.societyName ?? "Salarpuria Sanctity",
      campRegistrationId: input.campRegistrationId,
      receiptUrl: input.receiptUrl ?? "",
    },
  });
}
