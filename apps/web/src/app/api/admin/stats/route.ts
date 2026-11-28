import type { AdminStats } from "@/lib/types";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { todayIST } from "@/server/time";

function previousMonthBounds(today: string): { monthStart: string; prevMonthStart: string; prevMonthEnd: string } {
  const [y, m, d] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthStart = `${y}-${pad(m)}-01`;
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const prevMonthDays = new Date(Date.UTC(prevY, prevM, 0)).getUTCDate();
  const prevMonthStart = `${prevY}-${pad(prevM)}-01`;
  const prevMonthEnd = `${prevY}-${pad(prevM)}-${pad(Math.min(d, prevMonthDays))}`;
  return { monthStart, prevMonthStart, prevMonthEnd };
}

/**
 * GET /api/admin/stats (Bug #3 Fix)
 * Uses Postgres `admin_dashboard_stats` SQL RPC to eliminate PostgREST 1,000-row truncation.
 */
export const GET = withAuth(
  async () => {
    const today = todayIST();
    const { monthStart, prevMonthStart, prevMonthEnd } = previousMonthBounds(today);

    const { data, error } = await supabaseAdmin().rpc("admin_dashboard_stats", {
      p_today: today,
      p_month_start: monthStart,
      p_prev_month_start: prevMonthStart,
      p_prev_month_end: prevMonthEnd,
    });
    if (error) throw error;
    return json(data as AdminStats);
  },
  { roles: ["admin"] },
);
