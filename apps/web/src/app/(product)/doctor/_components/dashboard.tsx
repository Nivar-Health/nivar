"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FilePenLine,
  Filter,
  HeartPulse,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Siren,
  Stethoscope,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ClinicalVisitTracker } from "@/components/doctor/clinical-visit-tracker";
import { DutyStatusControl, RmpCredentialsChip } from "@/components/doctor/duty-status-control";
import {
  News2Badge,
  SeverityBadge,
  SlaTimerBadge,
  formatWaitDuration,
  isSameISTDay,
  istGreeting,
} from "@/components/doctor/severity-badge";
import { EcgMonitor } from "@/components/live/ecg-monitor";
import { StatusBadge } from "@/components/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/user-menu";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import { firstName, formatDate, formatDayLong, formatTime, slotLabel, todayISO } from "@/lib/format";
import { populated, type AlertSeverity, type Booking, type ClinicalAlert } from "@/lib/types";
import { cn } from "@/lib/utils";
import { GENDER_SHORT } from "./clinical";
import { statusAt, useDoctorQueue, useLiveFeed, useNow, type QueueBooking } from "./hooks";
import { vitalRows, vitalTextClass } from "./vitals";

// ---------------------------------------------------------------------------
// Filter Types & Helpers (IST-pinned via format.ts / severity-badge.tsx)
// ---------------------------------------------------------------------------

type LaneFilter = "all" | "stat" | "live" | "prewarm" | "signoff" | "completed";
type SeverityFilter = "all" | AlertSeverity;
type DateScope = "all" | "today";

const VALID_LANES = new Set<LaneFilter>(["all", "stat", "live", "prewarm", "signoff", "completed"]);
const VALID_SEVERITIES = new Set<SeverityFilter>(["all", "critical", "warning", "none"]);

function parseLane(raw: string | null): LaneFilter {
  return raw && VALID_LANES.has(raw as LaneFilter) ? (raw as LaneFilter) : "all";
}

function parseSeverity(raw: string | null): SeverityFilter {
  return raw && VALID_SEVERITIES.has(raw as SeverityFilter) ? (raw as SeverityFilter) : "all";
}

function parseDateScope(raw: string | null): DateScope {
  return raw === "today" ? "today" : "all";
}

function doctorShortName(name: string | undefined): string {
  if (!name) return "Doctor";
  return `Dr. ${firstName(name)}`;
}

function slotStart(b: Booking): string {
  if (b.slot === "express") return "Earliest";
  return slotLabel(b.slot.split("-")[0]);
}

function patientLine(b: Booking): string {
  return `${b.patient.age}${GENDER_SHORT[b.patient.gender]} · ${b.address.area}`;
}

function workspaceHref(b: Booking) {
  return `/doctor/consults/${b.id}`;
}

function liveWaitSec(b: QueueBooking, fetchedAt: number, now: number): number {
  const delta = Math.max(0, Math.floor((now - fetchedAt) / 1000));
  return Math.max(0, b.waitSec + delta);
}

function effectiveSeverity(b: Booking): AlertSeverity {
  if (b.highestAlertSeverity) return b.highestAlertSeverity;
  const evalResult = evaluateClinicalAlerts(b.vitals, b.ecg);
  return evalResult.highestSeverity;
}

function matchesBookingSearch(b: Booking, q: string): boolean {
  if (!q) return true;
  const nurse = populated(b.nurse);
  const haystack = [
    b.patient.name,
    b.code,
    b.address?.area,
    b.address?.line1,
    nurse?.name,
    b.report?.diagnosis,
    b.clinicalReport?.diagnosisText,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}

function isVisitTodayIST(b: Booking, todayIst: string, nowDate: Date): boolean {
  if (b.scheduledDate === todayIst) return true;
  if (b.status === "completed") {
    const at = statusAt(b, "completed") ?? (b.report?.publishedAt ? Date.parse(b.report.publishedAt) : null);
    if (at && isSameISTDay(at, nowDate)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Interactive Click-to-Filter KPI Tile
// ---------------------------------------------------------------------------

function Kpi({
  label,
  value,
  sub,
  icon,
  tone = "default",
  active = false,
  onClick,
  className,
}: {
  className?: string;
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  tone?: "default" | "live" | "warn" | "stat";
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "group relative flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-2xl border bg-card p-4 text-left shadow-soft transition-all outline-none hover:border-primary/50 hover:shadow-md focus-ring",
        className,
        tone === "stat" && value !== "0" && "border-2 border-[#DC2626] bg-[#FDE8E8]/55 hover:border-[#DC2626]",
        tone === "live" && value !== "0" && "border-[#147A74]",
        tone === "warn" && value !== "0" && "border-[#D97706]/60",
        active && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
    >
      <div className="flex min-h-6 w-full items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-muted-foreground">{label}</span>
        <span
          className={cn(
            "hidden size-8 shrink-0 place-items-center rounded-lg transition-colors sm:grid [&_svg]:size-4",
            tone === "stat" && value !== "0"
              ? "bg-[#DC2626] text-white"
              : tone === "live" && value !== "0"
                ? "bg-[#147A74] text-white"
                : active
                  ? "bg-primary text-white"
                  : "border border-border bg-card text-foreground group-hover:border-primary/40",
          )}
        >
          {icon}
        </span>
      </div>
      <div className="flex items-baseline gap-2">
        <span
          className={cn(
            "font-display text-[30px] leading-none tabular-nums",
            tone === "stat" && value !== "0" && "text-[#9B1C1C]",
          )}
        >
          {value}
        </span>
        {tone === "live" && value !== "0" && <span className="live-dot size-2 text-signal" aria-hidden />}
      </div>
      <span className="w-full text-xs text-muted-foreground sm:truncate">
        {active ? "Filtered · click to show all" : sub}
      </span>
    </button>
  );
}

function SectionHeader({
  title,
  count,
  badge,
  icon,
  action,
}: {
  title: string;
  count?: number;
  badge?: React.ReactNode;
  icon: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight [&_svg]:size-4">
          {icon}
          {title}
        </h2>
        {typeof count === "number" && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">
            {count}
          </span>
        )}
        {badge}
      </div>
      {action}
    </div>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed bg-card/60 px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lane 0 — STAT / Red-Flag Clinical Alerts
// ---------------------------------------------------------------------------

function StatAlertCard({
  booking,
  waitSec,
  onAckClick,
}: {
  booking: QueueBooking;
  waitSec: number;
  onAckClick: (b: QueueBooking) => void;
}) {
  const nurse = populated(booking.nurse);
  const evalResult = evaluateClinicalAlerts(booking.vitals, booking.ecg);
  const criticalSummary =
    evalResult.alerts.find((a) => a.severity === "critical")?.message ??
    evalResult.alerts[0]?.message ??
    "Critical clinical threshold triggered — immediate physician review required.";

  const rows = vitalRows(booking.vitals, booking.ecg?.heartRate).filter((r) =>
    ["bp", "hr", "spo2", "sugar"].includes(r.key),
  );

  return (
    <article
      role="alert"
      aria-live="assertive"
      className="flex flex-col gap-3 rounded-2xl border-2 border-[#DC2626] bg-[#FDE8E8]/85 p-4 text-[#9B1C1C] shadow-soft"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#DC2626] text-white">
            <AlertTriangle className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityBadge tier="stat" label="LANE 0 · STAT" size="xs" />
              <News2Badge
                score={booking.news2Score ?? evalResult.news2Score}
                severity="critical"
                hasSingleParameter3={evalResult.hasSingleParameter3}
                size="xs"
              />
              <span className="rounded-full bg-white/80 px-2 py-0.5 font-mono text-[11px] font-bold text-[#9B1C1C] tabular-nums ring-1 ring-[#DC2626]/30">
                ELAPSED {formatWaitDuration(waitSec)}
              </span>
            </div>
            <h3 className="mt-1.5 text-base font-bold text-[#7F1D1D]">
              {booking.patient.name}{" "}
              <span className="font-mono text-xs font-medium opacity-80">
                · {booking.code} · {patientLine(booking)}
              </span>
            </h3>
            <p className="mt-0.5 text-[13px] font-medium text-[#9B1C1C]">{criticalSummary}</p>
            {nurse && (
              <p className="mt-0.5 text-xs opacity-80">
                Bedside RN: <strong className="font-semibold">{nurse.name}</strong>
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onAckClick(booking)}
            className="h-9 border-[#DC2626]/45 bg-white text-[#7F1D1D] hover:bg-white/90"
          >
            Acknowledge Alert
          </Button>
          <Link
            href={workspaceHref(booking)}
            className={cn(
              buttonVariants({ size: "sm" }),
              "h-9 bg-[#DC2626] px-3.5 text-white hover:bg-[#B91C1C] visited:text-white",
            )}
          >
            <Siren className="size-4" />
            Open STAT Consult
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>

      {/* Live Visit Progress Strip */}
      <ClinicalVisitTracker
        booking={booking}
        compact
        className="rounded-xl border border-[#DC2626]/20 bg-white/75 px-3 py-2 text-foreground"
      />

      {/* Critical vital readout tiles */}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {rows.map((r) => (
          <div
            key={r.key}
            title={r.breakdown ?? undefined}
            className={cn(
              "min-w-0 overflow-hidden rounded-xl border px-3 py-1.5",
              r.critical ? "border-[#DC2626] bg-white" : "border-[#DC2626]/20 bg-white/75",
            )}
          >
            <dt className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase text-[#7F1D1D]/75">
              <span className="truncate">{r.shortLabel}</span>
              {(r.readingCount ?? 0) > 1 && (
                <span className="shrink-0 rounded-full bg-[#FDE8E8] px-1.5 py-px text-[9px] font-bold text-[#9B1C1C] normal-case">
                  Avg {r.readingCount}
                </span>
              )}
            </dt>
            <dd className="flex flex-wrap items-baseline gap-x-1">
              <span className="text-sm font-bold text-[#7F1D1D] tabular-nums">{r.value ?? "--"}</span>
              {r.value && <span className="text-[10px] text-[#7F1D1D]/75">{r.unit}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Lane 1 — Live RN Waiting (`consult`)
// ---------------------------------------------------------------------------

function LiveWaitingCard({
  booking,
  waitSec,
  highlight,
}: {
  booking: QueueBooking;
  waitSec: number;
  highlight: boolean;
}) {
  const ecg = useLiveFeed(booking.id, "ecg");
  const nurse = populated(booking.nurse);
  const evalResult = evaluateClinicalAlerts(booking.vitals, booking.ecg);
  const rows = vitalRows(booking.vitals, ecg.heartRate).filter((r) => ["bp", "hr", "spo2", "sugar"].includes(r.key));
  const showEcg = booking.serviceCodes.includes("ECG") || ecg.live;
  const started = statusAt(booking, "consult");
  const breached = waitSec >= 300;
  const atRisk = !breached && waitSec >= 180;

  return (
    <article
      className={cn(
        "@container/live relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-soft",
        breached
          ? "border-2 border-[#DC2626]"
          : atRisk
            ? "border-[1.5px] border-[#D97706]"
            : "border-[#147A74]",
        highlight && "animate-in ring-4 ring-primary/15 duration-700 fade-in slide-in-from-bottom-3",
      )}
    >
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px] font-semibold",
          breached
            ? "bg-[#FDE8E8] text-[#9B1C1C]"
            : atRisk
              ? "bg-[#FEF3C7] text-[#92400E]"
              : "bg-primary text-primary-foreground",
        )}
      >
        <span className="flex items-center gap-2">
          <span className="live-dot size-2 text-signal" aria-hidden />
          RN &amp; Patient waiting for live video consult
        </span>
        <div className="flex items-center gap-2">
          {started && (
            <span className="hidden text-xs opacity-80 tabular-nums sm:inline">
              Since {formatTime(started)}
            </span>
          )}
          <SlaTimerBadge waitSec={waitSec} warnSec={180} breachSec={300} prefix="WAIT" />
        </div>
      </div>

      <div className="border-b border-border/60 bg-muted/25 px-4 py-2">
        <ClinicalVisitTracker booking={booking} compact />
      </div>

      <div className={cn("grid gap-4 p-4", showEcg && "@2xl/live:grid-cols-[minmax(0,0.9fr)_minmax(0,1.25fr)]")}>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-3">
              <UserAvatar name={booking.patient.name} size="lg" />
              <div className="min-w-0">
                <p className="line-clamp-1 text-[15px] leading-snug font-semibold">{booking.patient.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {booking.code} · {patientLine(booking)}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {nurse ? `RN ${nurse.name} at bedside` : "Bedside RN ready"}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <News2Badge
                    score={booking.news2Score ?? evalResult.news2Score}
                    severity={booking.highestAlertSeverity ?? evalResult.highestSeverity}
                    hasSingleParameter3={evalResult.hasSingleParameter3}
                    size="xs"
                  />
                </div>
              </div>
            </div>
          </div>

          <dl className={cn("grid grid-cols-2 gap-2 @lg/live:grid-cols-4", showEcg && "@2xl/live:grid-cols-2")}>
            {rows.map((r) => {
              const abnormal = r.critical || (r.assessment && r.assessment.level !== "normal");
              return (
                <div
                  key={r.key}
                  title={r.breakdown ?? undefined}
                  className={cn(
                    "flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card px-2.5 py-1.5",
                    r.critical
                      ? "border-[#DC2626] bg-[#FDE8E8]/60"
                      : abnormal
                        ? "border-current/30"
                        : "border-border",
                    abnormal && vitalTextClass(r.assessment, r.critical),
                  )}
                >
                  <dt className="flex items-center justify-between gap-1 text-[11px] font-medium text-muted-foreground">
                    <span className="truncate">{r.shortLabel}</span>
                    {r.critical ? (
                      <span className="text-[10px] font-bold text-[#9B1C1C]">CRIT</span>
                    ) : (r.readingCount ?? 0) > 1 ? (
                      <span className="shrink-0 rounded-full bg-[#E6F4F3] px-1 py-px text-[9px] font-bold text-[#0F5C58]">
                        Avg {r.readingCount}
                      </span>
                    ) : abnormal ? (
                      <span className={cn("shrink-0 text-[10px] font-semibold", vitalTextClass(r.assessment))}>
                        {r.assessment?.label}
                      </span>
                    ) : null}
                  </dt>
                  <dd className="flex flex-wrap items-baseline gap-x-1">
                    <span
                      className={cn(
                        "text-[15px] font-semibold tabular-nums",
                        r.value === null ? "text-muted-foreground/60" : vitalTextClass(r.assessment, r.critical),
                      )}
                    >
                      {r.value ?? "--"}
                    </span>
                    {r.value !== null && <span className="text-[11px] text-muted-foreground">{r.unit}</span>}
                  </dd>
                </div>
              );
            })}
          </dl>

          <div className="mt-auto flex">
            <Link
              href={workspaceHref(booking)}
              className={cn(buttonVariants({ size: "lg" }), "h-10 w-full px-3.5")}
            >
              <Video />
              Join Video Consult
              <ArrowRight />
            </Link>
          </div>
        </div>
        {showEcg && <EcgMonitor feed={ecg.feed} heartRate={ecg.heartRate} height={192} className="rounded-xl" />}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Lane 2 — RN Pre-Warm (`testing` / `arrived` / `en_route` / `assigned`)
// ---------------------------------------------------------------------------

function PreWarmRow({
  booking,
  starting,
  onStartConsult,
}: {
  booking: QueueBooking;
  starting: boolean;
  onStartConsult: (b: QueueBooking) => void;
}) {
  const canStartConsult = booking.status === "testing";
  const evalResult = evaluateClinicalAlerts(booking.vitals, booking.ecg);
  const hasAnyVital = Boolean(booking.vitals?.bpSystolic || booking.vitals?.heartRate || booking.vitals?.spo2);

  return (
    <li className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-soft">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex w-[64px] shrink-0 flex-col pt-0.5">
            <span className="text-[13px] font-semibold whitespace-nowrap tabular-nums">{slotStart(booking)}</span>
            <span className="text-[11px] text-muted-foreground">
              {booking.scheduledDate === todayISO() ? "Today" : formatDate(booking.scheduledDate)}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-semibold">{booking.patient.name}</p>
              <span className="font-mono text-[11px] text-muted-foreground">{booking.code}</span>
              <StatusBadge status={booking.status} size="sm" />
              {hasAnyVital && (
                <News2Badge
                  score={booking.news2Score ?? evalResult.news2Score}
                  severity={booking.highestAlertSeverity ?? evalResult.highestSeverity}
                  size="xs"
                />
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{patientLine(booking)}</p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {canStartConsult && (
            <Button
              type="button"
              size="sm"
              disabled={starting}
              onClick={() => onStartConsult(booking)}
              className="h-9 px-3"
            >
              {starting ? <Loader2 className="size-3.5 animate-spin" /> : <Video className="size-3.5" />}
              Start Video Consult
            </Button>
          )}
          <Link
            href={workspaceHref(booking)}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-9 px-3")}
          >
            Pre-read chart
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>

      <ClinicalVisitTracker booking={booking} compact className="border-t border-border/60 pt-2.5" />
    </li>
  );
}

// ---------------------------------------------------------------------------
// Lane 3 — Async Report Sign-Off (`reporting`) & Completed
// ---------------------------------------------------------------------------

function ReportRow({ booking, waitSec }: { booking: QueueBooking; waitSec: number }) {
  const mins = Math.floor(waitSec / 60);
  const overdue = mins >= 30;
  return (
    <li
      className={cn(
        "flex flex-col gap-2.5 rounded-2xl border bg-card p-3.5 shadow-soft",
        overdue && "border-[1.5px] border-[#D97706] bg-[#FEF3C7]/25",
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-xl border",
            overdue ? "border-[#D97706] bg-[#FEF3C7] text-[#92400E]" : "border-border bg-card text-foreground",
          )}
        >
          <FilePenLine className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-semibold">{booking.patient.name}</p>
            <span className="font-mono text-xs text-muted-foreground">
              {booking.code} · {patientLine(booking)}
            </span>
            {overdue ? (
              <SeverityBadge tier="high" label={`OVERDUE ${mins}M`} size="xs" />
            ) : (
              <SeverityBadge tier="async" label={`TAT ${mins}M`} size="xs" />
            )}
          </div>
          <p className={cn("mt-0.5 truncate text-xs", overdue ? "font-medium text-[#92400E]" : "text-muted-foreground")}>
            {booking.report?.diagnosis ? `Draft: ${booking.report.diagnosis}` : "No draft yet"} · pending{" "}
            <span className="tabular-nums">{formatWaitDuration(waitSec)}</span>
          </p>
        </div>
        <Link href={workspaceHref(booking)} className={cn(buttonVariants({ size: "sm" }), "h-9 shrink-0 px-3.5")}>
          Sign &amp; Publish
        </Link>
      </div>
      <ClinicalVisitTracker booking={booking} compact className="border-t border-border/60 pt-2" />
    </li>
  );
}

function CompletedRow({ booking }: { booking: Booking }) {
  const at =
    statusAt(booking, "completed") ??
    (booking.report?.publishedAt ? new Date(booking.report.publishedAt).getTime() : null);
  return (
    <li>
      <Link
        href={workspaceHref(booking)}
        className="group/row flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors outline-none hover:bg-muted/70 focus-ring"
      >
        <CheckCircle2 className="size-4 shrink-0 text-success" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-sm font-medium">{booking.patient.name}</p>
            {booking.report?.contentSha256 && (
              <span title="Verified Signed Record" className="text-[#166534]">
                <ShieldCheck className="size-3.5" />
              </span>
            )}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {booking.report?.diagnosis ?? "Signed clinical report"}
          </p>
        </div>
        <span className="shrink-0 text-right text-[11px] text-muted-foreground tabular-nums">
          {at ? (isSameISTDay(at) ? formatTime(at) : formatDate(at)) : ""}
        </span>
      </Link>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export function DoctorDashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const {
    lane0Stat,
    lane1LiveWaiting,
    lane2PreWarm,
    lane3AsyncSignoff,
    summary,
    completed,
    fetchedAt,
    loading,
    error,
    reload,
    justWentLive,
  } = useDoctorQueue({ includeCompleted: true });
  const now = useNow(1000);

  // URL-synced filters (#9)
  const lane = parseLane(searchParams.get("lane"));
  const severity = parseSeverity(searchParams.get("severity"));
  const dateScope = parseDateScope(searchParams.get("date"));
  const [searchInput, setSearchInput] = useState(() => searchParams.get("q") ?? "");

  const updateFilterParams = useCallback(
    (patch: { lane?: LaneFilter; severity?: SeverityFilter; date?: DateScope; q?: string }) => {
      const sp = new URLSearchParams(searchParams.toString());
      if (patch.lane !== undefined) {
        if (patch.lane === "all") sp.delete("lane");
        else sp.set("lane", patch.lane);
      }
      if (patch.severity !== undefined) {
        if (patch.severity === "all") sp.delete("severity");
        else sp.set("severity", patch.severity);
      }
      if (patch.date !== undefined) {
        if (patch.date === "all") sp.delete("date");
        else sp.set("date", patch.date);
      }
      if (patch.q !== undefined) {
        if (!patch.q.trim()) sp.delete("q");
        else sp.set("q", patch.q.trim());
      }
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const toggleLane = useCallback(
    (target: LaneFilter) => {
      updateFilterParams({ lane: lane === target ? "all" : target });
    },
    [lane, updateFilterParams],
  );

  const clearAllFilters = useCallback(() => {
    setSearchInput("");
    router.replace(pathname, { scroll: false });
  }, [pathname, router]);

  const [doneExpanded, setDoneExpanded] = useState(true);
  const [showAllDone, setShowAllDone] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);

  // Quick Acknowledge modal state for Lane 0 STAT alerts
  const [ackBooking, setAckBooking] = useState<Booking | null>(null);
  const [ackAlert, setAckAlert] = useState<ClinicalAlert | null>(null);
  const [ackAction, setAckAction] = useState<"acknowledged" | "er_escalated">("acknowledged");
  const [ackNote, setAckNote] = useState("");
  const [ackLoading, setAckLoading] = useState(false);

  const dateNow = useMemo(() => new Date(now), [now]);
  const todayIst = todayISO();
  const queryNorm = searchInput.trim().toLowerCase();

  const matchesActiveFilters = useCallback(
    (b: Booking) => {
      if (dateScope === "today" && !isVisitTodayIST(b, todayIst, dateNow)) return false;
      if (severity !== "all" && effectiveSeverity(b) !== severity) return false;
      if (queryNorm && !matchesBookingSearch(b, queryNorm)) return false;
      return true;
    },
    [dateScope, todayIst, dateNow, severity, queryNorm],
  );

  const filteredLane0 = useMemo(() => lane0Stat.filter(matchesActiveFilters), [lane0Stat, matchesActiveFilters]);
  const filteredLane1 = useMemo(
    () => lane1LiveWaiting.filter(matchesActiveFilters),
    [lane1LiveWaiting, matchesActiveFilters],
  );
  const filteredLane2 = useMemo(() => lane2PreWarm.filter(matchesActiveFilters), [lane2PreWarm, matchesActiveFilters]);
  const filteredLane3 = useMemo(
    () => lane3AsyncSignoff.filter(matchesActiveFilters),
    [lane3AsyncSignoff, matchesActiveFilters],
  );
  const filteredCompleted = useMemo(
    () => completed.filter(matchesActiveFilters),
    [completed, matchesActiveFilters],
  );

  const completedToday = useMemo(
    () =>
      completed.filter((b) => {
        const at = statusAt(b, "completed") ?? (b.report?.publishedAt ? Date.parse(b.report.publishedAt) : null);
        return isSameISTDay(at, dateNow);
      }),
    [completed, dateNow],
  );

  const overdueReports = useMemo(
    () => lane3AsyncSignoff.filter((b) => liveWaitSec(b, fetchedAt, now) >= 1800).length,
    [lane3AsyncSignoff, fetchedAt, now],
  );

  // Clinical Safety Guard: never silently hide STAT alerts outside the active date/lane/severity filter!
  const hiddenStatCount = useMemo(() => {
    if (lane0Stat.length === 0) return 0;
    const shownStat = lane === "all" || lane === "stat" ? filteredLane0.length : 0;
    return Math.max(0, lane0Stat.length - shownStat);
  }, [lane0Stat.length, lane, filteredLane0.length]);

  const hiddenLiveByDateCount = useMemo(() => {
    if (dateScope !== "today" || lane1LiveWaiting.length === 0) return 0;
    return lane1LiveWaiting.filter((b) => !isVisitTodayIST(b, todayIst, dateNow)).length;
  }, [dateScope, lane1LiveWaiting, todayIst, dateNow]);

  const totalUnfiltered =
    lane0Stat.length + lane1LiveWaiting.length + lane2PreWarm.length + lane3AsyncSignoff.length + completed.length;

  const totalVisible =
    (lane === "all" || lane === "stat" ? filteredLane0.length : 0) +
    (lane === "all" || lane === "live" ? filteredLane1.length : 0) +
    (lane === "all" || lane === "prewarm" ? filteredLane2.length : 0) +
    (lane === "all" || lane === "signoff" ? filteredLane3.length : 0) +
    (lane === "all" || lane === "completed" ? filteredCompleted.length : 0);

  const hasFilters = lane !== "all" || severity !== "all" || dateScope !== "all" || queryNorm.length > 0;

  const startConsultFromPreWarm = async (b: QueueBooking) => {
    setStartingId(b.id);
    try {
      await api.post<{ booking: Booking }>(`/bookings/${b.id}/status`, { status: "consult" });
      toast.success(`Video consult started for ${b.patient.name}`);
      router.push(workspaceHref(b));
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't start video consult."));
    } finally {
      setStartingId(null);
    }
  };

  const openStatAck = async (b: QueueBooking) => {
    setAckLoading(true);
    try {
      const { booking: full } = await api.get<{ booking: Booking }>(`/bookings/${b.id}`);
      const open = (full.alerts ?? []).filter((a) => !a.resolvedAt);
      const primary = open.find((a) => a.severity === "critical") ?? open[0] ?? null;
      if (!primary) {
        toast.info("No open alerts remain on this visit.");
        reload();
        return;
      }
      setAckBooking(full);
      setAckAlert(primary);
      setAckAction("acknowledged");
      setAckNote("");
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't load clinical alerts for this visit."));
    } finally {
      setAckLoading(false);
    }
  };

  const submitStatAck = async () => {
    if (!ackBooking || !ackAlert || ackNote.trim().length < 3) return;
    setAckLoading(true);
    try {
      await api.post(`/bookings/${ackBooking.id}/alerts/${ackAlert.id}/ack`, {
        resolutionNote: ackNote.trim(),
        action: ackAction,
      });
      toast.success(ackAction === "er_escalated" ? "ER / 108 escalation recorded" : "Clinical alert acknowledged");
      setAckBooking(null);
      setAckAlert(null);
      setAckNote("");
      reload();
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't acknowledge alert."));
    } finally {
      setAckLoading(false);
    }
  };

  const activeLiveTotal = lane0Stat.length + lane1LiveWaiting.length;
  const doneList = showAllDone || lane === "completed" ? filteredCompleted.slice(0, 30) : filteredCompleted.slice(0, 6);

  const showLane0 = (lane === "all" || lane === "stat") && filteredLane0.length > 0;
  const showLane1 = lane === "all" || lane === "live";
  const showLane2 = lane === "all" || lane === "prewarm";
  const showLane3 = lane === "all" || lane === "signoff";
  const showCompleted = lane === "all" || lane === "completed";
  const singleColumnFiltered = lane !== "all";

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5">
      {/* Header with IST Greeting, RMP Credentials Chip (MBBS supported), and Duty Status Control */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">{formatDayLong(dateNow)} · IST</p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="font-display text-[26px] leading-tight sm:text-[32px]">
              {istGreeting(dateNow)}, {doctorShortName(user?.name)}
            </h1>
            <RmpCredentialsChip doctor={user} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {loading
              ? "Loading 4-lane clinical triage queue..."
              : lane0Stat.length > 0
                ? `${lane0Stat.length} STAT clinical ${lane0Stat.length === 1 ? "alert requires" : "alerts require"} immediate review.`
                : lane1LiveWaiting.length > 0
                  ? `${lane1LiveWaiting.length} bedside ${lane1LiveWaiting.length === 1 ? "RN is" : "RNs are"} waiting for live video consult.`
                  : lane3AsyncSignoff.length > 0
                    ? `${lane3AsyncSignoff.length} clinical ${lane3AsyncSignoff.length === 1 ? "report awaits" : "reports await"} your signature.`
                    : "Your triage queue is clear. Live bedside visits appear automatically."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <DutyStatusControl role="doctor" activeLiveCount={activeLiveTotal} />
          <Button variant="outline" size="sm" onClick={reload} className="h-9 px-3">
            <RefreshCw className="size-3.5" /> Refresh
          </Button>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-danger/30 bg-card px-4 py-3 text-sm text-danger">{error}</div>
      )}

      {/* Interactive Click-to-Filter KPI Strip */}
      <section aria-label="Clinical queue summary" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {loading ? (
          Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-[112px] rounded-2xl" />)
        ) : (
          <>
            <Kpi
              label="Lane 0 · STAT Alerts"
              value={String(lane0Stat.length)}
              sub={lane0Stat.length ? "Critical NEWS2 / red flag" : "No critical alerts"}
              icon={<AlertTriangle />}
              tone="stat"
              active={lane === "stat"}
              onClick={() => toggleLane("stat")}
            />
            <Kpi
              label="Lane 1 · Live Waiting"
              value={String(lane1LiveWaiting.length)}
              sub={lane1LiveWaiting.length ? "Oldest waiting RN first" : "No waiting video consults"}
              icon={<HeartPulse />}
              tone="live"
              active={lane === "live"}
              onClick={() => toggleLane("live")}
            />
            <Kpi
              label="Lane 2 · RN Pre-Warm"
              value={String(lane2PreWarm.length)}
              sub="Capturing vitals / en route"
              icon={<Clock />}
              active={lane === "prewarm"}
              onClick={() => toggleLane("prewarm")}
            />
            <Kpi
              label="Lane 3 · Async Sign-Off"
              value={String(lane3AsyncSignoff.length)}
              sub={overdueReports > 0 ? `${overdueReports} overdue (>30m TAT)` : "Pending RMP signature"}
              icon={<FilePenLine />}
              tone={overdueReports > 0 ? "warn" : "default"}
              active={lane === "signoff"}
              onClick={() => toggleLane("signoff")}
            />
            <Kpi
              label="Completed Today (IST)"
              value={String(Math.max(summary.completedToday, completedToday.length))}
              sub={`${completed.length} total signed reports`}
              icon={<CheckCircle2 />}
              active={lane === "completed"}
              onClick={() => toggleLane("completed")}
              className="col-span-2 md:col-span-1"
            />
          </>
        )}
      </section>

      {/* Doctor Queue Filter Bar (#9) */}
      <section
        aria-label="Filter clinical queue"
        className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-soft"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Lane quick-filter pills */}
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by triage lane">
            {(
              [
                { id: "all", label: "All", count: totalUnfiltered },
                { id: "stat", label: "STAT", count: lane0Stat.length, stat: true },
                { id: "live", label: "Live Waiting", count: lane1LiveWaiting.length },
                { id: "prewarm", label: "Pre-Warm", count: lane2PreWarm.length },
                { id: "signoff", label: "Async Sign-Off", count: lane3AsyncSignoff.length },
                { id: "completed", label: "Completed", count: completed.length },
              ] as const
            ).map((pill) => {
              const active = lane === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateFilterParams({ lane: pill.id })}
                  className={cn(
                    "nv-touch inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors outline-none focus-ring",
                    active
                      ? "stat" in pill && pill.stat
                        ? "border-[#DC2626] bg-[#DC2626] text-white"
                        : "border-primary bg-primary text-white"
                      : "stat" in pill && pill.stat && pill.count > 0
                        ? "border-[#DC2626]/45 bg-[#FDE8E8]/70 text-[#9B1C1C] hover:bg-[#FDE8E8]"
                        : "border-border bg-background text-foreground hover:bg-muted",
                  )}
                >
                  <span>{pill.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums",
                      active ? "bg-white/20 text-white" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Date Scope Toggle: Today (IST) vs All dates */}
          <div
            role="group"
            aria-label="Date scope"
            className="inline-flex shrink-0 items-center rounded-xl border border-border bg-muted/60 p-0.5"
          >
            <button
              type="button"
              aria-pressed={dateScope === "today"}
              onClick={() => updateFilterParams({ date: "today" })}
              className={cn(
                "nv-touch inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors",
                dateScope === "today" ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Calendar className="size-3" aria-hidden />
              Today (IST)
            </button>
            <button
              type="button"
              aria-pressed={dateScope === "all"}
              onClick={() => updateFilterParams({ date: "all" })}
              className={cn(
                "nv-touch inline-flex h-7 items-center rounded-lg px-2.5 text-xs font-semibold transition-colors",
                dateScope === "all" ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              All dates
            </button>
          </div>
        </div>

        {/* Search + Red-Flag Severity Select + Result Count */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-0 flex-1 basis-full sm:min-w-[220px] sm:basis-auto">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(e) => {
                const next = e.target.value;
                setSearchInput(next);
                updateFilterParams({ q: next });
              }}
              placeholder="Search patient, code, area, nurse"
              aria-label="Search doctor queue"
              className="h-11 bg-background pr-10 pl-8 md:h-9 md:pr-8 md:text-xs"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput("");
                  updateFilterParams({ q: "" });
                }}
                className="absolute top-1/2 right-0.5 grid size-10 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground md:right-2 md:size-5"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <div className="relative flex items-center">
            <Filter className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
            <select
              aria-label="Filter by clinical severity"
              value={severity}
              onChange={(e) => updateFilterParams({ severity: e.target.value as SeverityFilter })}
              className="h-11 appearance-none rounded-lg border border-input bg-background pr-7 pl-8 text-base font-medium text-foreground outline-none focus-visible:border-ring focus-ring md:h-9 md:text-xs"
            >
              <option value="all">Any red-flag severity</option>
              <option value="critical">Critical (STAT / NEWS2 ≥7)</option>
              <option value="warning">Warning (NEWS2 5–6)</option>
              <option value="none">Routine / Stable</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 size-3.5 text-muted-foreground" />
          </div>

          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              Showing <strong className="font-semibold text-foreground">{totalVisible}</strong> of {totalUnfiltered}
            </span>
            {hasFilters && (
              <Button type="button" variant="ghost" size="sm" onClick={clearAllFilters} className="h-8 px-2.5 text-xs">
                <X className="size-3.5" /> Clear filters
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* Clinical Safety Guard: NEVER let filters silently hide STAT alerts or off-date Live Waiting consults */}
      {!loading && (hiddenStatCount > 0 || hiddenLiveByDateCount > 0) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#DC2626] bg-[#FDE8E8] px-4 py-3 text-xs font-semibold text-[#9B1C1C]"
        >
          <span className="flex items-center gap-2">
            <Siren className="size-4 shrink-0" aria-hidden />
            {hiddenStatCount > 0
              ? `${hiddenStatCount} STAT clinical ${hiddenStatCount === 1 ? "alert exists" : "alerts exist"} outside your active filter.`
              : `${hiddenLiveByDateCount} live waiting ${hiddenLiveByDateCount === 1 ? "visit is" : "visits are"} outside Today (IST).`}
          </span>
          <div className="flex items-center gap-2">
            {hiddenStatCount > 0 && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setSearchInput("");
                  updateFilterParams({ lane: "stat", severity: "all", date: "all", q: "" });
                }}
                className="h-8 bg-[#DC2626] px-3 text-xs text-white hover:bg-[#B91C1C]"
              >
                Show STAT alerts
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={clearAllFilters}
              className="h-8 border-[#DC2626]/40 bg-white px-3 text-xs text-[#9B1C1C] hover:bg-white/90"
            >
              Show all dates &amp; lanes
            </Button>
          </div>
        </div>
      )}

      {/* LANE 0 — Top-Pinned STAT / Red-Flag Clinical Alerts */}
      {!loading && showLane0 && (
        <section className="flex flex-col gap-3" aria-label="Lane 0 STAT red-flag alerts">
          <SectionHeader
            title="Lane 0 — STAT / Red-Flag Clinical Alerts"
            count={filteredLane0.length}
            icon={<Siren className="text-[#DC2626]" />}
            badge={<SeverityBadge tier="stat" label="IMMEDIATE ACTION" size="xs" />}
          />
          <div className="flex flex-col gap-3">
            {filteredLane0.map((b) => (
              <StatAlertCard
                key={b.id}
                booking={b}
                waitSec={liveWaitSec(b, fetchedAt, now)}
                onAckClick={(target) => void openStatAck(target)}
              />
            ))}
          </div>
        </section>
      )}

      {!loading && lane === "stat" && filteredLane0.length === 0 && (
        <EmptyRow>No STAT clinical alerts match the current filter.</EmptyRow>
      )}

      {/* Main 2-column grid for Lanes 1, 2, 3 + Completed (expands to full width when single lane selected) */}
      {(showLane1 || showLane2 || showLane3 || showCompleted) && (
        <div className={cn("grid gap-7", !singleColumnFiltered && "xl:grid-cols-[minmax(0,1fr)_400px]")}>
          {/* Left: Lane 1 (Live Waiting) & Lane 2 (RN Pre-Warm) */}
          {(showLane1 || showLane2) && (
            <div className="flex min-w-0 flex-col gap-7">
              {showLane1 && (
                <section className="flex flex-col gap-3" aria-label="Lane 1 live RN waiting">
                  <SectionHeader
                    title="Lane 1 — Live RN Waiting"
                    count={loading ? undefined : filteredLane1.length}
                    icon={<span className="live-dot size-2 text-signal" />}
                    badge={<SeverityBadge tier="live" label="SLA < 3M · BREACH 5M" size="xs" />}
                  />
                  {loading ? (
                    <Skeleton className="h-[220px] rounded-2xl" />
                  ) : filteredLane1.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card px-6 py-9 text-center">
                      <span className="grid size-10 place-items-center rounded-full border border-border bg-card text-foreground">
                        <Radio className="size-5" />
                      </span>
                      <p className="text-sm font-semibold">
                        {hasFilters ? "No live consults match your filters" : "No RNs waiting for video right now"}
                      </p>
                      <p className="max-w-sm text-xs text-muted-foreground">
                        {hasFilters
                          ? "Adjust or clear filters above to view all active bedside consults."
                          : "When a bedside RN taps Start Consult (or you start from Lane 2 Pre-Warm), the patient appears here sorted by wait time."}
                      </p>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {filteredLane1.map((b) => (
                        <LiveWaitingCard
                          key={b.id}
                          booking={b}
                          waitSec={liveWaitSec(b, fetchedAt, now)}
                          highlight={justWentLive.has(b.id)}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}

              {showLane2 && (
                <section className="flex flex-col gap-3" aria-label="Lane 2 RN pre-warm">
                  <SectionHeader
                    title="Lane 2 — RN Pre-Warm & Incoming"
                    count={loading ? undefined : filteredLane2.length}
                    icon={<Clock className="text-muted-foreground" />}
                    badge={<SeverityBadge tier="stable" label="PRE-READ / START VIDEO" size="xs" />}
                  />
                  {loading ? (
                    <Skeleton className="h-[96px] rounded-2xl" />
                  ) : filteredLane2.length === 0 ? (
                    <EmptyRow>
                      {hasFilters
                        ? "No RN pre-warm visits match your active filters."
                        : "No visits in RN pre-warm or en route right now."}
                    </EmptyRow>
                  ) : (
                    <ul className="flex flex-col gap-2.5">
                      {filteredLane2.map((b) => (
                        <PreWarmRow
                          key={b.id}
                          booking={b}
                          starting={startingId === b.id}
                          onStartConsult={(target) => void startConsultFromPreWarm(target)}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          )}

          {/* Right: Lane 3 (Async Report Sign-Off) + Collapsible Completed */}
          {(showLane3 || showCompleted) && (
            <div className="flex min-w-0 flex-col gap-7">
              {showLane3 && (
                <section className="flex flex-col gap-3" aria-label="Lane 3 async report sign-off">
                  <SectionHeader
                    title="Lane 3 — Async Report Sign-Off"
                    count={loading ? undefined : filteredLane3.length}
                    icon={<FilePenLine className="text-muted-foreground" />}
                    badge={
                      overdueReports > 0 ? (
                        <SeverityBadge tier="high" label={`${overdueReports} OVERDUE`} size="xs" />
                      ) : (
                        <SeverityBadge tier="async" label="30M TAT" size="xs" />
                      )
                    }
                  />
                  {loading ? (
                    <Skeleton className="h-[88px] rounded-2xl" />
                  ) : filteredLane3.length === 0 ? (
                    <EmptyRow>
                      {hasFilters
                        ? "No pending reports match your active filters."
                        : "All clinical reports signed and published."}
                    </EmptyRow>
                  ) : (
                    <ul className="flex flex-col gap-2.5">
                      {filteredLane3.map((b) => (
                        <ReportRow key={b.id} booking={b} waitSec={liveWaitSec(b, fetchedAt, now)} />
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {showCompleted && (
                <section className="flex flex-col gap-3" aria-label="Completed reports">
                  <SectionHeader
                    title={dateScope === "today" ? "Completed Today (IST)" : "Completed Reports"}
                    count={filteredCompleted.length}
                    icon={<Stethoscope className="text-muted-foreground" />}
                    action={
                      lane === "all" ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDoneExpanded((v) => !v)}
                          className="h-7 px-2 text-xs"
                        >
                          {doneExpanded ? (
                            <>
                              Collapse <ChevronUp className="size-3.5" />
                            </>
                          ) : (
                            <>
                              Expand <ChevronDown className="size-3.5" />
                            </>
                          )}
                        </Button>
                      ) : null
                    }
                  />
                  {(doneExpanded || lane === "completed") && (
                    <div className="rounded-2xl border bg-card p-1.5 shadow-soft">
                      {loading ? (
                        <div className="flex flex-col gap-2 p-2">
                          <Skeleton className="h-10" />
                          <Skeleton className="h-10" />
                        </div>
                      ) : doneList.length === 0 ? (
                        <p className="px-3 py-5 text-center text-sm text-muted-foreground">
                          {hasFilters ? "No completed reports match your filters." : "No signed reports completed yet."}
                        </p>
                      ) : (
                        <>
                          <ul className="flex flex-col divide-y divide-border/50">
                            {doneList.map((b) => (
                              <CompletedRow key={b.id} booking={b} />
                            ))}
                          </ul>
                          {lane === "all" && filteredCompleted.length > 6 && (
                            <div className="border-t pt-1.5 text-center">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setShowAllDone((v) => !v)}
                                className="h-8 w-full text-xs"
                              >
                                {showAllDone ? "Show fewer" : `Show all (${Math.min(filteredCompleted.length, 30)})`}
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* Lane 0 Quick Acknowledge / ER Escalation Dialog */}
      <Dialog
        open={ackBooking !== null && ackAlert !== null}
        onOpenChange={(open) => !ackLoading && !open && setAckBooking(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              <AlertTriangle className="size-5 text-[#DC2626]" />
              Close-Loop Alert — {ackBooking?.patient.name} ({ackBooking?.code})
            </DialogTitle>
            <DialogDescription>{ackAlert?.message}</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAckAction("acknowledged")}
                className={cn(
                  "rounded-xl border p-2.5 text-left text-xs font-semibold transition-colors",
                  ackAction === "acknowledged"
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted/50",
                )}
              >
                Acknowledge / Clinical Override
              </button>
              <button
                type="button"
                onClick={() => {
                  setAckAction("er_escalated");
                  if (!ackNote.trim()) {
                    setAckNote("Escalated to 108 ambulance / nearest ER; bedside RN briefed on SBAR handover.");
                  }
                }}
                className={cn(
                  "rounded-xl border p-2.5 text-left text-xs font-semibold transition-colors",
                  ackAction === "er_escalated"
                    ? "border-2 border-[#DC2626] bg-[#FDE8E8] text-[#9B1C1C]"
                    : "border-border text-muted-foreground hover:bg-muted/50",
                )}
              >
                Escalate to 108 / ER
              </button>
            </div>
            <div>
              <label htmlFor="lane0-ack-note" className="mb-1 block text-xs font-semibold">
                Mandatory clinical resolution note
              </label>
              <Textarea
                id="lane0-ack-note"
                value={ackNote}
                onChange={(e) => setAckNote(e.target.value)}
                placeholder="Enter assessment, override rationale, or emergency instructions..."
                className="min-h-24 bg-card text-sm"
              />
            </div>
          </div>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={ackLoading} />}>Cancel</DialogClose>
            <Button
              disabled={ackLoading || ackNote.trim().length < 3}
              onClick={() => void submitStatAck()}
              className={ackAction === "er_escalated" ? "bg-[#DC2626] text-white hover:bg-[#B91C1C]" : undefined}
            >
              {ackLoading && <Loader2 className="size-4 animate-spin" />}
              {ackAction === "er_escalated" ? "Log 108 / ER Escalation" : "Acknowledge Alert"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
