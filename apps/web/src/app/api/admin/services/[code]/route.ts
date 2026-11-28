import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json, notFound } from "@/server/errors";
import { serviceToApi, type ServiceRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const schema = z
  .object({
    price: z.number().min(0).optional(),
    description: z.string().trim().max(2000).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    shortName: z.string().trim().min(1).max(40).optional(),
    durationMin: z.number().int().min(1).max(240).optional(),
    category: z.enum(["vital", "diagnostic", "nursing", "lab", "consult"]).optional(),
    pricingMode: z.enum(["fixed", "quote_required"]).optional(),
    requiresRx: z.boolean().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const PATCH = withAuth<{ code: string }>(
  async (req, { user, params }) => {
    const body = await parseBody(req, schema);
    const patch: Record<string, unknown> = {};
    if (body.price !== undefined) patch.price = body.price;
    if (body.description !== undefined) patch.description = body.description;
    if (body.name !== undefined) patch.name = body.name;
    if (body.shortName !== undefined) patch.short_name = body.shortName;
    if (body.durationMin !== undefined) patch.duration_min = body.durationMin;
    if (body.category !== undefined) patch.category = body.category;
    if (body.pricingMode !== undefined) patch.pricing_mode = body.pricingMode;
    if (body.requiresRx !== undefined) patch.requires_rx = body.requiresRx;
    if (body.isActive !== undefined) patch.is_active = body.isActive;
    if (body.sortOrder !== undefined) patch.sort_order = body.sortOrder;

    const code = String(params.code).toUpperCase();
    const { data, error } = await supabaseAdmin()
      .from("services")
      .update(patch)
      .eq("code", code)
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Service not found");

    const service = serviceToApi(data as ServiceRow);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "SERVICE_UPDATED",
      resourceType: "service",
      resourceId: service.code,
      metadata: { patch },
    });
    return json({ service });
  },
  { roles: ["admin"] },
);
