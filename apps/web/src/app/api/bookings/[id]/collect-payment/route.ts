import crypto from "node:crypto";
import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { COLLECT_PAYMENT_STATUSES, idOf } from "@/server/booking-status";
import { assertAssigned, assertStatusIn, loadForUser, publishBooking } from "@/server/bookings";
import { conflict, json } from "@/server/errors";
import { fireLifecycleEmail } from "@/server/email";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { notifyAdmins, notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";
import { fireWhatsAppTemplate } from "@/server/whatsapp";
import { populated } from "@/lib/types";

const schema = z.object({
  method: z.enum(["upi", "cash"]),
  reference: z.string().trim().max(120).optional(),
});

/**
 * POST /api/bookings/[id]/collect-payment (Tweak #2)
 * Allows the assigned RN (in arrived|testing|consult|reporting|completed) or Admin to record
 * Pay-at-Visit payment collected via UPI QR or Cash, logging PAYMENT_COLLECTED in audit_logs.
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const body = await parseBody(req, schema);
    const booking = await loadForUser(user, params.id);
    if (user.role === "nurse") {
      assertAssigned(booking, user, "nurse");
      assertStatusIn(booking, COLLECT_PAYMENT_STATUSES, "Collecting visit payment");
    } else if (booking.status === "cancelled") {
      throw conflict("Cannot collect payment on a cancelled booking", "invalid_state");
    }

    if (booking.payment?.status === "paid") {
      throw conflict("Payment has already been collected for this booking", "already_paid");
    }

    const now = new Date();
    const txnId =
      body.reference?.trim() ||
      `NVPAV${now.getTime().toString(36).toUpperCase()}${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

    const nextPayment = {
      ...booking.payment,
      status: "paid" as const,
      method: body.method,
      mode: booking.paymentMode ?? ("pay_at_visit" as const),
      txnId,
      reference: body.reference?.trim() || undefined,
      paidAt: now.toISOString(),
      collectedBy: user.name || user.role,
    };

    const { error } = await supabaseAdmin()
      .from("bookings")
      .update({
        payment: nextPayment,
        payment_expires_at: null,
        version: (booking.version ?? 1) + 1,
      })
      .eq("id", booking.id);
    if (error) throw error;

    const payload = await publishBooking(booking.id);
    const customerId = idOf(payload.customer);

    await Promise.all([
      writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "PAYMENT_COLLECTED",
        resourceType: "booking",
        resourceId: payload.id,
        metadata: {
          code: payload.code,
          method: body.method,
          reference: body.reference ?? null,
          txnId,
          amount: payload.amount,
        },
      }),
      notifyUsers([customerId], {
        title: "Payment receipt confirmed",
        body: `₹${payload.amount} received via ${body.method === "upi" ? "UPI" : "Cash"} for visit ${payload.code}.`,
        bookingId: payload.id,
        priority: "info",
        category: "payment",
      }),
      notifyAdmins({
        title: "Pay-at-Visit collected",
        body: `${payload.code} · ₹${payload.amount} collected via ${body.method.toUpperCase()} by ${user.name}.`,
        bookingId: payload.id,
        priority: "info",
        category: "payment",
      }),
    ]);

    const customer = populated(payload.customer);
    fireLifecycleEmail({
      templateKey: "payment_receipt",
      toEmail: customer?.email,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `email:receipt:${payload.id}:${txnId}`,
      vars: {
        firstName: (customer?.name || payload.patient.name).split(" ")[0],
        bookingCode: payload.code,
        bookingId: payload.id,
        amount: payload.amount,
        method: body.method === "upi" ? "UPI" : "Cash",
        txnId,
      },
    });
    fireWhatsAppTemplate({
      templateName: "nivar_payment_receipt",
      phone10: customer?.phone,
      bodyParams: [String(payload.amount), body.method === "upi" ? "UPI" : "Cash", payload.code, txnId],
      buttonUrlParam: payload.id,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `wa:receipt:${payload.id}:${txnId}`,
    });

    return json({ booking: user.role === "admin" ? maskBookingForAdmin(payload) : payload });
  },
  { roles: ["nurse", "admin"] },
);
