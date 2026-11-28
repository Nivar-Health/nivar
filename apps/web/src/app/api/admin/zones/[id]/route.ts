import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";
import { serviceZoneToApi, type ServiceZoneRow } from "@/server/zones";
import { UUID } from "../../_lib";

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    pincodes: z.array(z.string().trim().regex(/^\d{6}$/)).min(1).optional(),
    matchMode: z.enum(["pincode_instant", "radius_or_locality"]).optional(),
    approvedLocalities: z.array(z.string().trim().min(1).max(120)).optional(),
    centerLat: z.number().min(-90).max(90).optional(),
    centerLng: z.number().min(-180).max(180).optional(),
    radiusKm: z.number().min(0.5).max(50).optional(),
    isActive: z.boolean().optional(),
    expressEnabled: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const PATCH = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    if (!UUID.test(params.id)) throw notFound("Service zone not found");
    const b = await parseBody(req, patchSchema);
    const patch: Record<string, unknown> = {};
    if (b.name !== undefined) patch.name = b.name;
    if (b.pincodes !== undefined) patch.pincodes = b.pincodes;
    if (b.matchMode !== undefined) patch.match_mode = b.matchMode;
    if (b.approvedLocalities !== undefined) patch.approved_localities = b.approvedLocalities;
    if (b.centerLat !== undefined) patch.center_lat = b.centerLat;
    if (b.centerLng !== undefined) patch.center_lng = b.centerLng;
    if (b.radiusKm !== undefined) patch.radius_km = b.radiusKm;
    if (b.isActive !== undefined) patch.is_active = b.isActive;
    if (b.expressEnabled !== undefined) patch.express_enabled = b.expressEnabled;
    if (b.sortOrder !== undefined) patch.sort_order = b.sortOrder;

    const { data, error } = await supabaseAdmin().from("service_zones").update(patch).eq("id", params.id).select("*").maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Service zone not found");
    const zone = serviceZoneToApi(data as ServiceZoneRow);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ZONE_UPDATED",
      resourceType: "service_zone",
      resourceId: zone.id,
      metadata: { slug: zone.slug, patch },
    });
    return json({ zone });
  },
  { roles: ["admin"] },
);
