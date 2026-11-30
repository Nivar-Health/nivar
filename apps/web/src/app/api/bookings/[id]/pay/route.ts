import crypto from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { scheduleLabel } from "@/lib/format";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { PAYMENT_METHODS, loadForUser, publishBooking, transition } from "@/server/bookings";
import { conflict, json } from "@/server/errors";
import { fireLifecycleEmail } from "@/server/email";
import { emitPostHogOperationalLog, flushPostHogOperationalLogs } from "@/server/posthog-logs";
import { notifyAdmins } from "@/server/realtime";
import { parseBody } from "@/server/validate";
import { fireWhatsAppTemplate } from "@/server/whatsapp";

const schema = z.object({ method: z.enum(PAYMENT_METHODS).optional().default("upi") });

export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const booking = await loadForUser(user, params.id);
    if (booking.status === "pending_payment" && booking.paymentExpiresAt) {
      if (Date.parse(booking.paymentExpiresAt) < Date.now()) {
        throw conflict("This checkout hold expired after 15 minutes. Please pick a slot again.", "payment_expired");
      }
    }

    const { method } = await parseBody(req, schema);
    const now = new Date();
    const txnId = `NVPAY${now.getTime().toString(36).toUpperCase()}${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    await transition(booking, "confirmed", {
      actor: user,
      via: "pay",
      noteContext: { method },
      set: {
        payment: { status: "paid", method, mode: booking.paymentMode ?? "prepaid", txnId, paidAt: now.toISOString() },
        payment_expires_at: null,
        sla_assign_due_at: new Date(now.getTime() + 15 * 60_000).toISOString(),
      },
    });
    const payload = await publishBooking(booking.id);
    const when = scheduleLabel(payload.scheduledDate, payload.slot);
    await Promise.all([
      notifyAdmins({
        title: "New booking",
        body: `${payload.code} · ${payload.patient.name} · ${when}. Needs a care team.`,
        bookingId: payload.id,
        priority: "action",
        category: "booking",
      }),
      writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "PAYMENT_COMPLETED",
        resourceType: "booking",
        resourceId: payload.id,
        metadata: { code: payload.code, method, txnId, amount: payload.amount },
      }),
    ]);

    const firstName = (user.name || payload.patient.name).split(" ")[0];
    fireLifecycleEmail({
      templateKey: "booking_confirmed",
      toEmail: user.email,
      recipientUserId: user.id,
      bookingId: payload.id,
      idempotencyKey: `email:confirmed:${payload.id}`,
      vars: {
        firstName,
        bookingCode: payload.code,
        bookingId: payload.id,
        scheduleLabel: when,
        area: payload.address.area || payload.address.city,
        amount: payload.amount,
        paymentStatusLabel: `Paid via ${method.toUpperCase()}`,
      },
    });
    fireLifecycleEmail({
      templateKey: "payment_receipt",
      toEmail: user.email,
      recipientUserId: user.id,
      bookingId: payload.id,
      idempotencyKey: `email:receipt:${payload.id}:${txnId}`,
      vars: {
        firstName,
        bookingCode: payload.code,
        bookingId: payload.id,
        amount: payload.amount,
        method: method.toUpperCase(),
        txnId,
      },
    });
    if (user.whatsappOptIn !== false) {
      fireWhatsAppTemplate({
        templateName: "nivar_booking_confirmed",
        phone10: user.phone,
        bodyParams: [
          firstName,
          payload.code,
          payload.patient.name.split(" ")[0],
          payload.scheduledDate,
          payload.slot,
          String(payload.amount),
          "Paid online",
        ],
        buttonUrlParam: payload.id,
        recipientUserId: user.id,
        bookingId: payload.id,
        idempotencyKey: `wa:confirmed:${payload.id}`,
      });
    }

    emitPostHogOperationalLog("booking_payment_confirmed", {
      booking_status: "confirmed",
      payment_method: method,
      payment_mode: booking.paymentMode ?? "prepaid",
    });
    after(() => flushPostHogOperationalLogs());

    return json({ booking: payload });
  },
  { roles: ["customer"] },
);
