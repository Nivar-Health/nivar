"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  CalendarCheck2,
  IndianRupee,
  Map,
  PhoneIncoming,
  Plus,
  Radio,
  ShieldAlert,
  Stethoscope,
  TrendingUp,
  UserRound,
} from "lucide-react";
import { greetingIST, prevMonthLabelIST, todayHeadingIST, todayIST } from "@/components/ops/ist-utils";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { formatINR, formatINRCompact, formatNumber } from "@/lib/format";
import { populated, type Booking, type Lead } from "@/lib/types";
import { ErrorState, PageHeader, Panel } from "./admin-ui";
import { ActivityFeed, feedFromUpdate, mergeFeed, seedFeed, type FeedItem } from "./activity-feed";
import { AssignDialog } from "./assign-dialog";
import { ConvertLeadDrawer } from "./convert-lead-drawer";
import { KpiCard, StatusBreakdown, TrendCharts, deltaOf } from "./dashboard-charts";
import { NewBookingDialog } from "./new-booking-dialog";
import { CallbacksInboxWidget, LIVE_STATUSES, LiveOperations, NeedsAssignment } from "./ops-panels";
import { useAdminBookings, useAdminLeadsPage, useAdminStats } from "./use-admin-data";

function byScheduleAsc(a: Booking, b: Booking) {
  return a.scheduledDate.localeCompare(b.scheduledDate) || a.slot.localeCompare(b.slot);
}

export function AdminDashboard() {
  const router = useRouter();
  const { user } = useAuth();
  const stats = useAdminStats();
  const pendingLeads = useAdminLeadsPage("?status=new&limit=8");
  const [liveItems, setLiveItems] = useState<FeedItem[]>([]);
  const { bookings, loading, error, reload } = useAdminBookings((next, prev) => {
    const items = feedFromUpdate(next, prev);
    if (items.length) setLiveItems((cur) => mergeFeed(cur, items, 30));
  }, "?scope=active&limit=100");

  const [assignId, setAssignId] = useState<string | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [newBookingOpen, setNewBookingOpen] = useState(false);
  const [convertLead, setConvertLead] = useState<Lead | null>(null);

  const today = todayIST();
  const s = stats.data;
  const all = useMemo(() => bookings ?? [], [bookings]);

  const derived = useMemo(() => {
    const needs = all.filter((b) => b.status === "confirmed").sort(byScheduleAsc);
    const live = all
      .filter((b) => LIVE_STATUSES.includes(b.status))
      .sort((a, b) => LIVE_STATUSES.indexOf(a.status) - LIVE_STATUSES.indexOf(b.status) || byScheduleAsc(a, b));
    const redFlagVisits = all.filter((b) => b.highestAlertSeverity === "critical" || b.highestAlertSeverity === "warning");
    const busyNurses = new Set(live.map((b) => populated(b.nurse)?.id).filter(Boolean)).size;
    const busyDoctors = new Set(
      all
        .filter((b) => b.status === "consult" || b.status === "reporting")
        .map((b) => populated(b.doctor)?.id)
        .filter(Boolean),
    ).size;
    return { needs, live, redFlagVisits, busyNurses, busyDoctors };
  }, [all]);

  const feed = useMemo(() => mergeFeed(liveItems, seedFeed(all, 30), 40), [liveItems, all]);

  const sevenDays = s?.last7Days ?? [];
  const revToday = s?.revenue.today ?? 0;
  const revYesterday = sevenDays.at(-2)?.revenue ?? 0;
  const visitsToday = s?.today.bookings ?? 0;
  const visitsYesterday = sevenDays.at(-2)?.bookings ?? 0;
  const completedToday = s?.today.completed ?? 0;
  const completionPct = visitsToday ? Math.round((completedToday / visitsToday) * 100) : 0;
  const prevMonthLabel = prevMonthLabelIST(today);
  const prevMtd = s?.revenue.prevMonthMtd;
  const statsLoading = !s && !stats.error;

  const assignBooking = assignId ? (all.find((b) => b.id === assignId) ?? null) : null;
  const activeRedFlags = s?.activeRedFlags ?? derived.redFlagVisits.filter((b) => b.highestAlertSeverity === "critical").length;

  return (
    <>
      <PageHeader
        eyebrow={`${todayHeadingIST()} · IST`}
        title={`${greetingIST()}${user?.name ? `, ${user.name.split(" ")[0]}` : ""}`}
        description="Bengaluru dispatch command center · Tier-1 clinical safety, SLA timers, and live callbacks."
        actions={
          <>
            <Link
              href="/admin/map"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <Map className="size-3.5 text-primary" />
              Fleet Map
            </Link>
            <Button className="h-9 px-3.5" onClick={() => setNewBookingOpen(true)}>
              <Plus />
              New booking
            </Button>
          </>
        }
      />

      {activeRedFlags > 0 && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border-2 border-danger bg-danger-bg px-4 py-3 text-danger"
        >
          <div className="flex items-center gap-2.5 text-sm font-semibold">
            <ShieldAlert className="size-5 shrink-0" />
            <span>
              STAT · {activeRedFlags} active critical red-flag clinical {activeRedFlags === 1 ? "alert" : "alerts"} in progress — pinned at top of Live Operations
            </span>
          </div>
          <Link
            href="/admin/bookings?severity=critical"
            className="inline-flex h-8 items-center rounded-lg bg-danger px-3 text-xs font-semibold text-white hover:bg-danger-hover"
          >
            Filter red-flag visits
          </Link>
        </div>
      )}

      {(stats.error || error) && (
        <div className="mb-4">
          <ErrorState
            message={stats.error ?? error ?? ""}
            onRetry={() => {
              stats.reload();
              reload();
              pendingLeads.reload();
            }}
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <KpiCard
          label="Visits today"
          icon={<CalendarCheck2 />}
          value={formatNumber(visitsToday)}
          delta={deltaOf(visitsToday, visitsYesterday, "vs yesterday")}
          spark={sevenDays.map((d) => d.bookings)}
          sparkId="spark-visits"
          href={`/admin/bookings?dateFrom=${today}&dateTo=${today}`}
          loading={statsLoading}
        />
        <KpiCard
          label="Revenue today"
          icon={<IndianRupee />}
          value={formatINR(revToday)}
          delta={deltaOf(revToday, revYesterday, "vs yesterday", formatINRCompact)}
          spark={sevenDays.map((d) => d.revenue)}
          sparkId="spark-revenue"
          href="/admin/analytics?range=7d#revenue"
          loading={statsLoading}
        />
        <KpiCard
          label="Revenue MTD"
          icon={<TrendingUp />}
          value={formatINRCompact(s?.revenue.month)}
          delta={
            typeof prevMtd === "number"
              ? { ...deltaOf(s?.revenue.month ?? 0, prevMtd, `vs ${prevMonthLabel} MTD`, formatINRCompact) }
              : undefined
          }
          sub={typeof prevMtd !== "number" ? `${formatINRCompact(s?.revenue.total)} all time` : undefined}
          href="/admin/analytics?range=30d#revenue"
          loading={statsLoading}
        />
        <KpiCard
          label="Live visits"
          icon={<Radio />}
          value={formatNumber(
            typeof s?.liveNow === "number" ? s.liveNow : bookings ? derived.live.length : s?.today.inProgress,
          )}
          live
          href="/admin/bookings?status=live"
          sub={
            derived.live.length
              ? [
                  [derived.live.filter((b) => b.status === "en_route").length, "en route"],
                  [derived.live.filter((b) => ["arrived", "testing", "consult"].includes(b.status)).length, "bedside"],
                  [derived.live.filter((b) => b.status === "reporting").length, "reporting"],
                ]
                  .filter(([n]) => n)
                  .map(([n, l]) => `${n} ${l}`)
                  .join(", ")
              : "None in progress"
          }
          loading={statsLoading && !bookings}
        />
        <KpiCard
          compact
          label="Completed today"
          icon={<BadgeCheck />}
          href={`/admin/bookings?status=completed&dateFrom=${today}&dateTo=${today}`}
          value={
            <span className="tabular-nums">
              {completedToday}
              <span className="text-base font-medium text-muted-foreground"> / {visitsToday}</span>
            </span>
          }
          loading={statsLoading}
          footer={
            !statsLoading && (
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${completionPct}%` }} />
                </div>
                <span className="text-xs font-medium text-muted-foreground tabular-nums">{completionPct}%</span>
              </div>
            )
          }
        />
        <KpiCard
          compact
          label="Nurses on duty"
          icon={<UserRound />}
          href="/admin/staff?role=nurse&duty=on_duty"
          value={
            <span className="tabular-nums">
              {formatNumber(s?.counts.nursesOnDuty ?? s?.counts.nurses)}
              {typeof s?.counts.nurses === "number" && (
                <span className="text-sm font-medium text-muted-foreground"> / {s.counts.nurses}</span>
              )}
            </span>
          }
          sub={`${derived.busyNurses} on visit now`}
          loading={statsLoading}
        />
        <KpiCard
          compact
          label="Doctors on duty"
          icon={<Stethoscope />}
          href="/admin/staff?role=doctor&duty=on_duty"
          value={
            <span className="tabular-nums">
              {formatNumber(s?.counts.doctorsOnDuty ?? s?.counts.doctors)}
              {typeof s?.counts.doctors === "number" && (
                <span className="text-sm font-medium text-muted-foreground"> / {s.counts.doctors}</span>
              )}
            </span>
          }
          sub={derived.busyDoctors ? `${derived.busyDoctors} in consult now` : "Ready for live video"}
          loading={statsLoading}
        />
        <KpiCard
          compact
          label="Callbacks & Rx"
          icon={<PhoneIncoming />}
          href="/admin/callbacks?status=new"
          highlight={(s?.callbacks?.breachedCount ?? 0) > 0 ? "danger" : undefined}
          value={formatNumber(s?.callbacks?.newCount ?? pendingLeads.data?.total ?? 0)}
          sub={
            s?.callbacks
              ? `${Math.round(s.callbacks.conversionRate)}% conversion · ${s.callbacks.breachedCount} overdue`
              : `${formatNumber(s?.counts.customers)} customers`
          }
          loading={statsLoading}
        />
      </div>

      <div className="mt-4 grid gap-4 md:mt-5 md:gap-5 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 md:gap-5 lg:col-span-2">
          <NeedsAssignment
            bookings={derived.needs}
            loading={loading}
            onAssign={(b) => {
              setAssignId(b.id);
              setAssignOpen(true);
            }}
          />
          <LiveOperations
            bookings={derived.live}
            loading={loading}
            onReassign={(b) => {
              setAssignId(b.id);
              setAssignOpen(true);
            }}
            className="flex-1"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4 md:gap-5">
          <CallbacksInboxWidget
            leads={pendingLeads.data?.leads ?? []}
            loading={pendingLeads.loading}
            onConvert={(l) => setConvertLead(l)}
          />
          <ActivityFeed items={feed} loading={loading} className="h-[360px] lg:flex-1 lg:min-h-[300px]" />
        </div>
      </div>

      <div className="mt-4 grid gap-4 md:mt-5 md:gap-5 lg:grid-cols-3">
        <Panel
          title="Last 7 days"
          description="SQL-aggregated bookings and revenue collected (IST)"
          icon={<TrendingUp />}
          action={
            <Link
              href="/admin/analytics"
              className="rounded-md px-2 py-1 text-xs font-semibold text-primary transition-colors hover:bg-aqua/60 focus-ring"
            >
              Full analytics →
            </Link>
          }
          className="lg:col-span-2"
        >
          <TrendCharts stats={s} loading={statsLoading} />
        </Panel>
        <Panel
          title="Booking pipeline"
          description={
            s
              ? `${Object.entries(s.statusBreakdown)
                  .filter(([k]) => k !== "completed" && k !== "cancelled")
                  .reduce((n, [, v]) => n + (v ?? 0), 0)} open bookings by status`
              : "Open bookings by status"
          }
          icon={<CalendarCheck2 />}
          bodyClassName="flex flex-col"
        >
          <StatusBreakdown
            stats={s}
            loading={statsLoading}
            onPick={(status) => router.push(`/admin/bookings?status=${status}`)}
          />
        </Panel>
      </div>

      <AssignDialog
        booking={assignBooking}
        open={assignOpen}
        onOpenChange={setAssignOpen}
        onAssigned={() => {
          stats.reload();
          reload();
        }}
      />

      <NewBookingDialog
        open={newBookingOpen}
        onOpenChange={setNewBookingOpen}
        onCreated={() => {
          stats.reload();
          reload();
        }}
      />

      <ConvertLeadDrawer
        lead={convertLead}
        open={Boolean(convertLead)}
        onOpenChange={(o) => {
          if (!o) setConvertLead(null);
        }}
        onConverted={() => {
          stats.reload();
          reload();
          pendingLeads.reload();
        }}
      />
    </>
  );
}
