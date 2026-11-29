import { z } from "zod";
import { scheduleLabel } from "@/lib/format";
import { populated, type BookingStatus } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { idOf, roleLabel } from "@/server/booking-status";
import { checkStaffSlotConflict, loadForUser, publishBooking } from "@/server/bookings";
import { fireLifecycleEmail } from "@/server/email";
import { badRequest, conflict, json } from "@/server/errors";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { notifyAdmins, notifyUsers } from "@/server/realtime";
import { SLOT_CAPACITY, countsTowardSlotCapacity, slotAvailability } from "@/server/slots";
import { supabaseAdmin } from "@/server/supabase";
import { EXPRESS_SLOT, addDays, isSlotPast, todayIST } from "@/server/time";
import { dateSchema, parseBody, slotSchema } from "@/server/validate";
import { fireWhatsAppTemplate } from "@/server/whatsapp";

const RESCHEDULABLE_STATUSES: BookingStatus[] = ["pending_payment", "confirmed", "assigned"];
const MAX_ADVANCE_DAYS = 60;

const schema = z.object({
  scheduledDate: dateSchema,
  slot: slotSchema,
  reason: z.string().trim().max(300).optional(),
  forceOverride: z.boolean().optional().default(false),
});

/**
 * POST /api/bookings/[id]/reschedule
 * Allows owning customer or admin to reschedule date/slot with capacity & staff conflict checks.
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const body = await parseBody(req, schema);
    const booking = await loadForUser(user, params.id);
    if (!RESCHEDULABLE_STATUSES.includes(booking.status)) {
      throw conflict("Only visits before nurse dispatch can be rescheduled", "invalid_state");
    }

    const today = todayIST();
    if (body.scheduledDate < today) throw badRequest("Pick today or a future date", "past_date");
    if (body.scheduledDate > addDays(today, MAX_ADVANCE_DAYS)) {
      throw badRequest(`Bookings open up to ${MAX_ADVANCE_DAYS} days ahead`, "too_far");
    }

    const sb = supabaseAdmin();
    if (body.slot === EXPRESS_SLOT) {
      if (body.scheduledDate !== today) throw badRequest("Express visits are only available for today", "express_today_only");
      const todaySlots = await slotAvailability(today);
      if (!todaySlots.find((s) => s.slot === EXPRESS_SLOT)?.available) {
        throw conflict("Express visits are currently unavailable", "slot_unavailable");
      }
    } else {
      if (isSlotPast(body.scheduledDate, body.slot)) {
        throw conflict("That slot has already started, please pick a later one", "slot_unavailable");
      }
      const { data: slotRows, error } = await sb
        .from("bookings")
        .select("id, status, payment_expires_at")
        .eq("scheduled_date", body.scheduledDate)
        .eq("slot", body.slot)
        .neq("id", booking.id)
        .neq("status", "cancelled");
      if (error) throw error;
      const activeCount = ((slotRows ?? []) as Array<{ status: string; payment_expires_at?: string | null }>).filter((r) =>
        countsTowardSlotCapacity(r),
      ).length;
      if (activeCount >= SLOT_CAPACITY) {
        throw conflict("That slot is full, please pick another", "slot_unavailable");
      }
    }

    // If staff are already assigned, ensure no slot conflict unless admin explicitly overrides
    const nurseId = idOf(booking.nurse);
    const doctorId = idOf(booking.doctor);
    if (booking.status === "assigned" && nurseId && doctorId) {
      const conflicts = await checkStaffSlotConflict({
        bookingId: booking.id,
        scheduledDate: body.scheduledDate,
        slot: body.slot,
        nurseId,
        doctorId,
      });
      if (conflicts.length && !(user.role === "admin" && body.forceOverride)) {
        throw conflict(
          `Assigned staff have a conflict in the new slot (${conflicts.map((c) => `${c.role}: ${c.code}`).join(", ")})`,
          "slot_conflict",
          { conflicts },
        );
      }
    }

    const prevSchedule = `${booking.scheduledDate} ${booking.slot}`;
    const nextSchedule = `${body.scheduledDate} ${body.slot}`;
    const note = `Rescheduled from ${scheduleLabel(booking.scheduledDate, booking.slot)} to ${scheduleLabel(body.scheduledDate, body.slot)}${body.reason ? `: ${body.reason}` : ""}`;
    const nextTimeline = [
      ...(booking.timeline ?? []),
      { status: booking.status, at: new Date().toISOString(), by: user.name || roleLabel(user.role), note },
    ];

    const { error: updErr } = await sb
      .from("bookings")
      .update({
        scheduled_date: body.scheduledDate,
        slot: body.slot,
        rescheduled_count: (booking.rescheduledCount ?? 0) + 1,
        version: (booking.version ?? 1) + 1,
        timeline: nextTimeline,
      })
      .eq("id", booking.id);
    if (updErr) throw updErr;

    const payload = await publishBooking(booking.id);
    await Promise.all([
      writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "BOOKING_RESCHEDULED",
        resourceType: "booking",
        resourceId: payload.id,
        reason: body.reason ?? null,
        metadata: { code: payload.code, prevSchedule, nextSchedule, forceOverride: body.forceOverride },
      }),
      notifyUsers([idOf(payload.customer), nurseId, doctorId].filter((x) => x !== user.id), {
        title: "Visit rescheduled",
        body: `${payload.code} moved to ${scheduleLabel(payload.scheduledDate, payload.slot)}.`,
        bookingId: payload.id,
      }),
      user.role === "customer"
        ? notifyAdmins({
            title: "Booking rescheduled",
            body: `${payload.code} moved to ${scheduleLabel(payload.scheduledDate, payload.slot)} by customer.`,
            bookingId: payload.id,
          })
        : Promise.resolve(),
    ]);

    const customer = populated(payload.customer);
    const customerId = idOf(payload.customer);
    const newWhen = scheduleLabel(payload.scheduledDate, payload.slot);
    fireLifecycleEmail({
      templateKey: "booking_rescheduled",
      toEmail: customer?.email,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `email:rescheduled:${payload.id}:${payload.rescheduledCount ?? 1}`,
      vars: {
        firstName: (customer?.name || payload.patient.name).split(" ")[0],
        bookingCode: payload.code,
        bookingId: payload.id,
        newScheduleLabel: newWhen,
      },
    });
    fireWhatsAppTemplate({
      templateName: "nivar_booking_updated",
      phone10: customer?.phone,
      bodyParams: [payload.code, `Rescheduled to ${newWhen} IST`],
      buttonUrlParam: payload.id,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `wa:rescheduled:${payload.id}:${payload.rescheduledCount ?? 1}`,
    });

    return json({ booking: user.role === "admin" ? maskBookingForAdmin(payload) : payload });
  },
  { roles: ["customer", "admin"] },
);
