import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { profileToUser, type ProfileRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const schema = z.object({
  dutyStatus: z.enum(["available", "on_visit", "in_consult", "on_break", "off_duty"]),
});

/**
 * PATCH /api/me/duty (Bug #4 Fix)
 * Decouples shift duty status from account login (`is_active`) so nurses and doctors
 * can go `off_duty` or `on_break` without getting locked out with 403 `inactive`.
 */
export const PATCH = withAuth(
  async (req, { user }) => {
    const { dutyStatus } = await parseBody(req, schema);
    const { data, error } = await supabaseAdmin()
      .from("profiles")
      .update({ duty_status: dutyStatus })
      .eq("id", user.id)
      .select("*")
      .single();
    if (error) throw error;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "STAFF_DUTY_CHANGED",
      resourceType: "profile",
      resourceId: user.id,
      metadata: { prevDutyStatus: user.dutyStatus, nextDutyStatus: dutyStatus },
    });

    return json({ user: profileToUser(data as ProfileRow) });
  },
  { roles: ["nurse", "doctor", "admin"] },
);
