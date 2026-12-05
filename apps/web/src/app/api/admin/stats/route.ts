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
 * GET /api/admin/stats (Bug #3 Fix + Live Camp Check-ins & WhatsApp Unread counters)
 * Uses Postgres `admin_dashboard_stats` SQL RPC to eliminate PostgREST 1,000-row truncation.
 */
export const GET = withAuth(
  async () => {
    const today = todayIST();
    const { monthStart, prevMonthStart, prevMonthEnd } = previousMonthBounds(today);
    const sb = supabaseAdmin();

    const { data, error } = await sb.rpc("admin_dashboard_stats", {
      p_today: today,
      p_month_start: monthStart,
      p_prev_month_start: prevMonthStart,
      p_prev_month_end: prevMonthEnd,
    });
    if (error) throw error;

    // Best-effort live camp & WhatsApp unread pills (gracefully skipped on pre-camp DBs)
    let campOps: {
      campId: string;
      campTitle: string;
      checkedIn: number;
      totalRegistered: number;
      pendingLabPickup: number;
    } | null = null;
    let whatsappUnread = 0;

    try {
      const [campRes, waRes] = await Promise.all([
        sb
          .from("camps")
          .select("id, title")
          .in("status", ["open", "live"])
          .order("is_featured_pilot", { ascending: false })
          .order("camp_date", { ascending: false })
          .limit(1)
          .maybeSingle(),
        sb
          .from("whatsapp_messages")
          .select("id", { count: "exact", head: true })
          .eq("direction", "inbound")
          .is("read_by_admin_at", null),
      ]);

      if (!waRes.error) {
        whatsappUnread = waRes.count ?? 0;
      }

      if (!campRes.error && campRes.data?.id) {
        const campId = campRes.data.id as string;
        const [totalRes, checkedInRes, pendingLabRes] = await Promise.all([
          sb
            .from("camp_registrations")
            .select("id", { count: "exact", head: true })
            .eq("camp_id", campId)
            .neq("status", "cancelled"),
          sb
            .from("camp_registrations")
            .select("id", { count: "exact", head: true })
            .eq("camp_id", campId)
            .not("actual_checkin_at", "is", null),
          sb
            .from("camp_registrations")
            .select("id", { count: "exact", head: true })
            .eq("camp_id", campId)
            .eq("status", "blood_drawn"),
        ]);
        campOps = {
          campId,
          campTitle: campRes.data.title as string,
          totalRegistered: totalRes.count ?? 0,
          checkedIn: checkedInRes.count ?? 0,
          pendingLabPickup: pendingLabRes.count ?? 0,
        };
      }
    } catch {
      // Non-blocking: older DB schemas without camp tables still serve AdminStats cleanly.
    }

    return json({
      ...(data as AdminStats),
      campOps,
      whatsappUnread,
    });
  },
  { roles: ["admin"] },
);
