import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { toAdminLabSampleDto, type CampLabSampleRow } from "@/server/camp-service";
import { conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patchSampleSchema = z.object({
  qxlOrderRef: z.string().trim().max(120).nullable().optional(),
  tubeId: z.string().trim().min(2).max(80).optional(),
  internalNotes: z.string().trim().max(600).optional(),
  sampleStatus: z
    .enum(["drawn", "batched", "dispatched", "received_at_lab", "report_uploaded", "rejected_redraw"])
    .optional(),
});

/**
 * PATCH /api/admin/camps/[campId]/lab-samples/[sampleId] (ADMIN ONLY — INTERNAL QXL OPS)
 * Autosaves QXL external portal order reference, tube barcode corrections, or internal notes.
 */
export const PATCH = withAuth<{ campId: string; sampleId: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.sampleId)) {
      throw notFound("Lab sample not found");
    }

    const body = await parseBody(req, patchSampleSchema);
    const sb = supabaseAdmin();

    const patch: Record<string, unknown> = {};
    if (body.qxlOrderRef !== undefined) patch.qxl_order_ref = body.qxlOrderRef || null;
    if (body.tubeId !== undefined) patch.tube_id = body.tubeId.toUpperCase();
    if (body.internalNotes !== undefined) patch.internal_notes = body.internalNotes;
    if (body.sampleStatus !== undefined) patch.sample_status = body.sampleStatus;

    const { data, error } = await sb
      .from("camp_lab_samples")
      .update(patch)
      .eq("id", params.sampleId)
      .eq("camp_id", params.campId)
      .select("*")
      .maybeSingle();

    if (error) {
      if (error.code === "23505") {
        throw conflict("That tube barcode is already used by another sample in this camp.", "duplicate_tube_id");
      }
      throw error;
    }
    if (!data) throw notFound("Lab sample not found");

    const updated = data as CampLabSampleRow;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_LAB_SAMPLE_UPDATED",
      resourceType: "camp_lab_sample",
      resourceId: updated.id,
      metadata: { campId: params.campId, qxlOrderRef: updated.qxl_order_ref, tubeId: updated.tube_id },
    });

    return json({ sample: toAdminLabSampleDto(updated, null) });
  },
  { roles: ["admin"] },
);
