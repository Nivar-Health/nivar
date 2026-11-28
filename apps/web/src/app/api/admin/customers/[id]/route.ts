import { withAuth } from "@/server/auth";
import { findBookingsPaginated } from "@/server/bookings";
import { json, notFound } from "@/server/errors";
import { patientToApi, profileToUser, type PatientRow, type ProfileRow } from "@/server/mappers";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { supabaseAdmin } from "@/server/supabase";
import { UUID } from "../../_lib";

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
