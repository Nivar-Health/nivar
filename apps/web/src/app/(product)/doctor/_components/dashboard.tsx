"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FilePenLine,
  HeartPulse,
  Loader2,
  Radio,
  RefreshCw,
  ShieldCheck,
  Siren,
  Stethoscope,
  Video,
} from "lucide-react";
import { toast } from "sonner";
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
import { etaMinutes, haversineKm } from "@/components/live/geo";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/user-menu";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import { firstName, formatDate, formatDayLong, formatTime, slotLabel, todayISO } from "@/lib/format";
import { useNurseLocation } from "@/lib/socket";
import { populated, type Booking, type ClinicalAlert } from "@/lib/types";
import { cn } from "@/lib/utils";
import { GENDER_SHORT } from "./clinical";
import { statusAt, useDoctorQueue, useLiveFeed, useNow, type QueueBooking } from "./hooks";
import { vitalRows, vitalTextClass } from "./vitals";

// ---------------------------------------------------------------------------
// Helpers (all IST-pinned via format.ts / severity-badge.tsx — Bug #12 fixed!)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// KPI tile
// ---------------------------------------------------------------------------

function Kpi({
  label,
  value,
  sub,
  icon,
  tone = "default",
  className,
}: {
  className?: string;
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  tone?: "default" | "live" | "warn" | "stat";
}) {
  return (
    <div
      className={cn(
        "relative flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-2xl border bg-card p-4 shadow-soft",
        className,
        tone === "stat" && value !== "0" && "border-2 border-[#DC2626] bg-[#FDE8E8]/55",
        tone === "live" && value !== "0" && "border-[#147A74]",
        tone === "warn" && value !== "0" && "border-[#D97706]/60",
      )}
    >
      <div className="flex min-h-6 items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-muted-foreground">{label}</span>
        <span
          className={cn(
            "hidden size-8 shrink-0 place-items-center rounded-lg sm:grid [&_svg]:size-4",
            tone === "stat" && value !== "0"
              ? "bg-[#DC2626] text-white"
              : tone === "live" && value !== "0"
                ? "bg-[#147A74] text-white"
                : "border border-border bg-card text-foreground",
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
      <span className="text-xs text-muted-foreground sm:truncate">{sub}</span>
    </div>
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
                Bedside RN: <strong className="font-semibold">{nurse.name}</strong> ({booking.status.replace("_", " ")})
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
              "h-9 bg-[#DC2626] px-3.5 text-white hover:bg-[#B91C1C]",
            )}
          >
            <Siren className="size-4" />
            Open STAT Consult
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>

      {/* Critical vital readout tiles */}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {rows.map((r) => (
          <div
            key={r.key}
            className={cn(
              "rounded-xl border px-3 py-1.5",
              r.critical ? "border-[#DC2626] bg-white" : "border-[#DC2626]/20 bg-white/75",
            )}
          >
            <dt className="text-[10px] font-semibold uppercase text-[#7F1D1D]/75">{r.shortLabel}</dt>
            <dd className="flex items-baseline gap-1">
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
                  className={cn(
                    "flex min-w-0 flex-col rounded-xl border bg-card px-2.5 py-1.5",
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
                    ) : abnormal ? (
                      <span className={cn("shrink-0 text-[10px] font-semibold", vitalTextClass(r.assessment))}>
                        {r.assessment?.label}
                      </span>
                    ) : null}
                  </dt>
                  <dd className="flex items-baseline gap-1">
                    <span
                      className={cn(
                        "text-base font-semibold tabular-nums",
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

function NurseProgress({ booking }: { booking: Booking }) {
  const nurse = populated(booking.nurse);
  const loc = useNurseLocation(booking.status === "en_route" ? booking.id : null, booking.nurseLocation);
  const name = nurse ? firstName(nurse.name) : "Nurse";
  if (booking.status === "testing") {
    return (
      <span className="flex items-center gap-1.5 font-medium text-[#0F5C58]">
        <span className="live-dot size-1.5 text-signal" aria-hidden />
        {name} capturing vitals / ECG on-site
      </span>
    );
  }
  if (booking.status === "arrived") {
    return (
      <span className="flex items-center gap-1.5 font-medium text-foreground">
        <span className="live-dot size-1.5 text-signal" aria-hidden />
        {name} arrived — setting up kit
      </span>
    );
  }
  if (booking.status === "en_route") {
    const eta =
      loc && booking.address?.lat
        ? etaMinutes(haversineKm(loc, { lat: booking.address.lat, lng: booking.address.lng }))
        : null;
    return (
      <span className="flex items-center gap-1.5 text-foreground">
        <span className="live-dot size-1.5 text-signal" aria-hidden />
        {name} en route{eta ? `, ~${eta} min ETA` : ""}
      </span>
    );
  }
  return <span className="text-muted-foreground">{nurse ? `RN ${nurse.name} assigned` : "RN assigned"}</span>;
}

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
    <li className="flex flex-col gap-2.5 rounded-2xl border bg-card p-3.5 shadow-soft sm:flex-row sm:items-center sm:justify-between">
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
          <p className="mt-1 truncate text-xs">
            <NurseProgress booking={booking} />
          </p>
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
        "flex flex-wrap items-center gap-3.5 rounded-2xl border bg-card p-3.5 shadow-soft",
        overdue && "border-[1.5px] border-[#D97706] bg-[#FEF3C7]/25",
      )}
    >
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
              <span title="SHA-256 Sealed" className="text-[#166534]">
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
  const [doneExpanded, setDoneExpanded] = useState(true);
  const [showAllDone, setShowAllDone] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);

  // Quick Acknowledge modal state for Lane 0 STAT alerts
  const [ackBooking, setAckBooking] = useState<Booking | null>(null);
  const [ackAlert, setAckAlert] = useState<ClinicalAlert | null>(null);
  const [ackAction, setAckAction] = useState<"acknowledged" | "er_escalated">("acknowledged");
  const [ackNote, setAckNote] = useState("");
  const [ackLoading, setAckLoading] = useState(false);

  const completedToday = useMemo(
    () =>
      completed.filter((b) => {
        const at = statusAt(b, "completed") ?? (b.report?.publishedAt ? Date.parse(b.report.publishedAt) : null);
        return isSameISTDay(at, new Date(now));
      }),
    [completed, now],
  );

  const overdueReports = useMemo(
    () => lane3AsyncSignoff.filter((b) => liveWaitSec(b, fetchedAt, now) >= 1800).length,
    [lane3AsyncSignoff, fetchedAt, now],
  );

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

  const dateNow = new Date(now);
  const activeLiveTotal = lane0Stat.length + lane1LiveWaiting.length;
  const doneList = showAllDone ? completed.slice(0, 20) : completed.slice(0, 6);

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-6">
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

      {/* KPI Strip */}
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
            />
            <Kpi
              label="Lane 1 · Live Waiting"
              value={String(lane1LiveWaiting.length)}
              sub={lane1LiveWaiting.length ? "Oldest waiting RN first" : "No waiting video consults"}
              icon={<HeartPulse />}
              tone="live"
            />
            <Kpi
              label="Lane 2 · RN Pre-Warm"
              value={String(lane2PreWarm.length)}
              sub="Capturing vitals / en route"
              icon={<Clock />}
            />
            <Kpi
              label="Lane 3 · Async Sign-Off"
              value={String(lane3AsyncSignoff.length)}
              sub={overdueReports > 0 ? `${overdueReports} overdue (>30m TAT)` : "Pending RMP signature"}
              icon={<FilePenLine />}
              tone={overdueReports > 0 ? "warn" : "default"}
            />
            <Kpi
              label="Completed Today (IST)"
              value={String(Math.max(summary.completedToday, completedToday.length))}
              sub={`${completed.length} total signed reports`}
              icon={<CheckCircle2 />}
              className="col-span-2 md:col-span-1"
            />
          </>
        )}
      </section>

      {/* LANE 0 — Top-Pinned STAT / Red-Flag Clinical Alerts */}
      {!loading && lane0Stat.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="Lane 0 STAT red-flag alerts">
          <SectionHeader
            title="Lane 0 — STAT / Red-Flag Clinical Alerts"
            count={lane0Stat.length}
            icon={<Siren className="text-[#DC2626]" />}
            badge={<SeverityBadge tier="stat" label="IMMEDIATE ACTION" size="xs" />}
          />
          <div className="flex flex-col gap-3">
            {lane0Stat.map((b) => (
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

      {/* Main 2-column grid for Lanes 1, 2, 3 + Completed */}
      <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Left: Lane 1 (Live Waiting) & Lane 2 (RN Pre-Warm) */}
        <div className="flex min-w-0 flex-col gap-7">
          <section className="flex flex-col gap-3" aria-label="Lane 1 live RN waiting">
            <SectionHeader
              title="Lane 1 — Live RN Waiting"
              count={loading ? undefined : lane1LiveWaiting.length}
              icon={<span className="live-dot size-2 text-signal" />}
              badge={<SeverityBadge tier="live" label="SLA < 3M · BREACH 5M" size="xs" />}
            />
            {loading ? (
              <Skeleton className="h-[220px] rounded-2xl" />
            ) : lane1LiveWaiting.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card px-6 py-9 text-center">
                <span className="grid size-10 place-items-center rounded-full border border-border bg-card text-foreground">
                  <Radio className="size-5" />
                </span>
                <p className="text-sm font-semibold">No RNs waiting for video right now</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  When a bedside RN taps Start Consult (or you start from Lane 2 Pre-Warm), the patient appears here sorted by wait time.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {lane1LiveWaiting.map((b) => (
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

          <section className="flex flex-col gap-3" aria-label="Lane 2 RN pre-warm">
            <SectionHeader
              title="Lane 2 — RN Pre-Warm & Incoming"
              count={loading ? undefined : lane2PreWarm.length}
              icon={<Clock className="text-muted-foreground" />}
              badge={<SeverityBadge tier="stable" label="PRE-READ / START VIDEO" size="xs" />}
            />
            {loading ? (
              <Skeleton className="h-[96px] rounded-2xl" />
            ) : lane2PreWarm.length === 0 ? (
              <EmptyRow>No visits in RN pre-warm or en route right now.</EmptyRow>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {lane2PreWarm.map((b) => (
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
        </div>

        {/* Right: Lane 3 (Async Report Sign-Off) + Collapsible Completed Today */}
        <div className="flex min-w-0 flex-col gap-7">
          <section className="flex flex-col gap-3" aria-label="Lane 3 async report sign-off">
            <SectionHeader
              title="Lane 3 — Async Report Sign-Off"
              count={loading ? undefined : lane3AsyncSignoff.length}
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
            ) : lane3AsyncSignoff.length === 0 ? (
              <EmptyRow>All clinical reports signed and published.</EmptyRow>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {lane3AsyncSignoff.map((b) => (
                  <ReportRow key={b.id} booking={b} waitSec={liveWaitSec(b, fetchedAt, now)} />
                ))}
              </ul>
            )}
          </section>

          <section className="flex flex-col gap-3" aria-label="Completed today">
            <SectionHeader
              title="Completed Today"
              count={completedToday.length}
              icon={<Stethoscope className="text-muted-foreground" />}
              action={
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
              }
            />
            {doneExpanded && (
              <div className="rounded-2xl border bg-card p-1.5 shadow-soft">
                {loading ? (
                  <div className="flex flex-col gap-2 p-2">
                    <Skeleton className="h-10" />
                    <Skeleton className="h-10" />
                  </div>
                ) : doneList.length === 0 ? (
                  <p className="px-3 py-5 text-center text-sm text-muted-foreground">
                    No signed reports completed yet.
                  </p>
                ) : (
                  <>
                    <ul className="flex flex-col divide-y divide-border/50">
                      {doneList.map((b) => (
                        <CompletedRow key={b.id} booking={b} />
                      ))}
                    </ul>
                    {completed.length > 6 && (
                      <div className="border-t pt-1.5 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowAllDone((v) => !v)}
                          className="h-8 w-full text-xs"
                        >
                          {showAllDone ? "Show fewer" : `Show all (${Math.min(completed.length, 20)})`}
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Lane 0 Quick Acknowledge / ER Escalation Dialog */}
      <Dialog open={ackBooking !== null && ackAlert !== null} onOpenChange={(open) => !ackLoading && !open && setAckBooking(null)}>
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
