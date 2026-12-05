import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import { validateSafeMeetUrl, type CampRow } from "@/server/camp-service";
import { badRequest, json, notFound } from "@/server/errors";
import { notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bulkAssignDoctorSchema = z
  .object({
    doctorId: z.string().uuid("Select a valid doctor"),
    registrationIds: z.array(z.string().uuid()).max(200).optional(),
    assignUnassigned: z.boolean().optional().default(false),
    consultMeetUrl: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

/**
 * POST /api/admin/camps/[campId]/registrations/assign-doctor (ADMIN ONLY)
 * Bulk-assigns a doctor (and optional Google Meet link) either to an explicit list of
 * registrations or to all currently unassigned active residents in the camp.
 */
export const POST = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId)) throw notFound("Health camp not found");

    const body = await parseBody(req, bulkAssignDoctorSchema);
    const ids = [...new Set(body.registrationIds ?? [])];
    if (!body.assignUnassigned && ids.length === 0) {
      throw badRequest(
        "Select at least one resident or choose 'Assign all unassigned'.",
        "no_registrations_selected",
      );
    }

    const sb = supabaseAdmin();
    const [{ data: campData }, { data: docData }] = await Promise.all([
      sb.from("camps").select("*").eq("id", params.campId).maybeSingle(),
      sb
        .from("profiles")
        .select("id, name, role, is_active")
        .eq("id", body.doctorId)
        .maybeSingle(),
    ]);

    if (!campData) throw notFound("Health camp not found");
    const camp = campData as CampRow;
    const doc = docData as { id: string; name: string; role: string; is_active: boolean } | null;
    if (!doc || doc.role !== "doctor" || doc.is_active === false) {
      throw badRequest("Selected user is not an active doctor.", "invalid_doctor");
    }

    const validatedMeetUrl =
      body.consultMeetUrl !== undefined ? validateSafeMeetUrl(body.consultMeetUrl) : undefined;

    let query = sb
      .from("camp_registrations")
      .select("id")
      .eq("camp_id", camp.id)
      .neq("status", "cancelled");

    if (body.assignUnassigned && ids.length === 0) {
      query = query.is("assigned_doctor_id", null);
    } else {
      query = query.in("id", ids);
    }

    const { data: matchingRows, error: matchErr } = await query;
    if (matchErr) throw matchErr;

    const targetIds = ((matchingRows ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (targetIds.length === 0) {
      return json({ updatedCount: 0, doctorId: doc.id, doctorName: doc.name });
    }

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      assigned_doctor_id: doc.id,
      assigned_doctor_at: nowIso,
      assigned_doctor_by: user.id,
    };
    if (validatedMeetUrl !== undefined) {
      patch.consult_meet_url = validatedMeetUrl;
    }

    const { error: updErr } = await sb
      .from("camp_registrations")
      .update(patch)
      .in("id", targetIds);
    if (updErr) throw updErr;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_DOCTOR_BULK_ASSIGNED",
      resourceType: "camp",
      resourceId: camp.id,
      metadata: {
        campId: camp.id,
        doctorId: doc.id,
        doctorName: doc.name,
        assignUnassigned: body.assignUnassigned,
        updatedCount: targetIds.length,
        consultMeetUrl: validatedMeetUrl ?? null,
      },
    });

    void notifyUsers([doc.id], {
      title: `${targetIds.length} health camp patient${targetIds.length === 1 ? "" : "s"} assigned`,
      body: `You have been assigned ${targetIds.length} resident${targetIds.length === 1 ? "" : "s"} for ${camp.title}.`,
      category: "camp",
      href: "/doctor/camp",
      metadata: { campId: camp.id, updatedCount: targetIds.length },
    }).catch(() => {});

    void emitCampUpdated({
      campId: camp.id,
      registrationId: targetIds[0],
      reason: "doctor_bulk_assigned",
    });

    return json({
      updatedCount: targetIds.length,
      doctorId: doc.id,
      doctorName: doc.name,
    });
  },
  { roles: ["admin"] },
);
