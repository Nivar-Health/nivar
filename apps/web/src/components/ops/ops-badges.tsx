"use client";

import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  FileClock,
  FileText,
  Globe,
  PauseCircle,
  PhoneIncoming,
  ShieldAlert,
  Stethoscope,
  UserCheck,
  UserMinus,
  Wallet,
} from "lucide-react";
import type {
  AlertSeverity,
  Booking,
  DutyStatus,
  LeadStatus,
  LeadType,
} from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Tier 1 Operational Safety Badge (Non-PHI, Color-Blind-Safe: icon + shape + border + text).
 * Highlights NEWS2 / Red-Flag clinical escalations without exposing raw clinical readings.
 */
export function RedFlagBadge({
  severity,
  news2Score,
  activeAlertsCount,
  compact = false,
  className,
}: {
  severity?: AlertSeverity | null;
  news2Score?: number | null;
  activeAlertsCount?: number;
  compact?: boolean;
  className?: string;
}) {
  if (!severity || severity === "none") return null;
  const isCritical = severity === "critical";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold tracking-tight tabular-nums",
        compact ? "px-1.5 py-0.5 text-[10.5px]" : "px-2 py-0.5 text-[11px]",
        isCritical
          ? "border-danger bg-danger-bg text-danger"
          : "border-warning/60 bg-warning-bg text-warning",
        className,
      )}
    >
      {isCritical ? (
        <ShieldAlert className={cn("shrink-0", compact ? "size-3" : "size-3.5")} aria-hidden />
      ) : (
        <AlertTriangle className={cn("shrink-0", compact ? "size-3" : "size-3.5")} aria-hidden />
      )}
      <span>{isCritical ? "STAT · HIGH RISK" : "CLINICAL WARNING"}</span>
      {typeof news2Score === "number" && news2Score > 0 && (
        <span className="rounded bg-card/80 px-1 py-px text-[10px] font-bold">NEWS2 {news2Score}</span>
      )}
      {typeof activeAlertsCount === "number" && activeAlertsCount > 0 && !compact && (
        <span className="opacity-85">({activeAlertsCount})</span>
      )}
    </span>
  );
}

/** Tier 1 Report Delivery Status (Non-PHI). */
export function ReportStatusBadge({
  status,
  className,
}: {
  status?: "pending" | "published" | null;
  className?: string;
}) {
  const published = status === "published";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
        published
          ? "border-success/40 bg-success-bg text-success"
          : "border-border bg-muted/50 text-muted-foreground",
        className,
      )}
    >
      {published ? <FileCheck2 className="size-3 shrink-0" aria-hidden /> : <FileClock className="size-3 shrink-0" aria-hidden />}
      <span>{published ? "Report published" : "Report pending"}</span>
    </span>
  );
}

/** Tier 1 Follow-Up Care Flag (Non-PHI). */
export function FollowUpBadge({ needed, className }: { needed?: boolean | null; className?: string }) {
  if (!needed) return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-ink/35 bg-sky-tint px-2 py-0.5 text-[11px] font-medium text-sky-ink",
        className,
      )}
    >
      <CalendarClock className="size-3 shrink-0" aria-hidden />
      <span>Follow-up needed</span>
    </span>
  );
}

const PAY_METHOD: Record<string, string> = {
  upi: "UPI",
  card: "Card",
  netbanking: "NetBanking",
  cash: "Cash",
};

/** Differentiates Paid, Pay-at-Visit Pending, Prepaid Pending, and Refunded. */
export function PaymentBadge({
  booking,
  compact = false,
  className,
}: {
  booking: Pick<Booking, "payment" | "paymentMode">;
  compact?: boolean;
  className?: string;
}) {
  const status = booking.payment?.status ?? "pending";
  const mode = booking.paymentMode ?? booking.payment?.mode ?? "prepaid";
  const method = booking.payment?.method ? PAY_METHOD[booking.payment.method] ?? booking.payment.method : null;

  if (status === "paid") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-full border border-success/35 bg-success-bg px-2 py-0.5 text-[11px] font-medium text-success",
          className,
        )}
      >
        <CheckCircle2 className="size-3 shrink-0" aria-hidden />
        <span>{!compact && method ? `Paid · ${method}` : "Paid"}</span>
      </span>
    );
  }
  if (status === "refunded") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground",
          className,
        )}
      >
        <span>Refunded</span>
      </span>
    );
  }
  if (mode === "pay_at_visit") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-full border border-warning/45 bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning",
          className,
        )}
      >
        <Wallet className="size-3 shrink-0" aria-hidden />
        <span>{compact ? "Pay at visit" : "Pay at visit · Pending"}</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border border-warning/45 bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning",
        className,
      )}
    >
      <CreditCard className="size-3 shrink-0" aria-hidden />
      <span>{compact ? "Unpaid" : "Prepaid · Pending"}</span>
    </span>
  );
}

export const DUTY_STATUS_META: Record<
  DutyStatus,
  { label: string; className: string; dotClass: string; icon: typeof UserCheck }
> = {
  available: {
    label: "Available",
    className: "border-success/40 bg-success-bg text-success",
    dotClass: "bg-success",
    icon: UserCheck,
  },
  on_visit: {
    label: "On Visit",
    className: "border-sky-ink/35 bg-sky-tint text-sky-ink",
    dotClass: "bg-sky-ink",
    icon: Clock,
  },
  in_consult: {
    label: "In Consult",
    className: "border-primary/40 bg-aqua text-primary",
    dotClass: "bg-primary",
    icon: Stethoscope,
  },
  on_break: {
    label: "On Break",
    className: "border-warning/45 bg-warning-bg text-warning",
    dotClass: "bg-warning",
    icon: PauseCircle,
  },
  off_duty: {
    label: "Off Duty",
    className: "border-border bg-muted/60 text-muted-foreground",
    dotClass: "bg-muted-foreground/50",
    icon: UserMinus,
  },
};

export function DutyStatusBadge({
  status,
  compact = false,
  className,
}: {
  status?: DutyStatus | null;
  compact?: boolean;
  className?: string;
}) {
  const key: DutyStatus = status && status in DUTY_STATUS_META ? status : "available";
  const meta = DUTY_STATUS_META[key];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border font-medium",
        compact ? "px-1.5 py-px text-[10.5px]" : "px-2 py-0.5 text-[11px]",
        meta.className,
        className,
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      <span>{meta.label}</span>
    </span>
  );
}

export const LEAD_TYPE_META: Record<
  LeadType,
  { label: string; className: string; icon: typeof PhoneIncoming }
> = {
  callback: { label: "Callback", className: "border-border bg-card text-foreground", icon: PhoneIncoming },
  rx_quote: { label: "Rx Quote", className: "border-primary/40 bg-aqua text-primary", icon: FileText },
  waitlist: { label: "Waitlist", className: "border-warning/45 bg-warning-bg text-warning", icon: Clock },
  nri: { label: "NRI / Family", className: "border-sky-ink/35 bg-sky-tint text-sky-ink", icon: Globe },
};

export function LeadTypeBadge({ type, className }: { type?: LeadType | null; className?: string }) {
  const key: LeadType = type && type in LEAD_TYPE_META ? type : "callback";
  const meta = LEAD_TYPE_META[key];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold",
        meta.className,
        className,
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      <span>{meta.label}</span>
    </span>
  );
}

export const LEAD_STATUS_META: Record<LeadStatus, { label: string; className: string }> = {
  new: { label: "New", className: "border-warning/50 bg-warning-bg text-warning" },
  contacted: { label: "Contacted", className: "border-sky-ink/35 bg-sky-tint text-sky-ink" },
  follow_up: { label: "Follow-up", className: "border-primary/35 bg-aqua text-primary" },
  converted: { label: "Converted", className: "border-success/40 bg-success-bg text-success" },
  outside_area: { label: "Outside area", className: "border-border bg-muted text-muted-foreground" },
  closed: { label: "Closed", className: "border-border bg-muted/60 text-muted-foreground" },
};

export function LeadStatusBadge({ status, className }: { status?: LeadStatus | null; className?: string }) {
  const key: LeadStatus = status && status in LEAD_STATUS_META ? status : "new";
  const meta = LEAD_STATUS_META[key];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
        meta.className,
        className,
      )}
    >
      {meta.label}
    </span>
  );
}
