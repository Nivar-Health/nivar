import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json, notFound } from "@/server/errors";
import { leadToApi, type LeadRow } from "@/server/mappers";
import { emitLeadUpdated } from "@/server/realtime";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, uuidSchema } from "@/server/validate";
import { UUID } from "../../_lib";

const patchSchema = z
  .object({
    status: z.enum(["new", "contacted", "follow_up", "converted", "outside_area", "closed"]).optional(),
    assignedTo: uuidSchema.nullable().optional(),
    internalNotes: z.string().trim().max(2000).optional(),
    area: z.string().trim().max(120).optional(),
    pincode: z.string().trim().max(12).optional(),
    serviceCategory: z.string().trim().max(80).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const GET = withAuth<{ id: string }>(
  async (_req, { params }) => {
    if (!UUID.test(params.id)) throw notFound("Lead not found");
    const { data, error } = await supabaseAdmin().from("leads").select("*").eq("id", params.id).maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Lead not found");
    return json({ lead: leadToApi(data as LeadRow) });
  },
  { roles: ["admin"] },
);

export const PATCH = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    if (!UUID.test(params.id)) throw notFound("Lead not found");
    const body = await parseBody(req, patchSchema);
    const sb = supabaseAdmin();

    const { data: existing, error: findErr } = await sb.from("leads").select("*").eq("id", params.id).maybeSingle();
    if (findErr) throw findErr;
    if (!existing) throw notFound("Lead not found");
    const cur = existing as LeadRow;

    const patch: Record<string, unknown> = {};
    if (body.status !== undefined) {
      patch.status = body.status;
      if (cur.status === "new" && body.status !== "new" && !cur.first_called_at) {
        patch.first_called_at = new Date().toISOString();
      }
    }
    if (body.assignedTo !== undefined) patch.assigned_to = body.assignedTo;
    if (body.internalNotes !== undefined) patch.internal_notes = body.internalNotes;
    if (body.area !== undefined) patch.area = body.area;
    if (body.pincode !== undefined) patch.pincode = body.pincode;
    if (body.serviceCategory !== undefined) patch.service_category = body.serviceCategory;

    const { data: updated, error: updErr } = await sb.from("leads").update(patch).eq("id", params.id).select("*").single();
    if (updErr) throw updErr;

    const lead = leadToApi(updated as LeadRow);
    await Promise.all([
      emitLeadUpdated(lead),
      writeAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "LEAD_UPDATED",
        resourceType: "lead",
        resourceId: lead.id,
        metadata: { prevStatus: cur.status, nextStatus: lead.status },
      }),
    ]);

    return json({ lead });
  },
  { roles: ["admin"] },
);
