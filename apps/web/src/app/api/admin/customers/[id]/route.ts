import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { findBookingsPaginated } from "@/server/bookings";
import { badRequest, conflict, forbidden, json, notFound } from "@/server/errors";
import { patientToApi, profileToUser, type PatientRow, type ProfileRow } from "@/server/mappers";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { supabaseAdmin } from "@/server/supabase";
import { normalizePhone, parseBody } from "@/server/validate";
import { UUID } from "../../_lib";

const patchCustomerSchema = z
  .object({
    phone: z.string().trim().max(20).nullable().optional(),
    name: z.string().trim().min(1, "Enter customer's full name").max(80).optional(),
    email: z.string().trim().email("Enter a valid email address").max(160).or(z.literal("")).nullable().optional(),
    reason: z.string().trim().max(300).optional().default(""),
  })
  .strict();

/**
 * GET /api/admin/customers/[id]
 * Customer detail profile, family members, operational booking history (Tier 1 PHI masked), and spend summary.
 */
export const GET = withAuth<{ id: string }>(
  async (_req, { params }) => {
    if (!UUID.test(params.id)) throw notFound("Customer not found");
    const sb = supabaseAdmin();

    const [profileRes, patientsRes, bookingsRes, summaryRes] = await Promise.all([
      sb.from("profiles").select("*").eq("id", params.id).eq("role", "customer").maybeSingle(),
      sb.from("patients").select("*").eq("account_user_id", params.id).order("created_at", { ascending: true }),
      findBookingsPaginated({ customerId: params.id, limit: 100 }),
      sb.rpc("customer_booking_summaries", { p_customer_ids: [params.id] }),
    ]);

    if (profileRes.error) throw profileRes.error;
    if (!profileRes.data) throw notFound("Customer not found");

    const summaryRow = ((summaryRes.data ?? []) as Array<{
      booking_count: number;
      lifetime_spend: number;
      last_booking_at: string | null;
    }>)[0];

    return json({
      customer: profileToUser(profileRes.data as ProfileRow),
      patients: ((patientsRes.data ?? []) as PatientRow[]).map((p) => {
        const mapped = patientToApi(p);
        // Keep customer profile non-PHI for admin ops view
        return {
          id: mapped.id,
          fullName: mapped.fullName,
          age: mapped.age,
          gender: mapped.gender,
          relation: mapped.relation,
          phone: mapped.phone,
          abhaNumber: mapped.abhaNumber,
        };
      }),
      bookings: bookingsRes.bookings.map((b) => maskBookingForAdmin(b)),
      summary: {
        bookingCount: Number(summaryRow?.booking_count) || 0,
        lifetimeSpend: Number(summaryRow?.lifetime_spend) || 0,
        lastBookingAt: summaryRow?.last_booking_at ?? null,
      },
    });
  },
  { roles: ["admin"] },
);

/**
 * PATCH /api/admin/customers/[id] (ADMIN ONLY)
 * Lets admin edit a customer's mobile number (and optionally name/email) with uniqueness checks
 * and field-by-field audit logging.
 */
export const PATCH = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    if (!UUID.test(params.id)) throw notFound("Customer not found");
    const body = await parseBody(req, patchCustomerSchema);
    const sb = supabaseAdmin();

    const { data: beforeData, error: loadErr } = await sb
      .from("profiles")
      .select("*")
      .eq("id", params.id)
      .eq("role", "customer")
      .maybeSingle();
    if (loadErr) throw loadErr;
    if (!beforeData) throw notFound("Customer not found");
    const before = beforeData as ProfileRow;

    const patch: Record<string, unknown> = {};
    const changed: Record<string, { from: unknown; to: unknown }> = {};

    if (body.phone !== undefined) {
      const nextPhone = body.phone === null || body.phone === "" ? null : normalizePhone(body.phone);
      if (body.phone !== null && body.phone !== "" && !nextPhone) {
        throw badRequest("Enter a valid 10-digit Indian mobile number.", "validation_error");
      }
      if (nextPhone && nextPhone !== before.phone) {
        const { data: phoneOwner, error: ownerErr } = await sb
          .from("profiles")
          .select("id, role")
          .eq("phone", nextPhone)
          .neq("id", before.id)
          .maybeSingle();
        if (ownerErr) throw ownerErr;
        if (phoneOwner) {
          if (phoneOwner.role !== "customer") {
            throw forbidden("This mobile number belongs to a Nivar staff account.", "staff_account");
          }
          throw conflict("Another customer account already uses this mobile number.", "phone_in_use");
        }
      }
      if ((nextPhone ?? null) !== (before.phone ?? null)) {
        patch.phone = nextPhone;
        changed.phone = { from: before.phone ?? null, to: nextPhone };
      }
    }

    if (body.name !== undefined && body.name !== before.name) {
      patch.name = body.name;
      changed.name = { from: before.name, to: body.name };
    }

    if (body.email !== undefined) {
      const nextEmail = body.email ? body.email.trim().toLowerCase() : null;
      if (nextEmail && nextEmail !== before.email?.toLowerCase()) {
        const { data: emailOwner, error: emailErr } = await sb
          .from("profiles")
          .select("id")
          .eq("email", nextEmail)
          .neq("id", before.id)
          .maybeSingle();
        if (emailErr) throw emailErr;
        if (emailOwner) {
          throw conflict("Another account already uses this email address.", "email_in_use");
        }
      }
      if ((nextEmail ?? null) !== (before.email ?? null)) {
        patch.email = nextEmail;
        changed.email = { from: before.email ?? null, to: nextEmail };
      }
    }

    if (Object.keys(patch).length === 0) {
      return json({ customer: profileToUser(before), changedFields: [] });
    }

    const { data: updated, error: updErr } = await sb
      .from("profiles")
      .update(patch)
      .eq("id", before.id)
      .select("*")
      .single();
    if (updErr) {
      if (updErr.code === "23505") {
        throw conflict("That mobile number or email is already in use by another account.", "duplicate_contact");
      }
      throw updErr;
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ADMIN_CUSTOMER_UPDATED",
      resourceType: "profile",
      resourceId: before.id,
      reason: body.reason.trim() || undefined,
      metadata: {
        fields: Object.keys(changed),
        changed,
      },
    });

    return json({
      customer: profileToUser(updated as ProfileRow),
      changedFields: Object.keys(changed),
    });
  },
  { roles: ["admin"] },
);
