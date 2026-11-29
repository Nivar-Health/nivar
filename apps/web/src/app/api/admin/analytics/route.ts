import { z } from "zod";
import type { AdminAnalyticsResponse, AnalyticsRange } from "@/lib/types";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { todayIST } from "@/server/time";
import { parseQuery } from "@/server/validate";

const RANGE_DAYS: Record<AnalyticsRange, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

const querySchema = z.object({
  range: z.enum(["7d", "30d", "90d"]).optional().default("30d"),
});

/**
 * GET /api/admin/analytics?range=7d|30d|90d
 * Calls service-role SQL RPC `public.admin_analytics_summary(p_days, p_today)`
 * (zero PostgREST 1,000-row cap, zero PHI exposed).
 */
export const GET = withAuth(
  async (req) => {
    const { range } = parseQuery(req, querySchema);
    const days = RANGE_DAYS[range];
    const today = todayIST();

    const { data, error } = await supabaseAdmin().rpc("admin_analytics_summary", {
      p_days: days,
      p_today: today,
    });
    if (error) throw error;

    const payload: AdminAnalyticsResponse = {
      ...(data as Omit<AdminAnalyticsResponse, "range" | "generatedAt">),
      range,
      generatedAt: new Date().toISOString(),
    };
    return json(payload);
  },
  { roles: ["admin"] },
);
