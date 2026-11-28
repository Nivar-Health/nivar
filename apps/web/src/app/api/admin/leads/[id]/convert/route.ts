import { z } from "zod";
import { createAdminBooking } from "@/server/admin-bookings";
import { withAuth } from "@/server/auth";
import { PAYMENT_METHODS, PAYMENT_MODES, RELATIONS } from "@/server/bookings";
import { conflict, json, notFound } from "@/server/errors";
import { leadToApi, type LeadRow } from "@/server/mappers";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { emitLeadUpdated } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { addressInputSchema, dateSchema, genderSchema, parseBody, slotSchema, uuidSchema } from "@/server/validate";
import { UUID } from "../../../_lib";

const schema = z
  .object({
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
    notes: z.string().trim().max(2000).optional(),
  })
  .refine((b) => b.packageId || b.serviceCodes.length > 0, {
    message: "Select a package or at least one service",
    path: ["serviceCodes"],
  });

/**
 * POST /api/admin/leads/[id]/convert
 * 1-click Callback / Rx-Quote Lead -> Booking conversion:
 * provisions/matches customer profile by phone, creates booking (preserving lead Rx attachment),
 * links `leads.converted_booking_id`, sets `leads.status = 'converted'`, and broadcasts updates.
 */
export const POST = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    if (!UUID.test(params.id)) throw notFound("Lead not found");
    const sb = supabaseAdmin();
    const { data: leadRow, error: findErr } = await sb.from("leads").select("*").eq("id", params.id).maybeSingle();
    if (findErr) throw findErr;
    if (!leadRow) throw notFound("Lead not found");
    const lead = leadRow as LeadRow;
    if (lead.converted_booking_id) {
      throw conflict("This callback request has already been converted to a booking", "already_converted");
    }

    const body = await parseBody(req, schema);
    const booking = await createAdminBooking({
      actor: { id: user.id, role: "admin", name: user.name },
      customerPhone: lead.phone,
      customerName: lead.name,
      patient: body.patient,
      address: {
        ...body.address,
        area: body.address.area || lead.area || "",
        pincode: body.address.pincode || lead.pincode || "",
      },
      packageId: body.packageId,
      serviceCodes: body.serviceCodes,
      quotedAmount: body.quotedAmount,
      scheduledDate: body.scheduledDate,
      slot: body.slot,
      paymentMode: body.paymentMode,
      markPaid: body.markPaid,
      paymentMethod: body.paymentMethod,
      nurseId: body.nurseId,
      doctorId: body.doctorId,
      forceOverride: body.forceOverride,
      prescriptionFileId: lead.prescription_file_id ?? null,
      notes: body.notes ?? lead.message,
      leadId: lead.id,
    });

    const { data: updatedLead, error: updErr } = await sb
      .from("leads")
      .update({
        status: "converted",
        converted_booking_id: booking.id,
        assigned_to: lead.assigned_to ?? user.id,
        first_called_at: lead.first_called_at ?? new Date().toISOString(),
      })
      .eq("id", lead.id)
      .select("*")
      .single();
    if (updErr) throw updErr;

    const apiLead = leadToApi(updatedLead as LeadRow);
    await emitLeadUpdated(apiLead);
    return json({ booking: maskBookingForAdmin(booking), lead: apiLead }, 201);
  },
  { roles: ["admin"] },
);
