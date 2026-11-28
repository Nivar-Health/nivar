import { z } from "zod";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { leadToApi, type LeadRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuery } from "@/server/validate";

const querySchema = z.object({
  status: z.enum(["new", "contacted", "follow_up", "converted", "outside_area", "closed"]).optional(),
  leadType: z.enum(["callback", "rx_quote", "waitlist", "nri"]).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

/** GET /api/admin/leads — paginated, filterable callbacks & Rx-quote CRM desk. */
export const GET = withAuth(
  async (req) => {
    const { status, leadType, search, page, limit } = parseQuery(req, querySchema);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let q = supabaseAdmin().from("leads").select("*", { count: "exact" });
    if (status) q = q.eq("status", status);
    if (leadType) q = q.eq("lead_type", leadType);
    if (search) {
      const term = search.replace(/[,%()]/g, "").trim();
      if (term) q = q.or(`name.ilike.%${term}%,phone.ilike.%${term}%,city.ilike.%${term}%,area.ilike.%${term}%,message.ilike.%${term}%`);
    }

    const { data, count, error } = await q.order("created_at", { ascending: false }).range(from, to);
    if (error) throw error;
    const leads = ((data ?? []) as LeadRow[]).map(leadToApi);
    return json({ leads, total: count ?? leads.length, page, limit });
  },
  { roles: ["admin"] },
);
