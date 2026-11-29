import { z } from "zod";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { notificationToApi, type NotificationRow } from "@/server/mappers";
import { getUnreadNotificationCounts } from "@/server/notifications";
import { supabaseAdmin } from "@/server/supabase";
import { parseQuery } from "@/server/validate";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
  unreadOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

/** GET /api/notifications?limit=30&unreadOnly=false -> { notifications, unreadCount, statUnreadCount } */
export const GET = withAuth(async (req, { user }) => {
  const { limit, unreadOnly } = parseQuery(req, querySchema);
  const sb = supabaseAdmin();

  let q = sb
    .from("notifications")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (unreadOnly) q = q.is("read_at", null);

  const [{ data, error }, counts] = await Promise.all([q, getUnreadNotificationCounts(user.id)]);
  if (error) throw error;

  return json({
    notifications: ((data ?? []) as NotificationRow[]).map(notificationToApi),
    unreadCount: counts.unreadCount,
    statUnreadCount: counts.statUnreadCount,
  });
});
