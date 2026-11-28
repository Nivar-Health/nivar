import crypto from "node:crypto";
import { z } from "zod";
import { scheduleLabel } from "@/lib/format";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { PAYMENT_METHODS, loadForUser, publishBooking, transition } from "@/server/bookings";
import { conflict, json } from "@/server/errors";
import { notifyAdmins } from "@/server/realtime";
import { parseBody } from "@/server/validate";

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
    await Promise.all([
      notifyAdmins({
        title: "New booking",
        body: `${payload.code} · ${payload.patient.name} · ${scheduleLabel(payload.scheduledDate, payload.slot)}. Needs a care team.`,
        bookingId: payload.id,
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
    return json({ booking: payload });
  },
  { roles: ["customer"] },
);
