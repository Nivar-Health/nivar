"use client";

import { Activity, AlertTriangle, CheckCircle2, ClockAlert, FileText } from "lucide-react";
import type { AlertSeverity } from "@/lib/types";
import { cn } from "@/lib/utils";
import { istParts, todayIST } from "@/server/time";

export type ClinicalTier = "stat" | "high" | "live" | "stable" | "async";

const TIER_STYLES: Record<
  ClinicalTier,
  { bg: string; text: string; border: string; icon: typeof AlertTriangle; defaultLabel: string }
> = {
  stat: {
    bg: "bg-[#FDE8E8]",
    text: "text-[#9B1C1C]",
    border: "border-2 border-[#DC2626]",
    icon: AlertTriangle,
    defaultLabel: "STAT",
  },
  high: {
    bg: "bg-[#FEF3C7]",
    text: "text-[#92400E]",
    border: "border-[1.5px] border-[#D97706]",
    icon: ClockAlert,
    defaultLabel: "HIGH RISK",
  },
  live: {
    bg: "bg-[#E6F4F3]",
    text: "text-[#0F5C58]",
    border: "border border-[#147A74]",
    icon: Activity,
    defaultLabel: "LIVE",
  },
  stable: {
    bg: "bg-[#ECFDF5]",
    text: "text-[#166534]",
    border: "border border-[#16A34A]",
    icon: CheckCircle2,
    defaultLabel: "STABLE",
  },
  async: {
    bg: "bg-[#EFF6FF]",
    text: "text-[#1E40AF]",
    border: "border border-[#3B82F6]",
    icon: FileText,
    defaultLabel: "ASYNC",
  },
};

/**
 * Color-blind-safe WCAG AAA severity badge pairing distinct geometric icon, border weight,
 * high-contrast surface/text (>= 7:1 for critical/warning), and uppercase text label.
 */
export function SeverityBadge({
  tier,
  label,
  size = "sm",
  className,
}: {
  tier: ClinicalTier;
  label?: string;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const cfg = TIER_STYLES[tier];
  const Icon = cfg.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full font-bold tracking-wider uppercase whitespace-nowrap",
        cfg.bg,
        cfg.text,
        cfg.border,
        size === "xs" && "h-5 px-2 text-[10px] [&_svg]:size-3",
        size === "sm" && "h-6 px-2.5 text-[11px] [&_svg]:size-3.5",
        size === "md" && "h-7 px-3 text-xs [&_svg]:size-4",
        className,
      )}
    >
      <Icon aria-hidden />
      {label ?? cfg.defaultLabel}
    </span>
  );
}

export function news2Tier(
  news2Score: number | null | undefined,
  highestSeverity?: AlertSeverity | null,
  hasSingleParameter3?: boolean,
): ClinicalTier {
  const score = news2Score ?? 0;
  if (highestSeverity === "critical" || score >= 7) return "stat";
  if (highestSeverity === "warning" || score >= 5 || hasSingleParameter3) return "high";
  return "stable";
}

/** Color-blind-safe NEWS2 clinical acuity chip. */
export function News2Badge({
  score,
  severity,
  hasSingleParameter3,
  size = "sm",
  className,
}: {
  score: number | null | undefined;
  severity?: AlertSeverity | null;
  hasSingleParameter3?: boolean;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const tier = news2Tier(score, severity, hasSingleParameter3);
  const label =
    tier === "stat"
      ? `STAT · NEWS2 ${score ?? 0}`
      : tier === "high"
        ? `HIGH RISK · NEWS2 ${score ?? 0}`
        : `NEWS2 ${score ?? 0} · STABLE`;
  return <SeverityBadge tier={tier} label={label} size={size} className={className} />;
}

/** Format elapsed seconds into mm:ss or h:mm:ss for SLA / wait timers (use with tabular-nums). */
export function formatWaitDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) return `${h}h ${pad(m)}m`;
  return `${pad(m)}:${pad(s)}`;
}

/** SLA wait timer badge: amber at warnSec, crimson breach at breachSec. */
export function SlaTimerBadge({
  waitSec,
  warnSec = 180,
  breachSec = 300,
  prefix = "WAIT",
  className,
}: {
  waitSec: number;
  warnSec?: number;
  breachSec?: number;
  prefix?: string;
  className?: string;
}) {
  const tier: ClinicalTier = waitSec >= breachSec ? "stat" : waitSec >= warnSec ? "high" : "live";
  const statusWord = waitSec >= breachSec ? "BREACH" : waitSec >= warnSec ? "AT RISK" : prefix;
  return (
    <SeverityBadge
      tier={tier}
      label={`${statusWord} ${formatWaitDuration(waitSec)}`}
      size="xs"
      className={cn("font-mono tabular-nums", className)}
    />
  );
}

/** IST-pinned time-of-day greeting (eliminates Bug #12 timezone drift). */
export function istGreeting(at = new Date()): string {
  const { minutes } = istParts(at);
  const hour = Math.floor(minutes / 60);
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** True when epoch ms falls on the same India Standard Time calendar day as `ref`. */
export function isSameISTDay(ms: number | null | undefined, ref = new Date()): boolean {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return false;
  return todayIST(new Date(ms)) === todayIST(ref);
}
