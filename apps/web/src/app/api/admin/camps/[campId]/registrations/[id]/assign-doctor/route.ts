import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import {
  validateSafeMeetUrl,
  type CampRegistrationRow,
  type CampRow,
} from "@/server/camp-service";
import { badRequest, conflict, json, notFound } from "@/server/errors";
import { notifyUsers } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const assignDoctorSchema = z
  .object({
    doctorId: z.string().uuid("Select a valid doctor").nullable().optional(),
    consultMeetUrl: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

/**
 * PATCH /api/admin/camps/[campId]/registrations/[id]/assign-doctor (ADMIN ONLY)
 * Assigns or reassigns a doctor to a health camp resident and optionally sets
 * a custom Google Meet live consultation URL for that resident.
 */
export const PATCH = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

    const body = await parseBody(req, assignDoctorSchema);
    if (body.doctorId === undefined && body.consultMeetUrl === undefined) {
      throw badRequest("Specify a doctor or Google Meet link to update.", "no_changes");
    }

    const sb = supabaseAdmin();
    const [{ data: campData }, { data: regData }] = await Promise.all([
      sb.from("camps").select("*").eq("id", params.campId).maybeSingle(),
      sb
        .from("camp_registrations")
        .select("*")
        .eq("id", params.id)
        .eq("camp_id", params.campId)
        .maybeSingle(),
    ]);
    if (!campData || !regData) throw notFound("Camp registration not found");

    const camp = campData as CampRow;
    const reg = regData as CampRegistrationRow;
    if (reg.status === "cancelled") {
      throw conflict("Cannot assign a doctor to a cancelled registration.", "invalid_state");
    }

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      version: (reg.version ?? 1) + 1,
    };

    let assignedDoctorName: string | null = null;
    if (body.doctorId !== undefined) {
      if (body.doctorId === null) {
        patch.assigned_doctor_id = null;
        patch.assigned_doctor_at = null;
        patch.assigned_doctor_by = null;
      } else {
        const { data: docData, error: docErr } = await sb
          .from("profiles")
          .select("id, name, role, is_active")
          .eq("id", body.doctorId)
          .maybeSingle();
        if (docErr) throw docErr;
        const doc = docData as { id: string; name: string; role: string; is_active: boolean } | null;
        if (!doc || doc.role !== "doctor" || doc.is_active === false) {
          throw badRequest("Selected user is not an active doctor.", "invalid_doctor");
        }
        patch.assigned_doctor_id = doc.id;
        patch.assigned_doctor_at = nowIso;
        patch.assigned_doctor_by = user.id;
        assignedDoctorName = doc.name;
      }
    } else if (reg.assigned_doctor_id) {
      const { data: existingDoc } = await sb
        .from("profiles")
        .select("name")
        .eq("id", reg.assigned_doctor_id)
        .maybeSingle();
      assignedDoctorName = (existingDoc as { name?: string } | null)?.name ?? null;
    }

    let nextMeetUrl: string | null = reg.consult_meet_url ?? null;
    if (body.consultMeetUrl !== undefined) {
      nextMeetUrl = validateSafeMeetUrl(body.consultMeetUrl);
      patch.consult_meet_url = nextMeetUrl;
    }

    const { error: updErr } = await sb
      .from("camp_registrations")
      .update(patch)
      .eq("id", reg.id);
    if (updErr) throw updErr;

    const finalDoctorId =
      body.doctorId !== undefined ? body.doctorId : (reg.assigned_doctor_id ?? null);
    const effectiveMeetUrl = nextMeetUrl ?? camp.default_meet_url ?? null;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_DOCTOR_ASSIGNED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: camp.id,
        bookingCode: reg.booking_code,
        previousDoctorId: reg.assigned_doctor_id ?? null,
        assignedDoctorId: finalDoctorId,
        assignedDoctorName,
        consultMeetUrl: nextMeetUrl,
      },
    });

    if (finalDoctorId && finalDoctorId !== reg.assigned_doctor_id) {
      void notifyUsers([finalDoctorId], {
        title: "Health camp patient assigned",
        body: `${reg.patient_name} (${reg.booking_code}) has been assigned to you for camp consultation & e-Rx.`,
        category: "camp",
        href: "/doctor/camp",
        metadata: { campId: camp.id, registrationId: reg.id, bookingCode: reg.booking_code },
      }).catch(() => {});
    }

    void emitCampUpdated({
      campId: camp.id,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: reg.status,
      accountUserId: reg.account_user_id,
      reason: "doctor_assigned",
    });

    return json({
      registrationId: reg.id,
      assignedDoctorId: finalDoctorId,
      assignedDoctorName,
      consultMeetUrl: effectiveMeetUrl,
      customMeetUrl: nextMeetUrl,
    });
  },
  { roles: ["admin"] },
);
