import { z } from "zod";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { profileToUser, type ProfileRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuery } from "@/server/validate";

const querySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

/**
 * GET /api/admin/customers (Bug #3 Fix)
 * Server-paginated customer directory + SQL-aggregated bookingCount, lifetimeSpend, lastBookingAt.
 */
export const GET = withAuth(
  async (req) => {
    const { search, page, limit } = parseQuery(req, querySchema);
    const sb = supabaseAdmin();
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let q = sb.from("profiles").select("*", { count: "exact" }).eq("role", "customer");
    if (search) {
      const term = search.replace(/[,%()]/g, "").trim();
      if (term) q = q.or(`name.ilike.%${term}%,phone.ilike.%${term}%`);
    }

    const { data: profilesData, count, error } = await q.order("created_at", { ascending: false }).range(from, to);
    if (error) throw error;

    const profiles = (profilesData ?? []) as ProfileRow[];
    const ids = profiles.map((p) => p.id);

    const summaryById: Record<string, { bookingCount: number; lifetimeSpend: number; lastBookingAt: string | null }> = {};
    if (ids.length) {
      const { data: summaries, error: sumErr } = await sb.rpc("customer_booking_summaries", { p_customer_ids: ids });
      if (sumErr) throw sumErr;
      for (const s of (summaries ?? []) as Array<{
        customer_id: string;
        booking_count: number;
        lifetime_spend: number;
        last_booking_at: string | null;
      }>) {
        summaryById[s.customer_id] = {
          bookingCount: Number(s.booking_count) || 0,
          lifetimeSpend: Number(s.lifetime_spend) || 0,
          lastBookingAt: s.last_booking_at ?? null,
        };
      }
    }

    return json({
      customers: profiles.map((c) => ({
        ...profileToUser(c),
        bookingCount: summaryById[c.id]?.bookingCount ?? 0,
        lifetimeSpend: summaryById[c.id]?.lifetimeSpend ?? 0,
        lastBookingAt: summaryById[c.id]?.lastBookingAt ?? null,
      })),
      total: count ?? profiles.length,
      page,
      limit,
    });
  },
  { roles: ["admin"] },
);
