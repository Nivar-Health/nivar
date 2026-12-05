import "server-only";
import type { AdminCampRegistrationDto } from "@/lib/camp-types";
import {
  CAMP_RECEIPT_NOTIFICATION_KIND,
  campPaymentMethodLabel,
  campReceiptNumber,
  campReceiptPassPath,
  formatReceiptDateTime,
  isCampReceiptAvailable,
} from "@/lib/receipt-pdf";
import type { Role } from "@/lib/types";
import { writeAuditLog } from "./audit";
import { campReceiptEmailIdempotencyKey, sendCampPaymentReceiptEmail, type EmailDispatchResult } from "./email";
import { broadcastRealtimeMessages, createNotificationsForUsers } from "./notifications";
import { supabaseAdmin } from "./supabase";

// Camp payment receipt delivery: once per registration, when an admin approves (bank-confirms) a full payment.
// Channels: "Payment received" email (link to the in-app PDF, never an attachment) + in-app notification + live toast.

const siteOrigin = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://www.nivarhealth.com").replace(/\/+$/, "");

export type CampReceiptIssueOutcome =
  | { status: "ineligible" | "duplicate" | "failed" }
  | {
      status: "issued";
      receiptNo: string;
      email: EmailDispatchResult | { status: "error"; error: string };
      inAppSent: boolean;
    };

/**
 * True when this registration's receipt already went out: a "Payment received" notification row
 * (`metadata.kind = camp_payment_receipt`) or a logged receipt email exists. No extra DB column needed.
 */
export async function hasCampReceiptBeenIssued(registrationId: string): Promise<boolean> {
  const sb = supabaseAdmin();
  const [notif, log] = await Promise.all([
    sb
      .from("notifications")
      .select("id")
      .eq("camp_registration_id", registrationId)
      .eq("metadata->>kind", CAMP_RECEIPT_NOTIFICATION_KIND)
      .limit(1),
    sb
      .from("notification_logs")
      .select("id")
      .eq("idempotency_key", campReceiptEmailIdempotencyKey(registrationId))
      .limit(1),
  ]);
  if (notif.error) console.error("[camp-receipt] notification dedupe lookup failed:", notif.error.message);
  if (log.error) console.error("[camp-receipt] email dedupe lookup failed:", log.error.message);
  return (notif.data?.length ?? 0) > 0 || (log.data?.length ?? 0) > 0;
}

async function accountEmail(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from("profiles").select("email").eq("id", userId).maybeSingle();
  const email = (data as { email?: string | null } | null)?.email?.trim();
  return email || null;
}

function firstNameOf(fullName: string): string {
  const trimmed = (fullName || "").trim();
  return trimmed ? trimmed.split(/\s+/)[0] : "there";
}

async function notifyReceiptInApp(
  reg: AdminCampRegistrationDto,
  receiptNo: string,
  href: string,
): Promise<boolean> {
  if (!reg.accountUserId) return false;
  const amount = reg.paidAmount.toLocaleString("en-IN");
  const title = `Payment received · ₹${amount}`;
  const body = `Thank you! Your ${reg.campTitle || `${reg.societyName} Health Camp`} payment (${reg.bookingCode}) is confirmed. Tap to download your receipt.`;
  const [created] = await Promise.all([
    createNotificationsForUsers([reg.accountUserId], {
      title,
      body,
      priority: "info",
      category: "payment",
      href,
      campRegistrationId: reg.id,
      metadata: {
        kind: CAMP_RECEIPT_NOTIFICATION_KIND,
        campId: reg.campId,
        bookingCode: reg.bookingCode,
        receiptNo,
        amount: reg.paidAmount,
      },
    }),
    broadcastRealtimeMessages([
      {
        topic: `user:${reg.accountUserId}`,
        event: "notify",
        payload: { title, body, priority: "info", category: "payment", href },
        private: true,
      },
    ]),
  ]);
  return created.length > 0;
}

/**
 * Send the payment receipt (email + in-app notification) for an approved camp payment, at most once.
 * Never throws: receipt delivery must not fail the admin's reconciliation request.
 */
export async function issueCampPaymentReceipt(input: {
  registration: AdminCampRegistrationDto;
  actorId?: string | null;
  actorRole?: Role;
}): Promise<CampReceiptIssueOutcome> {
  const reg = input.registration;
  try {
    if (!isCampReceiptAvailable(reg)) return { status: "ineligible" };
    if (await hasCampReceiptBeenIssued(reg.id)) return { status: "duplicate" };

    const receiptNo = campReceiptNumber(reg.bookingCode);
    const passPath = campReceiptPassPath(reg.id);
    const toEmail = reg.email?.trim() || (reg.accountUserId ? await accountEmail(reg.accountUserId) : null);

    const [emailRes, inAppRes] = await Promise.allSettled([
      sendCampPaymentReceiptEmail({
        toEmail,
        recipientUserId: reg.accountUserId,
        campId: reg.campId,
        campRegistrationId: reg.id,
        firstName: firstNameOf(reg.patientName),
        bookingCode: reg.bookingCode,
        receiptNo,
        amountPaid: reg.paidAmount,
        methodLabel: campPaymentMethodLabel(reg.paymentMethod),
        paidOnLabel: formatReceiptDateTime(reg.paidAt || reg.bankVerifiedAt),
        reference: reg.bankReferenceUtr,
        campTitle: reg.campTitle,
        societyName: reg.societyName,
        receiptUrl: `${siteOrigin()}${passPath}`,
      }),
      notifyReceiptInApp(reg, receiptNo, passPath),
    ]);

    const email =
      emailRes.status === "fulfilled"
        ? emailRes.value
        : {
            status: "error" as const,
            error: emailRes.reason instanceof Error ? emailRes.reason.message : String(emailRes.reason),
          };
    const inAppSent = inAppRes.status === "fulfilled" && inAppRes.value;

    await writeAuditLog({
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? "system",
      action: "CAMP_PAYMENT_RECEIPT_ISSUED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: reg.campId,
        bookingCode: reg.bookingCode,
        receiptNo,
        amount: reg.paidAmount,
        emailStatus: email.status,
        inAppSent,
      },
    });

    return { status: "issued", receiptNo, email, inAppSent };
  } catch (err) {
    console.error("[camp-receipt] issue failed:", err);
    return { status: "failed" };
  }
}
