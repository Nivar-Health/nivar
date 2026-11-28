import { z } from "zod";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { auditLogToApi, type AuditLogRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuery, uuidSchema } from "@/server/validate";

const querySchema = z.object({
  action: z.string().trim().max(80).optional(),
  resourceType: z.string().trim().max(60).optional(),
  resourceId: z.string().trim().max(80).optional(),
  actorId: uuidSchema.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

/** GET /api/admin/audit-logs — read-only paginated viewer for append-only DPDP/Ops audit logs. */
export const GET = withAuth(
  async (req) => {
    const { action, resourceType, resourceId, actorId, page, limit } = parseQuery(req, querySchema);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let q = supabaseAdmin().from("audit_logs").select("*", { count: "exact" });
    if (action) q = q.eq("action", action);
    if (resourceType) q = q.eq("resource_type", resourceType);
    if (resourceId) q = q.eq("resource_id", resourceId);
    if (actorId) q = q.eq("actor_id", actorId);

    const { data, count, error } = await q.order("created_at", { ascending: false }).range(from, to);
    if (error) throw error;
    const logs = ((data ?? []) as AuditLogRow[]).map(auditLogToApi);
    return json({ logs, total: count ?? logs.length, page, limit });
  },
  { roles: ["admin"] },
);
