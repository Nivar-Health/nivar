"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  MessageCircle,
  MessageSquareWarning,
  PhoneIncoming,
  ShieldAlert,
  Tent,
  UserPlus,
  Wifi,
  WifiOff,
} from "lucide-react";
import { api } from "@/lib/api";
import { useOnReconnect, useSocketConnected, useSocketEvent } from "@/lib/socket";
import type { AdminStats } from "@/lib/types";
import { cn } from "@/lib/utils";

type OpsRibbonStats = AdminStats & {
  campOps?: {
    campId: string;
    campTitle: string;
    checkedIn: number;
    totalRegistered: number;
    pendingLabPickup: number;
  } | null;
  whatsappUnread?: number;
};

/**
 * Top live operational ribbon mounted across all Admin Ops pages.
 * Shows Realtime connection status, clickable Urgent Red-Flag count (color-blind-safe),
 * SLA breaches, unassigned visits, pending callbacks, Camp Check-ins, and WhatsApp Unread.
 */
export function OpsRibbon() {
  const connected = useSocketConnected();
  const [stats, setStats] = useState<OpsRibbonStats | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(() => {
    api
      .get<OpsRibbonStats>("/admin/stats")
      .then((d) => setStats(d))
      .catch(() => {
        // Non-blocking: pages show their own error states if API is unreachable.
      });
  }, []);

  const scheduleLoad = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(load, 500);
  }, [load]);

  useEffect(() => {
    load();
    const onVis = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load]);

  useSocketEvent("booking:updated", scheduleLoad);
  useSocketEvent("lead:updated", scheduleLoad);
  useSocketEvent("alert:created", scheduleLoad);
  useSocketEvent("camp:updated", scheduleLoad);
  useSocketEvent("whatsapp:message", scheduleLoad);
  useOnReconnect(load);

  const liveNow = stats?.liveNow ?? stats?.today.inProgress ?? 0;
  const redFlags = stats?.activeRedFlags ?? 0;
  const slaTotal = stats?.slaBreaches?.total ?? 0;
  const unassigned = stats?.statusBreakdown?.confirmed ?? 0;
  const pendingCallbacks = stats?.callbacks?.newCount ?? 0;
  const breachedCallbacks = stats?.callbacks?.breachedCount ?? 0;
  const lowScoreFeedback = stats?.feedback?.lowScoreNewCount ?? 0;
  const campCheckedIn = stats?.campOps?.checkedIn ?? 0;
  const campRegistered = stats?.campOps?.totalRegistered ?? 0;
  const waUnread = stats?.whatsappUnread ?? 0;

  return (
    <div
      role="region"
      aria-label="Live operational status ribbon"
      className="mb-5 flex flex-wrap items-center gap-2 rounded-[14px] border border-border bg-card px-3 py-2 shadow-soft"
    >
      {/* Clickable Live visits + Realtime status pill */}
      <Link
        href="/admin/bookings?status=live"
        title={
          connected
            ? `Realtime connected · ${liveNow} live visit${liveNow === 1 ? "" : "s"} in progress — click to filter`
            : `Realtime reconnecting · ${liveNow} live visit${liveNow === 1 ? "" : "s"} in progress — click to filter`
        }
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
          connected
            ? "border-success/45 bg-success-bg text-success hover:bg-success/15"
            : "border-warning/50 bg-warning-bg text-warning hover:bg-warning/15",
        )}
      >
        {connected ? (
          <>
            <Wifi className="size-3.5 shrink-0" aria-hidden />
            <span className="live-dot size-1.5 text-signal" aria-hidden />
            <span>Live now</span>
          </>
        ) : (
          <>
            <WifiOff className="size-3.5 shrink-0" aria-hidden />
            <span>Reconnecting</span>
          </>
        )}
        <span
          className={cn(
            "rounded-full px-1.5 py-px text-[11px] font-bold",
            connected
              ? liveNow > 0
                ? "bg-success text-white"
                : "bg-success/15 text-success"
              : "bg-warning text-white",
          )}
        >
          {liveNow}
        </span>
      </Link>

      <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden />

      {/* Urgent Red-Flag count (clickable filter, color-blind-safe icon + text + border) */}
      <Link
        href="/admin/bookings?severity=critical"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
          redFlags > 0
            ? "border-danger bg-danger-bg text-danger hover:bg-danger/15"
            : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <ShieldAlert className="size-3.5 shrink-0" aria-hidden />
        <span>Red Flags</span>
        <span
          className={cn(
            "rounded-full px-1.5 py-px text-[11px] font-bold",
            redFlags > 0 ? "bg-danger text-white" : "bg-muted text-foreground",
          )}
        >
          {redFlags}
        </span>
      </Link>

      {/* SLA Breaches */}
      <Link
        href="/admin/bookings?status=open"
        title={
          stats?.slaBreaches
            ? `Assign: ${stats.slaBreaches.assignBreached} · Arrival: ${stats.slaBreaches.arrivalBreached} · Report: ${stats.slaBreaches.reportBreached}`
            : "SLA breaches"
        }
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
          slaTotal > 0
            ? "border-warning/60 bg-warning-bg text-warning hover:bg-warning/15"
            : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
        <span>SLA Breaches</span>
        <span
          className={cn(
            "rounded-full px-1.5 py-px text-[11px] font-bold",
            slaTotal > 0 ? "bg-warning text-white" : "bg-muted text-foreground",
          )}
        >
          {slaTotal}
        </span>
      </Link>

      {/* Unassigned Visits */}
      <Link
        href="/admin/bookings?status=confirmed"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
          unassigned > 0
            ? "border-primary/45 bg-aqua text-primary hover:bg-aqua-2"
            : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <UserPlus className="size-3.5 shrink-0" aria-hidden />
        <span>Unassigned</span>
        <span
          className={cn(
            "rounded-full px-1.5 py-px text-[11px] font-bold",
            unassigned > 0 ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
          )}
        >
          {unassigned}
        </span>
      </Link>

      {/* Pending Callbacks */}
      <Link
        href="/admin/callbacks?status=new"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
          breachedCallbacks > 0
            ? "border-danger bg-danger-bg text-danger hover:bg-danger/15"
            : pendingCallbacks > 0
              ? "border-warning/50 bg-warning-bg text-warning hover:bg-warning/15"
              : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <PhoneIncoming className="size-3.5 shrink-0" aria-hidden />
        <span>Callbacks</span>
        <span
          className={cn(
            "rounded-full px-1.5 py-px text-[11px] font-bold",
            breachedCallbacks > 0
              ? "bg-danger text-white"
              : pendingCallbacks > 0
                ? "bg-warning text-white"
                : "bg-muted text-foreground",
          )}
        >
          {pendingCallbacks}
        </span>
        {breachedCallbacks > 0 && (
          <span className="hidden text-[10.5px] font-bold sm:inline">({breachedCallbacks} overdue)</span>
        )}
      </Link>

      {/* Live Society Camp Check-ins */}
      <Link
        href="/admin/camp?tab=desk"
        title={stats?.campOps ? `${stats.campOps.campTitle} · ${campCheckedIn} checked in of ${campRegistered} registered` : "Society Health Camp Desk"}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
          campCheckedIn > 0
            ? "border-[#0B6E75]/45 bg-[#E4EFF2] text-[#014C5E] hover:bg-[#d7e8ec]"
            : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <Tent className="size-3.5 shrink-0" aria-hidden />
        <span>Camp Check-ins</span>
        <span
          className={cn(
            "rounded-full px-1.5 py-px text-[11px] font-bold",
            campCheckedIn > 0 ? "bg-[#014C5E] text-white" : "bg-muted text-foreground",
          )}
        >
          {campCheckedIn}/{campRegistered}
        </span>
      </Link>

      {/* Live Unread WhatsApp Business Messages */}
      <Link
        href="/admin/whatsapp"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors outline-none focus-ring tabular-nums",
          waUnread > 0
            ? "border-[#1E9563]/50 bg-emerald-50 text-[#1E9563] hover:bg-emerald-100"
            : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        <MessageCircle className="size-3.5 shrink-0" aria-hidden />
        <span>WA Unread</span>
        <span
          className={cn(
            "rounded-full px-1.5 py-px text-[11px] font-bold",
            waUnread > 0 ? "bg-[#1E9563] text-white" : "bg-muted text-foreground",
          )}
        >
          {waUnread}
        </span>
      </Link>

      {/* Low-Score Feedback Alert Pill (shown when new low CSAT/NPS items need triage) */}
      {lowScoreFeedback > 0 && (
        <Link
          href="/admin/analytics?tab=feedback#feedback"
          className="inline-flex items-center gap-1.5 rounded-full border border-danger/50 bg-danger-bg px-2.5 py-1 text-xs font-semibold text-danger transition-colors outline-none hover:bg-danger/15 focus-ring tabular-nums"
        >
          <MessageSquareWarning className="size-3.5 shrink-0" aria-hidden />
          <span>Low CSAT</span>
          <span className="rounded-full bg-danger px-1.5 py-px text-[11px] font-bold text-white">
            {lowScoreFeedback}
          </span>
        </Link>
      )}
    </div>
  );
}
