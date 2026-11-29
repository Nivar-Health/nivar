import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { fireLifecycleEmail } from "@/server/email";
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

    const sb = supabaseAdmin();
    const { data: before } = await sb.from("service_zones").select("is_active").eq("id", params.id).maybeSingle();
    const { data, error } = await sb.from("service_zones").update(patch).eq("id", params.id).select("*").maybeSingle();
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

    // If a waitlist zone just launched (is_active: false -> true), notify waiting leads in its pincodes!
    if (before && before.is_active === false && zone.isActive && zone.pincodes.length) {
      void (async () => {
        try {
          const { data: waiting } = await sb
            .from("leads")
            .select("id, name, email, pincode")
            .eq("lead_type", "waitlist")
            .is("waitlist_notified_at", null)
            .in("pincode", zone.pincodes)
            .limit(200);
          const rows = (waiting ?? []) as Array<{ id: string; name: string; email?: string | null; pincode?: string | null }>;
          const nowIso = new Date().toISOString();
          for (const lead of rows) {
            if (lead.email) {
              fireLifecycleEmail({
                templateKey: "waitlist_zone_launched",
                toEmail: lead.email,
                leadId: lead.id,
                idempotencyKey: `email:zone_launch:${zone.id}:${lead.id}`,
                vars: { firstName: lead.name.split(" ")[0] || "there", zoneName: zone.name },
              });
            }
          }
          if (rows.length) {
            await sb
              .from("leads")
              .update({ waitlist_notified_at: nowIso })
              .in("id", rows.map((r) => r.id));
          }
        } catch (err) {
          console.error("[zones] Waitlist launch notification batch failed:", err);
        }
      })();
    }

    return json({ zone });
  },
  { roles: ["admin"] },
);
