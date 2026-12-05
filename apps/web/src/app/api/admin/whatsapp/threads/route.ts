import { z } from "zod";
import type { AdminWhatsAppThreadDto } from "@/lib/camp-types";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuery } from "@/server/validate";
import { isWhatsAppSandboxMode } from "@/server/whatsapp";

const querySchema = z.object({
  filter: z.enum(["all", "unread", "camp", "open24h"]).optional().default("all"),
  q: z.string().trim().max(100).optional(),
  campId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(80),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

interface RpcThreadsPayload {
  totalThreads: number;
  totalUnread: number;
  threads: AdminWhatsAppThreadDto[];
}

/**
 * GET /api/admin/whatsapp/threads
 * Calls `public.admin_whatsapp_inbox_threads` RPC and supports filter tabs (`all | unread | camp | open24h`).
 */
export const GET = withAuth(
  async (req) => {
    const { filter, q, campId, limit, offset } = parseQuery(req, querySchema);

    const { data, error } = await supabaseAdmin().rpc("admin_whatsapp_inbox_threads", {
      p_camp_id: campId ?? null,
      p_search: q || null,
      p_limit: 200,
      p_offset: 0,
    });
    if (error) throw error;

    const payload = (data ?? { totalThreads: 0, totalUnread: 0, threads: [] }) as RpcThreadsPayload;
    const allThreads = Array.isArray(payload.threads) ? payload.threads : [];

    const counts = {
      all: allThreads.length,
      unread: allThreads.filter((t) => t.unreadCount > 0).length,
      camp: allThreads.filter((t) => Boolean(t.campRegistration)).length,
      open24h: allThreads.filter((t) => t.within24hWindow).length,
    };

    const filtered = allThreads.filter((t) => {
      if (filter === "unread") return t.unreadCount > 0;
      if (filter === "camp") return Boolean(t.campRegistration);
      if (filter === "open24h") return t.within24hWindow;
      return true;
    });

    const paged = filtered.slice(offset, offset + limit);

    return json({
      threads: paged,
      totalThreads: filtered.length,
      totalUnread: payload.totalUnread ?? 0,
      counts,
      sandboxMode: isWhatsAppSandboxMode(),
    });
  },
  { roles: ["admin"] },
);
