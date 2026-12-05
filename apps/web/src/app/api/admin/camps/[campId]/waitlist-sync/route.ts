import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { syncWaitlistLeadForCampRegistration } from "@/server/camp-service";
import { badRequest, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/camps/[campId]/waitlist-sync
 * Idempotently syncs all camp residents who opted into `wants_home_visit_launch_notify`
 * into `public.leads` (`lead_type = 'waitlist'`).
 */
export const POST = withAuth<{ campId: string }>(
  async (_req, { user, params }) => {
    if (!UUID_RE.test(params.campId)) {
      throw badRequest("Invalid camp ID.", "invalid_id");
    }

    const sb = supabaseAdmin();
    const { data: campRow, error: campErr } = await sb
      .from("camps")
      .select("id, slug, title, society:camp_societies(name, locality, city, pincode)")
      .eq("id", params.campId)
      .maybeSingle();
    if (campErr) throw campErr;
    if (!campRow) throw notFound("Camp not found");

    const socRaw = (campRow as {
      society?: { name: string; locality: string; city: string; pincode: string } | Array<{ name: string; locality: string; city: string; pincode: string }>;
    }).society;
    const society = Array.isArray(socRaw) ? socRaw[0] : socRaw;

    const { data: regs, error: regErr } = await sb
      .from("camp_registrations")
      .select("id, patient_name, phone, email, tower_block, flat_number, home_visit_interests")
      .eq("camp_id", params.campId)
      .eq("wants_home_visit_launch_notify", true)
      .neq("status", "cancelled");
    if (regErr) throw regErr;

    const optedIn = (regs ?? []) as Array<{
      id: string;
      patient_name: string;
      phone: string;
      email: string | null;
      tower_block: string;
      flat_number: string;
      home_visit_interests: string[] | null;
    }>;

    let synced = 0;
    let alreadySynced = 0;
    let failed = 0;

    for (const r of optedIn) {
      const res = await syncWaitlistLeadForCampRegistration({
        campId: params.campId,
        registrationId: r.id,
        patientName: r.patient_name,
        phone: r.phone,
        email: r.email,
        societyName: society?.name || "Salarpuria Sanctity",
        locality: society?.locality || "",
        city: society?.city || "Bengaluru",
        pincode: society?.pincode || "",
        towerBlock: r.tower_block || "",
        flatNumber: r.flat_number || "",
        interests: Array.isArray(r.home_visit_interests) ? r.home_visit_interests : [],
      });
      if (res.created) synced += 1;
      else if (res.leadId) alreadySynced += 1;
      else failed += 1;
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_WAITLIST_SYNCED",
      resourceType: "camp",
      resourceId: params.campId,
      metadata: {
        synced,
        alreadySynced,
        failed,
        totalOptedIn: optedIn.length,
      },
    });

    return json({
      ok: true,
      synced,
      alreadySynced,
      failed,
      totalOptedIn: optedIn.length,
    });
  },
  { roles: ["admin"] },
);
