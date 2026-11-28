"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Clock, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";

/** Shared 1-second or N-second ticker hook for crisp tabular-nums SLA timers. */
export function useTicker(intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function formatDuration(absSeconds: number): string {
  const s = Math.max(0, Math.floor(absSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h`;
  }
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, "0")}m`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Countdown pill to a server-persisted `dueAt` ISO timestamp (e.g. 30-min callback SLA or 15-min assign SLA).
 * Color-blind-safe: combines icon + text prefix ("BREACHED" / "AT RISK") + border + tabular-nums.
 */
export function SlaCountdown({
  dueAt,
  warnRemainingMin = 12,
  label,
  nowMs,
  compact = false,
  className,
}: {
  dueAt: string | null | undefined;
  /** Turns amber when remaining time drops below this many minutes (default 12m -> 18m elapsed of 30m). */
  warnRemainingMin?: number;
  label?: string;
  /** Optional shared timestamp from a parent `useTicker()` to avoid many intervals in tables. */
  nowMs?: number;
  compact?: boolean;
  className?: string;
}) {
  const localNow = useTicker(nowMs === undefined ? 1_000 : 60_000);
  const now = nowMs ?? localNow;
  if (!dueAt) return null;
  const dueMs = Date.parse(dueAt);
  if (!Number.isFinite(dueMs)) return null;

  const diffSec = Math.round((dueMs - now) / 1000);
  const breached = diffSec < 0;
  const warn = !breached && diffSec <= warnRemainingMin * 60;
  const durationText = formatDuration(Math.abs(diffSec));

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border font-mono font-semibold tabular-nums",
        compact ? "px-1.5 py-0.5 text-[10.5px]" : "px-2 py-0.5 text-[11px]",
        breached
          ? "border-danger bg-danger-bg text-danger"
          : warn
            ? "border-warning/60 bg-warning-bg text-warning"
            : "border-border bg-card text-foreground",
        className,
      )}
      title={breached ? `SLA breached by ${durationText}` : `SLA due in ${durationText}`}
    >
      {breached ? (
        <ShieldAlert className="size-3 shrink-0" aria-hidden />
      ) : warn ? (
        <AlertTriangle className="size-3 shrink-0" aria-hidden />
      ) : (
        <Clock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span className="font-sans">
        {breached ? "BREACHED" : label ? label : "SLA"}
      </span>
      <span>{breached ? `+${durationText}` : durationText}</span>
    </span>
  );
}

/**
 * Elapsed SLA pill counting up from `since` ISO timestamp (e.g. paid >10m unassigned, doctor wait >3m).
 */
export function ElapsedSlaTimer({
  since,
  warnMin,
  breachMin,
  prefix,
  nowMs,
  compact = false,
  className,
}: {
  since: string | null | undefined;
  warnMin: number;
  breachMin: number;
  prefix?: string;
  nowMs?: number;
  compact?: boolean;
  className?: string;
}) {
  const localNow = useTicker(nowMs === undefined ? 1_000 : 60_000);
  const now = nowMs ?? localNow;
  if (!since) return null;
  const startMs = Date.parse(since);
  if (!Number.isFinite(startMs)) return null;

  const elapsedSec = Math.max(0, Math.floor((now - startMs) / 1000));
  const elapsedMin = elapsedSec / 60;
  const breached = elapsedMin >= breachMin;
  const warn = !breached && elapsedMin >= warnMin;
  const formatted = formatDuration(elapsedSec);

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border font-mono font-semibold tabular-nums",
        compact ? "px-1.5 py-0.5 text-[10.5px]" : "px-2 py-0.5 text-[11px]",
        breached
          ? "border-danger bg-danger-bg text-danger"
          : warn
            ? "border-warning/60 bg-warning-bg text-warning"
            : "border-border bg-muted/50 text-foreground-2",
        className,
      )}
      title={`${prefix ? `${prefix}: ` : ""}${formatted} elapsed (warn ${warnMin}m / breach ${breachMin}m)`}
    >
      {breached ? (
        <ShieldAlert className="size-3 shrink-0" aria-hidden />
      ) : warn ? (
        <AlertTriangle className="size-3 shrink-0" aria-hidden />
      ) : (
        <Clock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      )}
      {prefix && <span className="font-sans">{breached ? `${prefix} OVERDUE` : prefix}</span>}
      <span>{formatted}</span>
    </span>
  );
}

/** 15:00 Break-Glass countdown that automatically triggers `onExpire` at 00:00. */
export function BreakGlassCountdown({
  expiresAt,
  onExpire,
}: {
  expiresAt: string;
  onExpire: () => void;
}) {
  const now = useTicker(1_000);
  const expMs = Date.parse(expiresAt);
  const remainingSec = Number.isFinite(expMs) ? Math.max(0, Math.floor((expMs - now) / 1000)) : 0;

  useEffect(() => {
    if (remainingSec <= 0) {
      onExpire();
    }
  }, [remainingSec, onExpire]);

  return <span className="font-mono font-semibold tabular-nums">{formatDuration(remainingSec)}</span>;
}
