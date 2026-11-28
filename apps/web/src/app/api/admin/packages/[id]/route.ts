import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { badRequest, json, notFound } from "@/server/errors";
import { packageToApi, type PackageRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";
import { UUID, packageFields, packagePatch, rethrowDuplicate, validateServiceCodesAgainstDb } from "../../_lib";

const schema = z.object(packageFields).partial();

export const PATCH = withAuth<{ id: string }>(
  async (req, { user, params }) => {
    if (!UUID.test(params.id)) throw notFound("Package not found");
    const sb = supabaseAdmin();
    const { data: existing, error: loadError } = await sb.from("packages").select("*").eq("id", params.id).maybeSingle();
    if (loadError) throw loadError;
    if (!existing) throw notFound("Package not found");

    const body = await parseBody(req, schema);
    if (body.serviceCodes) {
      body.serviceCodes = await validateServiceCodesAgainstDb(body.serviceCodes);
    }
    const patch = packagePatch(body);
    const merged = { ...(existing as PackageRow), ...patch } as PackageRow;
    if (merged.mrp < merged.price) throw badRequest("MRP must be at least the price", "validation_error");

    if (!Object.keys(patch).length) return json({ package: packageToApi(existing as PackageRow) });
    const { data, error } = await sb.from("packages").update(patch).eq("id", params.id).select("*").single();
    if (error) rethrowDuplicate(error, "slug");
    const pkg = packageToApi(data as PackageRow);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "PACKAGE_UPDATED",
      resourceType: "package",
      resourceId: pkg.id,
      metadata: { patch },
    });
    return json({ package: pkg });
  },
  { roles: ["admin"] },
);
