"use client";

import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CalendarCheck2,
  CheckCheck,
  ChevronRight,
  CreditCard,
  FileCheck2,
  Info,
  MessageSquare,
  MessageSquareHeart,
  PhoneCall,
  RefreshCw,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { dayLabel, formatDate, formatTime } from "@/lib/format";
import { groupNotifications, inferNotificationHref } from "@/lib/notifications";
import { useNotificationFeed, useSocketEvent } from "@/lib/socket";
import type { AppNotification, NotificationPriority } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  broadcastNotificationSync,
  claimRealtimeAlertId,
  notifyBrowserPushPermissionChange,
  playNotificationChime,
  readBrowserPushPermission,
  readPushOptIn,
  readSoundEnabled,
  subscribeNotificationPrefs,
  subscribeNotificationSync,
  writePushOptIn,
  writeSoundEnabled,
  type BrowserPushPermission,
} from "./notification-sound";

type FilterTab = "all" | "unread" | "urgent";

export interface NotificationBellProps {
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  sideOffset?: number;
  className?: string;
}

// ---------------------------------------------------------------------------
// Client viewport & clock subscriptions (SSR-safe via useSyncExternalStore)
// ---------------------------------------------------------------------------

function subscribeDesktopMedia(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia("(min-width: 768px)");
  mq.addEventListener("change", listener);
  return () => mq.removeEventListener("change", listener);
}

function getIsDesktop(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia("(min-width: 768px)").matches;
}

function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktopMedia, getIsDesktop, () => true);
}

const clockListeners = new Set<() => void>();
let clockInterval: number | null = null;

function subscribeHalfMinuteClock(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  clockListeners.add(listener);
  if (clockInterval === null) {
    clockInterval = window.setInterval(() => {
      clockListeners.forEach((l) => l());
    }, 30_000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockInterval !== null) {
      window.clearInterval(clockInterval);
      clockInterval = null;
    }
  };
}

function getClockBucket(): number {
  return Math.floor(Date.now() / 30_000) * 30_000;
}

function useNowMs(): number {
  return useSyncExternalStore(subscribeHalfMinuteClock, getClockBucket, () => 0);
}

// ---------------------------------------------------------------------------
// Formatting & category visual mapping (color-blind safe: icon + tint + text)
// ---------------------------------------------------------------------------

function formatNotificationTime(iso: string, nowMs: number): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  if (nowMs > 0) {
    const diffMs = nowMs - ts;
    if (diffMs >= -5_000 && diffMs < 45_000) return "Just now";
    if (diffMs >= 45_000 && diffMs < 3_600_000) {
      return `${Math.max(1, Math.floor(diffMs / 60_000))}m ago`;
    }
  }
  const day = dayLabel(iso);
  const time = formatTime(iso);
  if (day === "Today") return `Today ${time}`;
  if (day === "Yesterday") return `Yesterday ${time}`;
  return `${formatDate(iso)}, ${time}`;
}

function NotificationIcon({ item, className }: { item: AppNotification; className?: string }) {
  if (item.priority === "stat" || item.category === "clinical_alert") {
    return <AlertTriangle className={className} />;
  }
  switch (item.category) {
    case "consult":
      return <Video className={className} />;
    case "cue":
      return <MessageSquare className={className} />;
    case "lead":
      return <PhoneCall className={className} />;
    case "payment":
      return <CreditCard className={className} />;
    case "report":
      return <FileCheck2 className={className} />;
    case "feedback":
      return <MessageSquareHeart className={className} />;
    case "booking":
      return <CalendarCheck2 className={className} />;
    default:
      return item.priority === "action" ? (
        <Zap className={className} />
      ) : (
        <Info className={className} />
      );
  }
}

function badgeLabel(count: number): string {
  return count > 99 ? "99+" : String(count);
}

// ---------------------------------------------------------------------------
// Inbox row & group list
// ---------------------------------------------------------------------------

function NotificationRow({
  item,
  nowMs,
  canNavigate,
  onSelect,
}: {
  item: AppNotification;
  nowMs: number;
  canNavigate: boolean;
  onSelect: (item: AppNotification) => void;
}) {
  const unread = !item.readAt;
  const isStat = item.priority === "stat";
  const isAction = item.priority === "action";
  const timeText = formatNotificationTime(item.createdAt, nowMs);

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className={cn(
        "group relative flex w-full items-start gap-3 px-4 py-3 text-left transition-colors outline-none focus-visible:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        isStat && unread
          ? "border-l-[3px] border-l-danger bg-danger-bg/75 hover:bg-danger-bg"
          : isStat
            ? "border-l-[3px] border-l-danger/35 bg-card hover:bg-muted/45"
            : unread
              ? "bg-aqua/45 hover:bg-aqua/75"
              : "bg-card hover:bg-muted/45",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl border",
          isStat
            ? "border-danger/25 bg-danger-bg text-danger"
            : isAction
              ? "border-primary/20 bg-aqua text-primary"
              : "border-border bg-wash text-ink-2",
        )}
      >
        <NotificationIcon item={item} className="size-4" />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {isStat && (
              <span className="inline-flex items-center rounded-full bg-danger px-1.5 py-0.5 text-[10px] leading-none font-semibold tracking-wide text-white uppercase">
                STAT
              </span>
            )}
            <p
              className={cn(
                "text-[13px] leading-snug text-foreground",
                unread ? "font-semibold" : "font-medium text-foreground-2",
              )}
            >
              {item.title}
            </p>
          </div>
          <span className="shrink-0 text-[11px] leading-snug text-muted-foreground tabular-nums">
            {timeText}
          </span>
        </div>

        {item.body && (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.body}
          </p>
        )}
      </div>

      <div className="mt-1 flex shrink-0 items-center gap-1">
        {unread && (
          <span
            aria-label="Unread"
            className={cn(
              "size-2 rounded-full",
              isStat ? "bg-danger" : "bg-primary",
            )}
          />
        )}
        {canNavigate && (
          <ChevronRight
            aria-hidden
            className="size-3.5 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
          />
        )}
      </div>
    </button>
  );
}

function PriorityGroupSection({
  priority,
  title,
  items,
  nowMs,
  role,
  onSelect,
}: {
  priority: NotificationPriority;
  title: string;
  items: AppNotification[];
  nowMs: number;
  role: string;
  onSelect: (item: AppNotification) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <div
        className={cn(
          "sticky top-0 z-10 flex items-center justify-between border-y border-border/70 px-4 py-1.5 text-[11px] font-semibold tracking-wide uppercase backdrop-blur-sm",
          priority === "stat"
            ? "bg-danger-bg/95 text-danger"
            : priority === "action"
              ? "bg-aqua/85 text-primary"
              : "bg-wash/95 text-muted-foreground",
        )}
      >
        <span className="flex items-center gap-1.5">
          {priority === "stat" ? (
            <AlertTriangle className="size-3.5" aria-hidden />
          ) : priority === "action" ? (
            <Zap className="size-3.5" aria-hidden />
          ) : (
            <Bell className="size-3.5" aria-hidden />
          )}
          {title}
        </span>
        <span className="tabular-nums opacity-85">{items.length}</span>
      </div>
      <div className="divide-y divide-border/60">
        {items.map((item) => {
          const target =
            item.href ||
            inferNotificationHref(role, {
              bookingId: item.bookingId,
              leadId: item.leadId,
              category: item.category,
            });
          return (
            <NotificationRow
              key={item.id}
              item={item}
              nowMs={nowMs}
              canNavigate={Boolean(target)}
              onSelect={onSelect}
            />
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

/**
 * Platform-wide Notification Bell & Clinical Inbox (#1).
 * Mounts in Patient (`AppShell`), Staff (`StaffShell`), and Doctor portals.
 * Uses responsive desktop Popover + mobile bottom Sheet with 3-tier clinical
 * priority grouping, sound chime toggle, and opt-in browser push alerts.
 */
export function NotificationBell({
  align = "end",
  side = "bottom",
  sideOffset = 8,
  className,
}: NotificationBellProps) {
  const router = useRouter();
  const instanceId = useId();
  const { user } = useAuth();
  const isDesktop = useIsDesktop();
  const nowMs = useNowMs();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<FilterTab>("all");
  const [markingAll, setMarkingAll] = useState(false);

  const {
    notifications,
    unreadCount,
    statUnreadCount,
    loading,
    error,
    refresh,
    markRead,
    markAllRead,
  } = useNotificationFeed({ limit: 40 });

  const soundEnabled = useSyncExternalStore(
    subscribeNotificationPrefs,
    readSoundEnabled,
    () => false,
  );
  const pushOptIn = useSyncExternalStore(
    subscribeNotificationPrefs,
    readPushOptIn,
    () => false,
  );
  const pushPermission: BrowserPushPermission = useSyncExternalStore(
    subscribeNotificationPrefs,
    readBrowserPushPermission,
    () => "unsupported",
  );

  // Keep duplicate bells in the same shell (desktop sidebar + mobile top bar) synchronized.
  useEffect(() => subscribeNotificationSync(instanceId, refresh), [instanceId, refresh]);

  // Play optional WebAudio chime & background browser alert on live incoming stat/action events.
  useSocketEvent<{ notification?: AppNotification } | AppNotification>(
    "notification:created",
    (payload) => {
      const incoming =
        payload && typeof payload === "object" && "notification" in payload && payload.notification
          ? payload.notification
          : (payload as AppNotification);
      if (!incoming?.id || !user?.id || incoming.userId !== user.id) return;
      if (!claimRealtimeAlertId(incoming.id)) return;

      const isUrgentOrAction = incoming.priority === "stat" || incoming.priority === "action";
      if (readSoundEnabled() && isUrgentOrAction) {
        playNotificationChime(incoming.priority);
      }

      if (
        isUrgentOrAction &&
        readPushOptIn() &&
        readBrowserPushPermission() === "granted" &&
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        try {
          const browserNotice = new Notification(incoming.title, {
            body: incoming.body,
            tag: incoming.id,
          });
          const targetHref =
            incoming.href ||
            inferNotificationHref(user.role, {
              bookingId: incoming.bookingId,
              leadId: incoming.leadId,
              category: incoming.category,
            });
          browserNotice.onclick = () => {
            window.focus();
            if (targetHref) router.push(targetHref);
            browserNotice.close();
          };
        } catch {
          // Ignore environments where Notification constructor is restricted.
        }
      }
    },
  );

  const allGrouped = useMemo(() => groupNotifications(notifications), [notifications]);
  const hasUrgent = allGrouped.stat.length > 0;
  const activeTab: FilterTab = tab === "urgent" && !hasUrgent ? "all" : tab;

  const filteredGrouped = useMemo(() => {
    const filtered =
      activeTab === "unread"
        ? notifications.filter((n) => !n.readAt)
        : activeTab === "urgent"
          ? notifications.filter((n) => n.priority === "stat")
          : notifications;
    return groupNotifications(filtered);
  }, [notifications, activeTab]);

  const visibleTotal =
    filteredGrouped.stat.length + filteredGrouped.action.length + filteredGrouped.info.length;

  const handleSelect = useCallback(
    (item: AppNotification) => {
      const targetHref =
        item.href ||
        inferNotificationHref(user?.role ?? "", {
          bookingId: item.bookingId,
          leadId: item.leadId,
          category: item.category,
        });
      if (!item.readAt) {
        void markRead(item.id).then(() => broadcastNotificationSync(instanceId));
      }
      setOpen(false);
      if (targetHref) {
        router.push(targetHref);
      }
    },
    [instanceId, markRead, router, user?.role],
  );

  const handleMarkAllRead = useCallback(async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await markAllRead();
      broadcastNotificationSync(instanceId);
    } finally {
      setMarkingAll(false);
    }
  }, [instanceId, markAllRead, markingAll, unreadCount]);

  const handleToggleSound = useCallback(() => {
    const next = !soundEnabled;
    writeSoundEnabled(next);
    if (next) playNotificationChime("info");
  }, [soundEnabled]);

  const handleTogglePush = useCallback(async () => {
    if (pushPermission === "unsupported" || pushPermission === "denied") return;
    if (pushPermission === "granted") {
      writePushOptIn(!pushOptIn);
      return;
    }
    try {
      const result = await Notification.requestPermission();
      notifyBrowserPushPermissionChange();
      if (result === "granted") {
        writePushOptIn(true);
      }
    } catch {
      // Ignore permission request errors.
    }
  }, [pushOptIn, pushPermission]);

  if (!user) return null;

  const hasStatUnread = statUnreadCount > 0;
  const hasUnread = unreadCount > 0;
  const pushActive = pushPermission === "granted" && pushOptIn;

  const ariaLabel = hasUnread
    ? `Notifications (${unreadCount} unread${hasStatUnread ? `, ${statUnreadCount} urgent` : ""})`
    : "Notifications";

  const triggerButton = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={ariaLabel}
      className={cn(
        "relative rounded-full text-foreground-2 hover:bg-muted hover:text-foreground data-popup-open:bg-muted",
        hasStatUnread && "text-danger hover:text-danger",
        className,
      )}
    >
      {hasStatUnread ? <BellRing className="size-[18px]" /> : <Bell className="size-[18px]" />}
      {hasUnread && (
        <>
          {hasStatUnread && (
            <span
              aria-hidden
              className="nv-clinical-pulse pointer-events-none absolute top-0.5 right-0.5 size-4 rounded-full bg-danger/45 animate-ping motion-reduce:animate-none"
            />
          )}
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] leading-none font-bold text-white tabular-nums ring-2 ring-background",
              hasStatUnread ? "bg-danger" : "bg-primary",
            )}
          >
            {badgeLabel(unreadCount)}
          </span>
        </>
      )}
    </Button>
  );

  const inboxBody = (
    <div className="flex h-full max-h-[inherit] flex-col bg-popover text-popover-foreground">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="font-heading text-sm font-semibold text-foreground">Notifications</h2>
          {hasUnread && (
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                hasStatUnread
                  ? "bg-danger-bg text-danger ring-1 ring-danger/25"
                  : "bg-aqua text-primary",
              )}
            >
              {unreadCount} unread
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {hasUnread && (
            <button
              type="button"
              onClick={() => void handleMarkAllRead()}
              disabled={markingAll}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium text-primary transition-colors outline-none hover:bg-aqua/70 focus-ring disabled:opacity-50"
            >
              <CheckCheck className="size-3.5" aria-hidden />
              Mark all read
            </button>
          )}
          <button
            type="button"
            onClick={refresh}
            aria-label="Refresh notifications"
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-ring"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden />
          </button>
          {!isDesktop && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close notifications"
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-ring"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* Filter tabs */}
      <div
        role="tablist"
        aria-label="Filter notifications"
        className="flex items-center gap-1.5 border-b border-border/70 bg-wash/60 px-4 py-2"
      >
        {(
          [
            { id: "all", label: "All", count: notifications.length },
            { id: "unread", label: "Unread", count: unreadCount },
            ...(hasUrgent
              ? [{ id: "urgent" as const, label: "Urgent", count: allGrouped.stat.length }]
              : []),
          ] as { id: FilterTab; label: string; count: number }[]
        ).map((item) => {
          const selected = activeTab === item.id;
          const isUrgentTab = item.id === "urgent";
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors outline-none focus-ring",
                selected
                  ? isUrgentTab
                    ? "bg-danger text-white"
                    : "bg-primary text-white"
                  : isUrgentTab
                    ? "bg-danger-bg text-danger hover:bg-danger/15"
                    : "bg-card text-muted-foreground ring-1 ring-border hover:text-foreground",
              )}
            >
              {item.label}
              {item.count > 0 && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] leading-none font-semibold tabular-nums",
                    selected ? "bg-white/20 text-white" : "bg-muted text-foreground-2",
                  )}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable clinical feed */}
      <div className="min-h-[200px] flex-1 overflow-y-auto overscroll-contain md:max-h-[410px]">
        {loading && notifications.length === 0 ? (
          <div className="space-y-3 p-4" aria-busy="true" aria-label="Loading notifications">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-start gap-3">
                <Skeleton className="size-8 shrink-0 rounded-xl" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-3/4 rounded-md" />
                  <Skeleton className="h-3 w-full rounded-md" />
                </div>
              </div>
            ))}
          </div>
        ) : error && notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <AlertTriangle className="size-5 text-warning" aria-hidden />
            <p className="text-sm font-medium text-foreground">Couldn&apos;t load notifications</p>
            <p className="text-xs text-muted-foreground">{error}</p>
            <Button variant="outline" size="sm" onClick={refresh} className="mt-1">
              Try again
            </Button>
          </div>
        ) : visibleTotal === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-aqua text-primary">
              <Bell className="size-5" aria-hidden />
            </span>
            <p className="mt-1 text-sm font-semibold text-foreground">
              {activeTab === "unread"
                ? "All caught up"
                : activeTab === "urgent"
                  ? "No urgent alerts"
                  : "No notifications yet"}
            </p>
            <p className="max-w-[26ch] text-xs text-muted-foreground">
              {activeTab === "unread"
                ? "You have read every update in your clinical inbox."
                : activeTab === "urgent"
                  ? "Critical clinical alerts will be pinned here immediately."
                  : "Visit updates, clinical alerts, and messages will appear here."}
            </p>
          </div>
        ) : (
          <div>
            <PriorityGroupSection
              priority="stat"
              title="STAT / Urgent"
              items={filteredGrouped.stat}
              nowMs={nowMs}
              role={user.role}
              onSelect={handleSelect}
            />
            <PriorityGroupSection
              priority="action"
              title="Action Needed"
              items={filteredGrouped.action}
              nowMs={nowMs}
              role={user.role}
              onSelect={handleSelect}
            />
            <PriorityGroupSection
              priority="info"
              title="Updates"
              items={filteredGrouped.info}
              nowMs={nowMs}
              role={user.role}
              onSelect={handleSelect}
            />
          </div>
        )}
      </div>

      {/* Footer quiet preferences */}
      <div className="flex items-center justify-between gap-2 border-t border-border bg-wash/70 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:pb-2">
        <button
          type="button"
          onClick={handleToggleSound}
          aria-pressed={soundEnabled}
          className={cn(
            "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors outline-none focus-ring",
            soundEnabled
              ? "bg-aqua text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {soundEnabled ? (
            <Volume2 className="size-3.5" aria-hidden />
          ) : (
            <VolumeX className="size-3.5" aria-hidden />
          )}
          {soundEnabled ? "Chime on" : "Chime off"}
        </button>

        {pushPermission !== "unsupported" && (
          <button
            type="button"
            onClick={() => void handleTogglePush()}
            disabled={pushPermission === "denied"}
            aria-pressed={pushActive}
            className={cn(
              "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors outline-none focus-ring disabled:cursor-not-allowed disabled:opacity-50",
              pushActive
                ? "bg-aqua text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {pushPermission === "denied" ? (
              <BellOff className="size-3.5" aria-hidden />
            ) : (
              <BellRing className="size-3.5" aria-hidden />
            )}
            {pushPermission === "denied"
              ? "Browser alerts blocked"
              : pushActive
                ? "Desktop alerts on"
                : "Desktop alerts"}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <Popover open={open && isDesktop} onOpenChange={setOpen}>
        <PopoverTrigger render={triggerButton} />
        <PopoverContent
          align={align}
          side={side}
          sideOffset={sideOffset}
          className="w-[396px] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-border p-0 shadow-lift ring-0"
        >
          {inboxBody}
        </PopoverContent>
      </Popover>

      <Sheet open={open && !isDesktop} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="h-[82dvh] max-h-[82dvh] gap-0 overflow-hidden rounded-t-2xl border-t border-border p-0"
        >
          <SheetTitle className="sr-only">Notifications</SheetTitle>
          {inboxBody}
        </SheetContent>
      </Sheet>
    </>
  );
}
