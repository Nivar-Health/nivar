// Pure notification priority, sorting, grouping, and role-aware deep-link helpers (#1).
// Shared by server/notifications.ts, UI <NotificationBell />, and unit tests.
import type { AppNotification, NotificationCategory, NotificationPriority, Role } from "@/lib/types";

export const PRIORITY_RANK: Record<NotificationPriority, number> = {
  stat: 0,
  action: 1,
  info: 2,
};

/** Extended notification item supporting optional Society Health Camp linkage. */
export type CampAwareNotification = AppNotification & {
  campRegistrationId?: string | null;
};

/** Computes role-aware destination path for a notification when no explicit href is provided. */
export function inferNotificationHref(
  role: Role | string,
  opts: { bookingId?: string | null; leadId?: string | null; campRegistrationId?: string | null; category?: string },
): string | null {
  if (opts.campRegistrationId) {
    switch (role) {
      case "customer":
        return `/app/camp/${opts.campRegistrationId}`;
      case "nurse":
      case "doctor":
        return `/camp-desk?registrationId=${opts.campRegistrationId}`;
      case "admin":
        return `/admin/camp?registrationId=${opts.campRegistrationId}`;
      default:
        return null;
    }
  }
  if (opts.bookingId) {
    switch (role) {
      case "customer":
        return `/app/bookings/${opts.bookingId}`;
      case "nurse":
        return `/nurse/visits/${opts.bookingId}`;
      case "doctor":
        return `/doctor/consults/${opts.bookingId}`;
      case "admin":
        return `/admin/bookings/${opts.bookingId}`;
      default:
        return null;
    }
  }
  if (opts.category === "whatsapp" && role === "admin") {
    return "/admin/whatsapp";
  }
  if (opts.leadId && role === "admin") {
    return "/admin/callbacks?status=new";
  }
  if (opts.category === "feedback" && role === "admin") {
    return "/admin/analytics?tab=feedback";
  }
  return null;
}

/** Infer clinical priority tier from notification metadata / title when callers omit explicit priority. */
export function inferNotificationPriority(input: {
  priority?: NotificationPriority;
  category?: NotificationCategory | string;
  title?: string;
}): NotificationPriority {
  if (input.priority && input.priority in PRIORITY_RANK) return input.priority;
  if (input.category === "clinical_alert") return "stat";
  const t = (input.title ?? "").toLowerCase();
  if (/critical|stat|red flag|hypertensive crisis|hypoxia|emergency/.test(t)) return "stat";
  if (
    input.category === "consult" ||
    input.category === "cue" ||
    input.category === "lead" ||
    input.category === "feedback" ||
    input.category === "whatsapp" ||
    /video call|consult|ready|assigned|new booking|callback|rx quote|cue|bedside|whatsapp|blood draw|slot starts/.test(t)
  ) {
    return "action";
  }
  return "info";
}

/**
 * Sorts notifications clinically:
 *  1. Unread STAT alerts pinned at top (newest first)
 *  2. Unread Action/Info next (priority rank, then newest first)
 *  3. Read notifications below (newest first)
 */
export function sortNotificationsByClinicalPriority(items: AppNotification[]): AppNotification[] {
  return [...items].sort((a, b) => {
    const aUnread = !a.readAt;
    const bUnread = !b.readAt;
    if (aUnread && bUnread) {
      const aStat = a.priority === "stat";
      const bStat = b.priority === "stat";
      if (aStat !== bStat) return aStat ? -1 : 1;
      const pDiff = (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);
      if (pDiff !== 0) return pDiff;
    } else if (aUnread !== bUnread) {
      // Keep unread STAT alerts strictly above read notifications
      if (aUnread && a.priority === "stat") return -1;
      if (bUnread && b.priority === "stat") return 1;
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** Partition notifications into the 3 clinical bell drawer groups. */
export function groupNotifications(items: AppNotification[]): {
  stat: AppNotification[];
  action: AppNotification[];
  info: AppNotification[];
  unreadCount: number;
  statUnreadCount: number;
} {
  const sorted = sortNotificationsByClinicalPriority(items);
  const stat: AppNotification[] = [];
  const action: AppNotification[] = [];
  const info: AppNotification[] = [];
  let unreadCount = 0;
  let statUnreadCount = 0;

  for (const item of sorted) {
    if (!item.readAt) {
      unreadCount += 1;
      if (item.priority === "stat") statUnreadCount += 1;
    }
    if (item.priority === "stat") stat.push(item);
    else if (item.priority === "action") action.push(item);
    else info.push(item);
  }
  return { stat, action, info, unreadCount, statUnreadCount };
}
