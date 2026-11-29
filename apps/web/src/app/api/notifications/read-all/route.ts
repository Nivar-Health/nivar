import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

/** POST /api/notifications/read-all -> { ok: true, unreadCount: 0, statUnreadCount: 0 } */
export const POST = withAuth(async (_req, { user }) => {
  const { error } = await supabaseAdmin()
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .is("read_at", null);
  if (error) throw error;

  return json({ ok: true, unreadCount: 0, statUnreadCount: 0 });
});
