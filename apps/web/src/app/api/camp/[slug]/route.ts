import { withOptionalAuth } from "@/server/auth";
import { normalizePhone10, type CampRegistrationRow } from "@/server/camp-service";
import { json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { hydratePatientCampRegistrations, loadPublicCampBySlug } from "../_lib";

/**
 * GET /api/camp/[slug]
 * Returns public camp details, active 30-min slots, active patient-safe catalog items,
 * live `freeCbcRemaining`, and (when signed in) the resident's existing pass for this camp if any.
 */
export const GET = withOptionalAuth<{ slug: string }>(async (_req, { user, params }) => {
  const { campRow, camp, slots, catalog } = await loadPublicCampBySlug(params.slug);

  let existingRegistration = null;
  if (user?.role === "customer") {
    const sb = supabaseAdmin();
    const phone10 = normalizePhone10(user.phone);
    const filters = [
      `account_user_id.eq.${user.id}`,
      ...(phone10 ? [`phone.eq.${phone10}`] : []),
    ].join(",");

    const { data: regData } = await sb
      .from("camp_registrations")
      .select("*")
      .eq("camp_id", campRow.id)
      .neq("status", "cancelled")
      .or(filters)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (regData) {
      const [dto] = await hydratePatientCampRegistrations([regData as unknown as CampRegistrationRow]);
      existingRegistration = dto ?? null;
    }
  }

  return json({
    camp,
    slots,
    catalog,
    freeCbcRemaining: camp.freeCbcRemaining,
    existingRegistration,
  });
});
