import { withAuth } from "@/server/auth";
import { normalizePhone10, type CampRegistrationRow } from "@/server/camp-service";
import { json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { hydratePatientCampRegistrations } from "../_lib";

/**
 * GET /api/camp/my-registrations
 * Claims any guest/walk-in camp registrations matching the signed-in customer's verified phone,
 * then returns all of their hydrated patient-safe Digital Camp Passes (newest first).
 */
export const GET = withAuth(
  async (_req, { user }) => {
    const sb = supabaseAdmin();

    // Auto-link any guest pre-registrations or canopy walk-ins made with this customer's phone
    await sb.rpc("claim_camp_registrations_for_user", { p_user_id: user.id });

    const phone10 = normalizePhone10(user.phone);
    const filters = [
      `account_user_id.eq.${user.id}`,
      ...(phone10 ? [`phone.eq.${phone10}`] : []),
    ].join(",");

    const { data, error } = await sb
      .from("camp_registrations")
      .select("*")
      .or(filters)
      .order("created_at", { ascending: false });

    if (error) throw error;

    const rows = (data ?? []) as unknown as CampRegistrationRow[];
    const registrations = await hydratePatientCampRegistrations(rows);

    return json({ registrations });
  },
  { roles: ["customer"] },
);
