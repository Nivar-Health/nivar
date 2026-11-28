import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, uuidSchema } from "@/server/validate";
import { serviceZoneToApi, type ServiceZoneRow } from "@/server/zones";
import { rethrowDuplicate } from "../_lib";

const zoneCreateSchema = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+$/).max(80),
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80).optional().default("Bengaluru"),
  pincodes: z.array(z.string().trim().regex(/^\d{6}$/)).min(1),
  matchMode: z.enum(["pincode_instant", "radius_or_locality"]).optional().default("pincode_instant"),
  approvedLocalities: z.array(z.string().trim().min(1).max(120)).optional().default([]),
  centerLat: z.number().min(-90).max(90),
  centerLng: z.number().min(-180).max(180),
  radiusKm: z.number().min(0.5).max(50).optional().default(3.5),
  isActive: z.boolean().optional().default(false),
  expressEnabled: z.boolean().optional().default(false),
  sortOrder: z.number().int().optional().default(50),
});

const zonePatchSchema = z.object({
  id: uuidSchema,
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
});

export const GET = withAuth(
  async () => {
    const { data, error } = await supabaseAdmin()
      .from("service_zones")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    return json({ zones: ((data ?? []) as ServiceZoneRow[]).map(serviceZoneToApi) });
  },
  { roles: ["admin"] },
);

export const POST = withAuth(
  async (req, { user }) => {
    const b = await parseBody(req, zoneCreateSchema);
    const { data, error } = await supabaseAdmin()
      .from("service_zones")
      .insert({
        slug: b.slug,
        name: b.name,
        city: b.city,
        pincodes: b.pincodes,
        match_mode: b.matchMode,
        approved_localities: b.approvedLocalities,
        center_lat: b.centerLat,
        center_lng: b.centerLng,
        radius_km: b.radiusKm,
        is_active: b.isActive,
        express_enabled: b.expressEnabled,
        sort_order: b.sortOrder,
      })
      .select("*")
      .single();
    if (error) rethrowDuplicate(error, "slug");
    const zone = serviceZoneToApi(data as ServiceZoneRow);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ZONE_CREATED",
      resourceType: "service_zone",
      resourceId: zone.id,
      metadata: { slug: zone.slug, isActive: zone.isActive },
    });
    return json({ zone }, 201);
  },
  { roles: ["admin"] },
);

export const PATCH = withAuth(
  async (req, { user }) => {
    const { id, ...b } = await parseBody(req, zonePatchSchema);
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

    const { data, error } = await supabaseAdmin().from("service_zones").update(patch).eq("id", id).select("*").maybeSingle();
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
