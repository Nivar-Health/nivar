// What reached the patient's WhatsApp after a report or ECG upload, in words the camp desk can act on.
// Shared by the upload routes (server) and the desk toasts (client), so it must stay free of server imports.

type DispatchLike =
  | { status?: string; skipped?: string; error?: string; simulated?: boolean; provider?: string }
  | null
  | undefined;

export type ReportWhatsAppDelivery =
  | { channel: "pdf"; testMode: boolean }
  | { channel: "link"; testMode: boolean; pdfIssue: string | null }
  | { channel: "none"; reason: string };

function wentOut(result: DispatchLike): boolean {
  return result?.status === "sent" || result?.skipped === "duplicate";
}

function isTestMode(result: DispatchLike): boolean {
  return Boolean(result?.simulated) || result?.provider === "console";
}

function describeProblem(result: DispatchLike): string | null {
  if (!result) return null;
  switch (result.skipped) {
    case "opted_out":
      return "the patient has turned off WhatsApp updates";
    case "invalid_phone":
      return "the mobile number isn't a valid Indian WhatsApp number";
    case "unsupported_file":
      return "WebP images can't be sent; upload a PDF, JPG or PNG";
    case "feature_disabled":
      return "sending the PDF was switched off";
    default:
      break;
  }
  if (result.status === "failed" || result.status === "error") {
    const detail = (result.error || "").replace(/\s+/g, " ").trim().slice(0, 140);
    return detail ? `WhatsApp refused it (${detail})` : "WhatsApp refused it";
  }
  return null;
}

/** Combines the PDF attempt and the secure-link fallback into one outcome. */
export function summarizeReportWhatsApp(link: DispatchLike, document: DispatchLike): ReportWhatsAppDelivery {
  if (wentOut(document)) return { channel: "pdf", testMode: isTestMode(document) };
  if (wentOut(link)) {
    const pdfIssue = document?.skipped === "feature_disabled" ? null : describeProblem(document);
    return { channel: "link", testMode: isTestMode(link), pdfIssue };
  }
  return { channel: "none", reason: describeProblem(link) ?? describeProblem(document) ?? "nothing was sent" };
}

function formatPhone(phone: string | null | undefined): string {
  const digits = (phone || "").replace(/\D/g, "").slice(-10);
  return digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : "their number";
}

/** One line for the desk toast. */
export function describeReportWhatsApp(delivery: ReportWhatsAppDelivery | null | undefined, phone?: string | null): string {
  if (!delivery) return "";
  const to = formatPhone(phone);
  const testNote = " (test mode: WhatsApp isn't connected, so nothing actually left Nivar)";
  switch (delivery.channel) {
    case "pdf":
      return `PDF sent on WhatsApp to ${to}${delivery.testMode ? testNote : ""}.`;
    case "link":
      return `Secure link sent on WhatsApp to ${to}${delivery.pdfIssue ? `; PDF not sent: ${delivery.pdfIssue}` : ""}${delivery.testMode ? testNote : ""}.`;
    case "none":
      return `Nothing sent on WhatsApp: ${delivery.reason}.`;
  }
}
