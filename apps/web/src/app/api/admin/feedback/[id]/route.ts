import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json, notFound } from "@/server/errors";
import { feedbackToApi, type FeedbackSubmissionRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patchSchema = z
  .object({
    status: z.enum(["new", "reviewed", "resolved"]).optional(),
    adminNotes: z.string().trim().max(1500).optional(),
  })
  .refine((v) => v.status !== undefined || v.adminNotes !== undefined, "Nothing to update");

/** PATCH /api/admin/feedback/[id] — triage feedback status & internal notes with audit log. */
export const PATCH = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    if (!UUID.test(params.id)) throw notFound("Feedback submission not found");
    const body = await parseBody(req, patchSchema);
    const patch: Record<string, unknown> = {
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    };
    if (body.status !== undefined) patch.status = body.status;
    if (body.adminNotes !== undefined) patch.admin_notes = body.adminNotes;

    const { data, error } = await supabaseAdmin()
      .from("feedback_submissions")
      .update(patch)
      .eq("id", params.id)
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Feedback submission not found");

    const submission = feedbackToApi(data as FeedbackSubmissionRow);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "FEEDBACK_TRIAGED",
      resourceType: "feedback_submission",
      resourceId: submission.id,
      metadata: { status: submission.status },
    });

    return json({ submission });
  },
  { roles: ["admin"] },
);
