import { z } from "zod";
import { createAdminBooking } from "@/server/admin-bookings";
import { withAuth } from "@/server/auth";
import { PAYMENT_METHODS, PAYMENT_MODES, RELATIONS } from "@/server/bookings";
import { json } from "@/server/errors";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { addressInputSchema, dateSchema, genderSchema, parseBody, phoneSchema, slotSchema, uuidSchema } from "@/server/validate";

const schema = z
  .object({
    customerId: uuidSchema.optional(),
    customerPhone: phoneSchema.optional(),
    customerName: z.string().trim().min(1).max(80).optional(),
    patient: z.object({
      name: z.string().trim().min(1).max(80),
      age: z.coerce.number().int().min(0).max(120),
      gender: genderSchema,
      relation: z.enum(RELATIONS).optional().default("self"),
    }),
    address: addressInputSchema,
    packageId: z.string().trim().min(1).max(64).optional().nullable(),
    serviceCodes: z.array(z.string().trim().min(1).max(40)).optional().default([]),
    quotedAmount: z.number().min(0).optional(),
    scheduledDate: dateSchema,
    slot: slotSchema,
    paymentMode: z.enum(PAYMENT_MODES).optional().default("pay_at_visit"),
    markPaid: z.boolean().optional().default(false),
    paymentMethod: z.enum(PAYMENT_METHODS).optional(),
    nurseId: uuidSchema.optional().nullable(),
    doctorId: uuidSchema.optional().nullable(),
    forceOverride: z.boolean().optional().default(false),
    prescriptionFileId: uuidSchema.optional().nullable(),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine((b) => b.customerId || b.customerPhone, { message: "Provide customerId or customerPhone", path: ["customerPhone"] })
  .refine((b) => b.packageId || b.serviceCodes.length > 0, {
    message: "Select a package or at least one service",
    path: ["serviceCodes"],
  });

/** POST /api/admin/bookings — Admin Ops creates a booking on a customer's behalf. */
export const POST = withAuth(
  async (req, { user }) => {
    const body = await parseBody(req, schema);
    const booking = await createAdminBooking({
      actor: { id: user.id, role: "admin", name: user.name },
      ...body,
    });
    return json({ booking: maskBookingForAdmin(booking) }, 201);
  },
  { roles: ["admin"] },
);
