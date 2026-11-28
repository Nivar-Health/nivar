"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2, FileText, PhoneIncoming, Radar, UserPlus } from "lucide-react";
import {
  FollowUpBadge,
  LeadTypeBadge,
  PaymentBadge,
  RedFlagBadge,
  ReportStatusBadge,
} from "@/components/ops/ops-badges";
import { ElapsedSlaTimer, SlaCountdown, useTicker } from "@/components/ops/sla-timer";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EXPRESS_SLOT, dayLabel, formatINR, formatPhone, relative, slotLabel } from "@/lib/format";
import { populated, type Booking, type BookingStatus, type Lead } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BookingCode, EmptyState, Panel, PersonCell, ServiceChips } from "./admin-ui";

export const LIVE_STATUSES: BookingStatus[] = ["en_route", "arrived", "testing", "consult", "reporting"];

function sinceStatus(b: Booking): string | undefined {
  for (let i = (b.timeline?.length ?? 0) - 1; i >= 0; i--) {
    if (b.timeline[i].status === b.status) return b.timeline[i].at;
  }
  return b.updatedAt;
}

function severityRank(b: Booking): number {
  if (b.highestAlertSeverity === "critical") return 0;
  if (b.highestAlertSeverity === "warning") return 1;
  return 2;
}

function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="divide-y divide-border/70">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="h-9 w-9 rounded-lg" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-48" />
            <Skeleton className="h-3 w-32" />
          </div>
          <Skeleton className="h-7 w-20" />
        </div>
      ))}
    </div>
  );
}

/** "18:00-19:00" -> { time: "6:00", period: "PM" }; null for express same-day visits. */
function slotStart(slot: string): { time: string; period: string } | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(slot);
  if (slot === EXPRESS_SLOT || !m) return null;
  const h = Number(m[1]);
  return { time: `${h % 12 || 12}:${m[2]}`, period: h >= 12 ? "PM" : "AM" };
}

function WhenBlock({ date, slot }: { date: string; slot: string }) {
  const day = dayLabel(date);
  const isToday = day === "Today";
  const start = slotStart(slot);
  return (
    <div
      className={cn(
        "flex w-[4.5rem] shrink-0 flex-col items-center justify-center rounded-lg border px-1 py-1.5 text-center leading-tight",
        isToday ? "border-foreground bg-card" : "border-border bg-muted/40",
      )}
    >
      <span className={cn("text-[10.5px] font-medium", isToday ? "text-foreground" : "text-muted-foreground")}>
        {day.split(",")[0]}
      </span>
      <span className="mt-0.5 text-[12px] font-semibold text-foreground tabular">
        {start ? (
          <>
            {start.time}
            <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">{start.period}</span>
          </>
        ) : (
          "Express"
        )}
      </span>
    </div>
  );
}

export function NeedsAssignment({
  bookings,
  loading,
  onAssign,
  className,
}: {
  bookings: Booking[];
  loading: boolean;
  onAssign: (b: Booking) => void;
  className?: string;
}) {
  const nowMs = useTicker(1_000);
  return (
    <Panel
      title="Needs assignment"
      description="Confirmed visits awaiting RN & Doctor dispatch (SLA < 10 min)"
      icon={<UserPlus />}
      className={className}
      action={
        bookings.length > 0 ? (
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-foreground px-2 text-xs font-semibold text-background tabular-nums">
            {bookings.length}
          </span>
        ) : undefined
      }
    >
      {loading ? (
        <RowsSkeleton rows={2} />
      ) : bookings.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 />}
          title="All caught up"
          body="Every confirmed booking has a care team. New visits appear here instantly."
        />
      ) : (
        <ul className="divide-y divide-border/70">
          {bookings.map((b) => {
            const confirmedAt = sinceStatus(b) ?? b.createdAt;
            return (
              <li
                key={b.id}
                className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40 sm:flex-nowrap sm:gap-4 sm:px-5"
              >
                <WhenBlock date={b.scheduledDate} slot={b.slot} />
                <Link href={`/admin/bookings/${b.id}`} className="min-w-0 flex-1 outline-none focus-visible:underline">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <BookingCode code={b.code} className="whitespace-nowrap" />
                    <span className="truncate text-sm font-medium">{b.patient.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {b.patient.age}
                      {b.patient.gender?.[0]?.toUpperCase()}
                    </span>
                    <PaymentBadge booking={b} compact />
                    {b.slaAssignDueAt ? (
                      <SlaCountdown dueAt={b.slaAssignDueAt} warnRemainingMin={5} label="Assign" nowMs={nowMs} compact />
                    ) : (
                      <ElapsedSlaTimer since={confirmedAt} warnMin={7} breachMin={10} prefix="Wait" nowMs={nowMs} compact />
                    )}
                  </div>
                  <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    <span className="truncate">{b.address.area || "Bengaluru"}</span>
                    <span aria-hidden className="hidden sm:inline">·</span>
                    <span className="font-semibold text-foreground tabular sm:hidden">{formatINR(b.amount)}</span>
                    <ServiceChips codes={b.serviceCodes} max={3} className="hidden sm:inline-flex" />
                  </div>
                </Link>
                <span className="hidden text-sm font-semibold tabular-nums md:block">{formatINR(b.amount)}</span>
                <Button size="sm" onClick={() => onAssign(b)} className="h-8 shrink-0 px-3">
                  Assign
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function LiveOperations({
  bookings,
  loading,
  onReassign,
  className,
}: {
  bookings: Booking[];
  loading: boolean;
  onReassign?: (b: Booking) => void;
  className?: string;
}) {
  const nowMs = useTicker(1_000);

  // Pin red-flag / NEWS2 escalations to the very top of Live Ops!
  const sorted = [...bookings].sort(
    (a, b) =>
      severityRank(a) - severityRank(b) ||
      LIVE_STATUSES.indexOf(a.status) - LIVE_STATUSES.indexOf(b.status) ||
      a.scheduledDate.localeCompare(b.scheduledDate),
  );

  return (
    <Panel
      title="Live operations"
      description="Red-flag visits pinned at top · live SLA timers across bedside, consult & reporting"
      icon={<Radar />}
      className={className}
      action={
        <Link
          href="/admin/bookings?status=live"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          All live <ArrowRight className="size-3.5" />
        </Link>
      }
    >
      {loading ? (
        <RowsSkeleton rows={3} />
      ) : sorted.length === 0 ? (
        <EmptyState
          icon={<Radar />}
          title="No visits in progress"
          body="When a nurse starts a trip it shows up here with live status and safety indicators."
        />
      ) : (
        <ul className="divide-y divide-border/70">
          {sorted.map((b) => {
            const nurse = populated(b.nurse);
            const doctor = populated(b.doctor);
            const since = sinceStatus(b);
            const showDoctor = b.status === "consult" || b.status === "reporting";
            const person = showDoctor ? doctor : nurse;
            const isCritical = b.highestAlertSeverity === "critical";
            const isWarning = b.highestAlertSeverity === "warning";

            return (
              <li
                key={b.id}
                className={cn(
                  "transition-colors",
                  isCritical
                    ? "border-l-4 border-l-danger bg-danger-bg/55 hover:bg-danger-bg/80"
                    : isWarning
                      ? "border-l-4 border-l-warning bg-warning-bg/35 hover:bg-warning-bg/55"
                      : "hover:bg-muted/40",
                )}
              >
                <div className="flex flex-col gap-2 px-4 py-3 sm:px-5 md:flex-row md:items-center md:gap-4">
                  <Link href={`/admin/bookings/${b.id}`} className="min-w-0 flex-1 outline-none focus-visible:underline">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <BookingCode code={b.code} />
                      <span className="truncate text-sm font-semibold">{b.patient.name}</span>
                      <RedFlagBadge
                        severity={b.highestAlertSeverity}
                        news2Score={b.news2Score}
                        activeAlertsCount={b.activeAlertsCount}
                        compact
                      />
                      <FollowUpBadge needed={b.followUpNeeded} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <span className="truncate">{b.address.area}</span>
                      <span aria-hidden>·</span>
                      <span>{slotLabel(b.slot)}</span>
                      <ReportStatusBadge status={b.reportStatus} />
                      <PaymentBadge booking={b} compact />
                    </div>
                  </Link>

                  <div className="flex items-center justify-between gap-3 md:w-52 md:shrink-0">
                    <PersonCell name={person?.name} sub={showDoctor ? "Doctor" : "Nurse"} />
                    {b.status === "en_route" && onReassign && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => onReassign(b)}
                      >
                        Swap
                      </Button>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 md:flex-col md:items-end">
                    <StatusBadge status={b.status} size="sm" />
                    {b.status === "consult" && since && (
                      <ElapsedSlaTimer since={since} warnMin={3} breachMin={5} prefix="MD" nowMs={nowMs} compact />
                    )}
                    {b.status === "en_route" && (
                      b.slaArrivalDueAt ? (
                        <SlaCountdown dueAt={b.slaArrivalDueAt} warnRemainingMin={10} label="ETA" nowMs={nowMs} compact />
                      ) : (
                        since && <ElapsedSlaTimer since={since} warnMin={25} breachMin={45} prefix="Trip" nowMs={nowMs} compact />
                      )
                    )}
                    {b.status === "reporting" && (
                      b.slaReportDueAt ? (
                        <SlaCountdown dueAt={b.slaReportDueAt} warnRemainingMin={15} label="Rpt" nowMs={nowMs} compact />
                      ) : (
                        since && <ElapsedSlaTimer since={since} warnMin={20} breachMin={45} prefix="Rpt" nowMs={nowMs} compact />
                      )
                    )}
                    {(b.status === "arrived" || b.status === "testing") && since && (
                      <span className="text-[11px] text-muted-foreground">{relative(since)}</span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/**
 * Dashboard Callbacks & Rx Inbox widget: surfaces pending leads directly on the Command Center
 * with live 30-min SLA countdowns and 1-click Convert to Booking.
 */
export function CallbacksInboxWidget({
  leads,
  loading,
  onConvert,
  className,
}: {
  leads: Lead[];
  loading: boolean;
  onConvert: (lead: Lead) => void;
  className?: string;
}) {
  const nowMs = useTicker(1_000);
  return (
    <Panel
      title="Callbacks & Rx inbox"
      description="New requests requiring < 30 min callback"
      icon={<PhoneIncoming />}
      className={className}
      action={
        <Link
          href="/admin/callbacks"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Open desk <ArrowRight className="size-3.5" />
        </Link>
      }
    >
      {loading ? (
        <RowsSkeleton rows={3} />
      ) : leads.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 />}
          title="No pending callbacks"
          body="New callback, Rx quote, and waitlist inquiries stream in live."
        />
      ) : (
        <ul className="divide-y divide-border/70">
          {leads.slice(0, 6).map((lead) => {
            const slaDue =
              lead.slaDueAt || new Date(Date.parse(lead.createdAt) + 30 * 60_000).toISOString();
            return (
              <li
                key={lead.id}
                className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 transition-colors hover:bg-muted/40 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-semibold">{lead.name}</span>
                    <LeadTypeBadge type={lead.leadType} />
                    {lead.prescriptionFileId && (
                      <span className="inline-flex items-center gap-1 rounded bg-aqua px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                        <FileText className="size-3" /> Rx
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                    <span>{formatPhone(lead.phone)}</span>
                    {lead.area && (
                      <>
                        <span aria-hidden>·</span>
                        <span className="truncate">{lead.area}</span>
                      </>
                    )}
                    {lead.serviceCategory && (
                      <>
                        <span aria-hidden>·</span>
                        <span className="truncate font-medium text-foreground/80">{lead.serviceCategory}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <SlaCountdown dueAt={slaDue} warnRemainingMin={12} label="30m" nowMs={nowMs} compact />
                  <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => onConvert(lead)}>
                    Convert
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
