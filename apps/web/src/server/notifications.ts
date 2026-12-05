import "server-only";
import { inferNotificationHref, inferNotificationPriority } from "@/lib/notifications";
import { realtimeBroadcastHeaders } from "@/lib/supabase-keys";
import type { AppNotification, NotificationCategory, NotificationPriority, Role } from "@/lib/types";
import { notificationToApi, type NotificationRow } from "./mappers";
import { SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL, supabaseAdmin } from "./supabase";

export interface NotificationCreateInput {
  title: string;
  body?: string;
  priority?: NotificationPriority;
  category?: NotificationCategory | string;
  href?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  campRegistrationId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface RealtimeBroadcastMessage {
  topic: string;
  event: string;
  payload: unknown;
  private?: boolean;
}

/**
 * Best-effort server-side publisher to Supabase Realtime private broadcast channels.
 * Never throws so Realtime hiccups never fail clinical or messaging API requests.
 */
export async function broadcastRealtimeMessages(messages: RealtimeBroadcastMessage[]): Promise<void> {
  if (!messages.length) return;
  try {
    const res = await fetch(`${SUPABASE_URL()}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: realtimeBroadcastHeaders(SUPABASE_SERVICE_ROLE_KEY()),
      body: JSON.stringify({
        messages: messages.map((m) => ({
          topic: m.topic,
          event: m.event,
          payload: m.payload,
          private: m.private ?? true,
        })),
      }),
    });
    if (!res.ok) {
      console.error("[notifications] Realtime broadcast failed:", res.status);
    }
  } catch (err) {
    console.error("[notifications] Realtime broadcast error:", err);
  }
}

interface AdminCache {
  ids: string[];
  expiresAt: number;
}

let adminCache: AdminCache | null = null;
const ADMIN_CACHE_TTL_MS = 60_000;

async function getActiveAdminIds(): Promise<string[]> {
  if (adminCache && adminCache.expiresAt > Date.now()) return adminCache.ids;
  const { data, error } = await supabaseAdmin()
    .from("profiles")
    .select("id")
    .eq("role", "admin")
    .eq("is_active", true);
  if (error) {
    console.error("[notifications] Failed to load admin ids:", error.message);
    return adminCache?.ids ?? [];
  }
  const ids = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
  adminCache = { ids, expiresAt: Date.now() + ADMIN_CACHE_TTL_MS };
  return ids;
}

async function broadcastNotificationCreated(rows: AppNotification[]): Promise<void> {
  if (!rows.length) return;
  await broadcastRealtimeMessages(
    rows.map((notification) => ({
      topic: `user:${notification.userId}`,
      event: "notification:created",
      payload: { notification },
      private: true,
    })),
  );
}

/**
 * Persist notifications for specific user IDs into `public.notifications`
 * and broadcast `notification:created` to each recipient's private `user:<uid>` channel.
 * Best-effort: never fails the primary clinical/booking operation.
 */
export async function createNotificationsForUsers(
  userIds: Array<string | null | undefined>,
  input: NotificationCreateInput,
): Promise<AppNotification[]> {
  const uniqueIds = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (!uniqueIds.length) return [];

  try {
    const sb = supabaseAdmin();
    const { data: profiles } = await sb
      .from("profiles")
      .select("id, role")
      .in("id", uniqueIds);

    const roleMap = new Map<string, Role>();
    for (const p of (profiles ?? []) as Array<{ id: string; role: Role }>) {
      roleMap.set(p.id, p.role);
    }

    const priority = inferNotificationPriority(input);
    const category = input.category ?? "booking";

    const rowsToInsert = uniqueIds
      .filter((id) => roleMap.has(id))
      .map((userId) => {
        const role = roleMap.get(userId) ?? "customer";
        const href =
          input.href !== undefined
            ? input.href
            : inferNotificationHref(role, {
                bookingId: input.bookingId,
                leadId: input.leadId,
                campRegistrationId: input.campRegistrationId,
                category,
              });
        return {
          user_id: userId,
          role,
          priority,
          category,
          title: input.title.slice(0, 200),
          body: (input.body ?? "").slice(0, 600),
          href,
          booking_id: input.bookingId ?? null,
          lead_id: input.leadId ?? null,
          camp_registration_id: input.campRegistrationId ?? null,
          metadata: input.metadata ?? {},
        };
      });

    if (!rowsToInsert.length) return [];

    let { data, error } = await sb.from("notifications").insert(rowsToInsert).select("*");
    if (error && input.campRegistrationId) {
      // Fallback if camp_registration_id column not yet migrated in a legacy test DB
      const fallbackRows = rowsToInsert.map(({ camp_registration_id: _c, ...rest }) => {
        void _c;
        return rest;
      });
      ({ data, error } = await sb.from("notifications").insert(fallbackRows).select("*"));
    }
    if (error) {
      console.error("[notifications] Insert failed:", error.message);
      return [];
    }

    const created = ((data ?? []) as NotificationRow[]).map(notificationToApi);
    await broadcastNotificationCreated(created);
    return created;
  } catch (err) {
    console.error("[notifications] createNotificationsForUsers error:", err);
    return [];
  }
}

/**
 * Persist Tier-1 Non-PHI operational notifications for all active Admin Ops users
 * (independent per-admin `read_at` state) and broadcast `notification:created` to each `user:<adminId>`.
 */
export async function createNotificationsForAdmins(
  input: NotificationCreateInput,
): Promise<AppNotification[]> {
  try {
    const adminIds = await getActiveAdminIds();
    if (!adminIds.length) return [];

    const priority = inferNotificationPriority(input);
    const category = input.category ?? (input.leadId ? "lead" : "booking");
    const href =
      input.href !== undefined
        ? input.href
        : inferNotificationHref("admin", {
            bookingId: input.bookingId,
            leadId: input.leadId,
            campRegistrationId: input.campRegistrationId,
            category,
          });

    const rowsToInsert = adminIds.map((userId) => ({
      user_id: userId,
      role: "admin",
      priority,
      category,
      title: input.title.slice(0, 200),
      body: (input.body ?? "").slice(0, 600),
      href,
      booking_id: input.bookingId ?? null,
      lead_id: input.leadId ?? null,
      camp_registration_id: input.campRegistrationId ?? null,
      metadata: input.metadata ?? {},
    }));

    let { data, error } = await supabaseAdmin().from("notifications").insert(rowsToInsert).select("*");
    if (error && input.campRegistrationId) {
      const fallbackRows = rowsToInsert.map(({ camp_registration_id: _c, ...rest }) => {
        void _c;
        return rest;
      });
      ({ data, error } = await supabaseAdmin().from("notifications").insert(fallbackRows).select("*"));
    }
    if (error) {
      console.error("[notifications] Admin insert failed:", error.message);
      return [];
    }

    const created = ((data ?? []) as NotificationRow[]).map(notificationToApi);
    await broadcastNotificationCreated(created);
    return created;
  } catch (err) {
    console.error("[notifications] createNotificationsForAdmins error:", err);
    return [];
  }
}

/** Exact unread notification counts for a user (total unread + STAT critical unread). */
export async function getUnreadNotificationCounts(
  userId: string,
): Promise<{ unreadCount: number; statUnreadCount: number }> {
  const sb = supabaseAdmin();
  const [totalRes, statRes] = await Promise.all([
    sb.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", userId).is("read_at", null),
    sb
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("priority", "stat")
      .is("read_at", null),
  ]);
  return {
    unreadCount: totalRes.count ?? 0,
    statUnreadCount: statRes.count ?? 0,
  };
}
