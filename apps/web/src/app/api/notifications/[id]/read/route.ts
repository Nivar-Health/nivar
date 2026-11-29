import { withAuth } from "@/server/auth";
import { json, notFound } from "@/server/errors";
import { notificationToApi, type NotificationRow } from "@/server/mappers";
import { getUnreadNotificationCounts } from "@/server/notifications";
import { supabaseAdmin } from "@/server/supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const markOneRead = withAuth<{ id: string }>(async (_req, { user, params }) => {
  if (!UUID.test(params.id)) throw notFound("Notification not found");
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin()
    .from("notifications")
    .update({ read_at: now })
    .eq("id", params.id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("Notification not found");

  const counts = await getUnreadNotificationCounts(user.id);
  return json({
    notification: notificationToApi(data as NotificationRow),
    unreadCount: counts.unreadCount,
    statUnreadCount: counts.statUnreadCount,
  });
});

/** PATCH /api/notifications/[id]/read -> { notification, unreadCount, statUnreadCount } */
export const PATCH = markOneRead;
/** POST alias for convenience */
export const POST = markOneRead;
