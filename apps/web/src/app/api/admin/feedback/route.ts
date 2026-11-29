import { z } from "zod";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { feedbackToApi, type FeedbackSubmissionRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuery } from "@/server/validate";

const querySchema = z.object({
  status: z.enum(["new", "reviewed", "resolved"]).optional(),
  category: z.string().trim().max(40).optional(),
  source: z.string().trim().max(40).optional(),
  lowScoreOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

/** GET /api/admin/feedback — paginated & filterable feedback triage desk for Admin Ops. */
export const GET = withAuth(
  async (req) => {
    const q = parseQuery(req, querySchema);
    const sb = supabaseAdmin();
    const from = (q.page - 1) * q.limit;
    const to = from + q.limit - 1;

    let query = sb.from("feedback_submissions").select("*", { count: "exact" });
    if (q.status) query = query.eq("status", q.status);
    if (q.category) query = query.eq("category", q.category);
    if (q.source) query = query.eq("source", q.source);
    if (q.lowScoreOnly) query = query.or("rating.lte.3,nps_score.lte.6");
    if (q.search) {
      const term = q.search.replace(/[,%()]/g, "").trim();
      if (term) {
        query = query.or(`comment.ilike.%${term}%,contact_name.ilike.%${term}%,category.ilike.%${term}%`);
      }
    }

    const [listRes, totalRes, newRes, lowNewRes] = await Promise.all([
      query.order("created_at", { ascending: false }).range(from, to),
      sb.from("feedback_submissions").select("id", { count: "exact", head: true }),
      sb.from("feedback_submissions").select("id", { count: "exact", head: true }).eq("status", "new"),
      sb
        .from("feedback_submissions")
        .select("id", { count: "exact", head: true })
        .eq("status", "new")
        .or("rating.lte.3,nps_score.lte.6"),
    ]);

    if (listRes.error) throw listRes.error;

    return json({
      submissions: ((listRes.data ?? []) as FeedbackSubmissionRow[]).map(feedbackToApi),
      total: listRes.count ?? 0,
      page: q.page,
      limit: q.limit,
      counts: {
        total: totalRes.count ?? 0,
        newCount: newRes.count ?? 0,
        lowScoreNewCount: lowNewRes.count ?? 0,
      },
    });
  },
  { roles: ["admin"] },
);
