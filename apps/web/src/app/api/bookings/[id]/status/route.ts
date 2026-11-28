import { z } from "zod";
import { BOOKING_STATUSES, populated } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { cancelBooking, loadForUser, notifyStatusChange, publishBooking, transition, type RowPatch } from "@/server/bookings";
import { forbidden, json } from "@/server/errors";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { parseBody } from "@/server/validate";

const schema = z.object({
  status: z.enum(BOOKING_STATUSES),
  note: z.string().trim().max(500).optional(),
});

export const POST = withAuth<{ id: string }>(async (req, { user, params }) => {
  const { status, note } = await parseBody(req, schema);
  if (status === "cancelled") {
    const booking = await loadForUser(user, params.id);
    const cancelled = await cancelBooking(booking.id, user, note);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "BOOKING_CANCELLED",
      resourceType: "booking",
      resourceId: booking.id,
      reason: note ?? null,
      metadata: { code: booking.code },
    });
    return json({ booking: user.role === "admin" ? maskBookingForAdmin(cancelled) : cancelled });
  }
  if (user.role === "customer") throw forbidden("Customers cannot change the visit status", "role_not_allowed");
  const booking = await loadForUser(user, params.id);

  const set: RowPatch = {};
  const nurse = populated(booking.nurse);
  const doctor = populated(booking.doctor);
  if (status === "en_route" && !booking.nurseLocation?.lat && nurse) {
    const base = nurse.baseLocation;
    if (base?.lat != null) set.nurse_location = { lat: base.lat, lng: base.lng, updatedAt: new Date().toISOString() };
  }

  await transition(booking, status, {
    actor: user,
    via: "status",
    note,
    set,
    noteContext: { nurse, doctor },
  });
  const payload = await publishBooking(booking.id);
  await Promise.all([
    notifyStatusChange(status, payload, user),
    user.role === "admin"
      ? writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: "ADMIN_STATUS_OVERRIDE",
          resourceType: "booking",
          resourceId: booking.id,
          reason: note ?? null,
          metadata: { code: booking.code, from: booking.status, to: status },
        })
      : Promise.resolve(),
  ]);
  return json({ booking: user.role === "admin" ? maskBookingForAdmin(payload) : payload });
});
