import { z } from "zod";
import { scheduleLabel } from "@/lib/format";
import { populated } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { idOf } from "@/server/booking-status";
import {
  checkStaffSlotConflict,
  findActiveStaff,
  loadBooking,
  notifyStatusChange,
  publishBooking,
  transition,
} from "@/server/bookings";
import { fireLifecycleEmail } from "@/server/email";
import { badRequest, conflict, json } from "@/server/errors";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { emitBookingRemoved, notifyUsers } from "@/server/realtime";
import { parseBody, uuidSchema } from "@/server/validate";
import { fireWhatsAppTemplate } from "@/server/whatsapp";

const schema = z.object({
  nurseId: uuidSchema,
  doctorId: uuidSchema,
  forceOverride: z.boolean().optional().default(false),
  reason: z.string().trim().max(300).optional(),
});

/**
 * POST /api/bookings/[id]/assign (Bugs #5 & #9 Fixes)
 * - Allows assignment & reassignment during `confirmed`, `assigned`, and `en_route`.
 * - Enforces same `scheduled_date` + `slot` conflict check for nurse & doctor (`409 slot_conflict`),
 *   unless `forceOverride: true` is passed (logged in `audit_logs`).
 * - Broadcasts `booking:removed` to displaced staff so their queues update instantly.
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    const booking = await loadBooking(params.id);
    const { nurseId, doctorId, forceOverride, reason } = await parseBody(req, schema);
    const [nurse, doctor] = await Promise.all([findActiveStaff(nurseId, "nurse"), findActiveStaff(doctorId, "doctor")]);
    if (!nurse) throw badRequest("Select an active nurse", "invalid_nurse");
    if (!doctor) throw badRequest("Select an active doctor", "invalid_doctor");

    const conflicts = await checkStaffSlotConflict({
      bookingId: booking.id,
      scheduledDate: booking.scheduledDate,
      slot: booking.slot,
      nurseId: nurse.id,
      doctorId: doctor.id,
    });
    if (conflicts.length && !forceOverride) {
      throw conflict(
        `Slot conflict detected for ${conflicts.map((c) => `${c.role} (${c.code})`).join(", ")}. Choose another clinician or confirm force override.`,
        "slot_conflict",
        { conflicts },
      );
    }

    const prevNurse = idOf(booking.nurse);
    const prevDoctor = idOf(booking.doctor);
    const wasEnRoute = booking.status === "en_route";

    await transition(booking, "assigned", {
      actor: user,
      via: "assign",
      noteContext: { nurse, doctor },
      note: reason
        ? `${nurse.name} assigned as your nurse, ${doctor.name} as your doctor (${reason})`
        : undefined,
      set: {
        nurse_id: nurse.id,
        doctor_id: doctor.id,
        ...(wasEnRoute && prevNurse !== nurse.id ? { nurse_location: null } : {}),
      },
    });
    const payload = await publishBooking(booking.id);

    const when = scheduleLabel(payload.scheduledDate, payload.slot);
    const where = payload.address?.area || payload.address?.city || "";
    const newStaff: string[] = [];
    if (prevNurse !== nurse.id) newStaff.push(nurse.id);
    if (prevDoctor !== doctor.id) newStaff.push(doctor.id);
    const removed = [prevNurse && prevNurse !== nurse.id ? prevNurse : null, prevDoctor && prevDoctor !== doctor.id ? prevDoctor : null].filter(
      (id): id is string => Boolean(id),
    );

    await Promise.all([
      notifyUsers(newStaff, {
        title: "New visit assigned",
        body: `${payload.code} · ${payload.patient.name}${where ? `, ${where}` : ""} · ${when}`,
        bookingId: payload.id,
        priority: "action",
        category: "booking",
      }),
      notifyUsers(removed, {
        title: "Visit reassigned",
        body: `${payload.code} has been reassigned to a colleague.`,
        priority: "info",
        category: "booking",
      }),
      removed.length
        ? emitBookingRemoved(removed, {
            bookingId: payload.id,
            code: payload.code,
            reason: reason || "reassigned",
          })
        : Promise.resolve(),
      notifyStatusChange("assigned", payload, user),
      writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: prevNurse || prevDoctor ? "BOOKING_REASSIGNED" : "BOOKING_ASSIGNED",
        resourceType: "booking",
        resourceId: payload.id,
        reason: reason ?? null,
        metadata: {
          code: payload.code,
          prevStatus: booking.status,
          prevNurseId: prevNurse,
          prevDoctorId: prevDoctor,
          nurseId: nurse.id,
          doctorId: doctor.id,
          forceOverride,
          conflictsOverridden: forceOverride ? conflicts : [],
        },
      }),
    ]);

    const customer = populated(payload.customer);
    const customerId = idOf(payload.customer);
    fireLifecycleEmail({
      templateKey: "care_team_assigned",
      toEmail: customer?.email,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `email:assigned:${payload.id}:${nurse.id}:${doctor.id}`,
      vars: {
        firstName: (customer?.name || payload.patient.name).split(" ")[0],
        bookingCode: payload.code,
        bookingId: payload.id,
        nurseName: nurse.name,
        doctorName: doctor.name,
        scheduleLabel: when,
      },
    });
    fireWhatsAppTemplate({
      templateName: "nivar_nurse_assigned",
      phone10: customer?.phone,
      bodyParams: [
        payload.code,
        nurse.name,
        nurse.registration_no || "KSNC Verified",
        doctor.name,
        doctor.qualifications || "MBBS",
        when,
      ],
      buttonUrlParam: payload.id,
      recipientUserId: customerId,
      bookingId: payload.id,
      idempotencyKey: `wa:assigned:${payload.id}:${nurse.id}:${doctor.id}`,
    });

    return json({ booking: maskBookingForAdmin(payload) });
  },
  { roles: ["admin"] },
);
