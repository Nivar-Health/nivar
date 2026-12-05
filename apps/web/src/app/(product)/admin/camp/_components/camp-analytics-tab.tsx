"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FlaskConical,
  HeartPulse,
  IndianRupee,
  Loader2,
  Lock,
  Mail,
  Megaphone,
  MessageCircle,
  PackageOpen,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  TrendingUp,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { API_BASE, api, errorMessage, tokenStore } from "@/lib/api";
import type { CampAnalyticsSummaryDto } from "@/lib/camp-types";
import { formatINR, formatINRCompact, formatNumber } from "@/lib/format";
import { useOnReconnect, useSocketEvent } from "@/lib/socket";
import { getSupabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, Panel } from "../../_components/admin-ui";
import { KpiCard } from "../../_components/dashboard-charts";

type CampAnalyticsResponse = CampAnalyticsSummaryDto & { generatedAt?: string };

const INK = "var(--chart-1)";
const SIGNAL = "var(--chart-2)";
const WARNING_COLOR = "var(--warning)";
const MUTED_BAR = "var(--chart-5)";

const CHANNEL_LABELS: Record<string, string> = {
  rwa_whatsapp: "RWA WhatsApp Group",
  whatsapp: "WhatsApp",
  lobby_poster_qr: "Lobby Poster QR",
  standee_qr: "Standee QR",
  canopy_walk_in: "Canopy Walk-In",
  walk_in: "Canopy Walk-In",
  nivar_website: "Nivar Website",
  direct: "Direct Link",
  neighbor_referral: "Neighbor Referral",
  mygate: "MyGate",
};

function labelChannel(ch: string): string {
  const key = (ch || "direct").toLowerCase().trim();
  return CHANNEL_LABELS[key] || key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function pct(num: number, denom: number): number {
  if (!denom || denom <= 0) return 0;
  return Math.round((num / denom) * 100);
}

function shortHourLabel(isoHour: string): string {
  const parts = isoHour.split(" ");
  return parts[1] ?? isoHour;
}

async function resolveAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}

function RiskBucketBar({
  title,
  total,
  items,
}: {
  title: string;
  total: number;
  items: Array<{ label: string; count: number; colorClass: string; badgeClass: string }>;
}) {
  return (
    <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/50 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">{title}</span>
        <span className="text-[11px] text-muted-foreground tabular-nums">{formatNumber(total)} screened</span>
      </div>
      {total > 0 ? (
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
          {items.map((it) => {
            if (!it.count) return null;
            const w = Math.max(2, (it.count / total) * 100);
            return (
              <div
                key={it.label}
                title={`${it.label}: ${it.count} (${pct(it.count, total)}%)`}
                className={cn("h-full transition-all", it.colorClass)}
                style={{ width: `${w}%` }}
              />
            );
          })}
        </div>
      ) : (
        <div className="h-2.5 w-full rounded-full bg-muted" />
      )}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {items.map((it) => (
          <div
            key={it.label}
            className="flex items-center justify-between gap-1.5 rounded-lg border border-border/60 bg-card px-2 py-1 text-[11px]"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className={cn("size-2 shrink-0 rounded-full", it.colorClass)} />
              <span className="truncate text-muted-foreground">{it.label}</span>
            </span>
            <span className={cn("shrink-0 font-semibold tabular-nums", it.badgeClass)}>
              {it.count}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CampAnalyticsTab({ campId, campName }: { campId: string; campName?: string }) {
  const [state, setState] = useState<{
    campId: string | null;
    data: CampAnalyticsResponse | null;
    error: string | null;
  }>({ campId: null, data: null, error: null });
  const [nonce, setNonce] = useState(0);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [syncingWaitlist, setSyncingWaitlist] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const scheduleReload = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(reload, 900);
  }, [reload]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!campId) return;
    const controller = new AbortController();
    api
      .get<CampAnalyticsResponse>(`/admin/camps/${encodeURIComponent(campId)}/analytics`, {
        signal: controller.signal,
      })
      .then((res) => {
        setState({ campId, data: res, error: null });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState((prev) => ({
          campId,
          data: prev.campId === campId ? prev.data : null,
          error: errorMessage(err, "Couldn't load camp analytics."),
        }));
      });
    return () => controller.abort();
  }, [campId, nonce]);

  const current = campId && state.campId === campId ? state : null;
  const data = current?.data ?? null;
  const error = current?.error ?? null;
  const loading = Boolean(campId) && !current;

  useSocketEvent("camp:updated", scheduleReload);
  useSocketEvent("whatsapp:message", scheduleReload);
  useOnReconnect(reload);

  const handleDownloadRwaCsv = async () => {
    if (exportingCsv || !campId) return;
    setExportingCsv(true);
    try {
      const token = await resolveAccessToken();
      const res = await fetch(`${API_BASE}/admin/camps/${encodeURIComponent(campId)}/analytics?format=rwa_csv`, {
        method: "GET",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const match = /filename="?([^"]+)"?/i.exec(disp);
      const filename = match?.[1] || `nivar-${data?.camp.slug || "camp"}-rwa-health-impact.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success("Anonymized RWA Health Summary downloaded", {
        description: "Zero PHI & zero internal lab fields included.",
      });
    } catch (err) {
      toast.error("Couldn't export RWA summary", { description: errorMessage(err) });
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSyncWaitlist = async () => {
    if (syncingWaitlist || !campId) return;
    setSyncingWaitlist(true);
    try {
      const res = await api.post<{
        ok: boolean;
        synced: number;
        alreadySynced: number;
        totalOptedIn: number;
      }>(`/admin/camps/${encodeURIComponent(campId)}/waitlist-sync`, {});
      toast.success(
        res.synced > 0
          ? `Synced ${res.synced} new home-visit waitlist lead${res.synced === 1 ? "" : "s"}`
          : "All interested residents are already synced to CRM",
        {
          description: `${res.synced + res.alreadySynced} of ${res.totalOptedIn} opted-in residents now in Waitlist CRM.`,
        },
      );
      reload();
    } catch (err) {
      toast.error("Waitlist sync failed", { description: errorMessage(err) });
    } finally {
      setSyncingWaitlist(false);
    }
  };

  const funnelStages = useMemo(() => {
    if (!data) return [];
    const f = data.funnel;
    return [
      { key: "registered", label: "Registered", count: f.totalRegistered, prev: null as number | null },
      { key: "checked_in", label: "Checked In", count: f.checkedIn, prev: f.totalRegistered },
      { key: "consulted", label: "Doctor Consulted", count: f.doctorConsulted, prev: f.checkedIn },
      { key: "blood_drawn", label: "Blood Drawn", count: f.bloodDrawn, prev: f.checkedIn },
      { key: "lab", label: "Lab Dispatched", count: f.samplesInLab, prev: f.bloodDrawn },
      { key: "report_ready", label: "Report Ready", count: f.reportReady, prev: f.samplesInLab },
      { key: "report_viewed", label: "Report Viewed", count: f.reportViewed, prev: f.reportReady },
    ];
  }, [data]);

  const funnelMax = useMemo(() => Math.max(1, ...funnelStages.map((s) => s.count)), [funnelStages]);

  const topConsultRecommendedItems = useMemo(() => {
    if (!data) return [];
    return [...data.packageMix.items]
      .filter((i) => i.consultAddonUnits > 0)
      .sort((a, b) => b.consultAddonUnits - a.consultAddonUnits)
      .slice(0, 5);
  }, [data]);

  const axisProps = { tickLine: false, axisLine: false, tickMargin: 8 } as const;
  const burnConfig = { cumulativeClaimed: { label: "Cumulative Free CBC", color: SIGNAL } } satisfies ChartConfig;
  const slotConfig = {
    booked: { label: "Booked", color: INK },
    checkedIn: { label: "Checked In", color: SIGNAL },
    noShow: { label: "No-Show", color: WARNING_COLOR },
  } satisfies ChartConfig;
  const towerConfig = {
    registrations: { label: "Registered", color: INK },
    checkedIn: { label: "Checked In", color: SIGNAL },
  } satisfies ChartConfig;

  const consultLiftPct = useMemo(() => {
    if (!data) return null;
    const base = data.consultLift.withoutConsult.avgOrderValue;
    if (base <= 0) return null;
    return Math.round(((data.consultLift.withConsult.avgOrderValue - base) / base) * 100);
  }, [data]);

  const titleSociety = data?.camp.societyName || campName || "Salarpuria Sanctity";

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-3 rounded-[14px] border border-border bg-card p-4 shadow-soft sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold tracking-wide text-primary uppercase">
            Zero-PHI Aggregate Intelligence · 11 Live Modules
          </div>
          <h2 className="mt-0.5 text-lg font-semibold tracking-tight text-foreground">
            {titleSociety} — Camp Performance &amp; Health Impact
          </h2>
          <p className="text-xs text-muted-foreground">
            Live quota burn, end-to-end funnel, doctor consult upsell lift, slot variance, tower penetration, and
            anonymized community vitals.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" className="h-9 bg-background" onClick={reload}>
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-9"
            disabled={!data || exportingCsv}
            onClick={() => void handleDownloadRwaCsv()}
          >
            {exportingCsv ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            Export RWA Health Summary (CSV)
          </Button>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={reload} />}

      {/* Executive Camp KPI Strip (6 cards) */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          compact
          label="Free CBC Quota"
          icon={<FlaskConical />}
          value={data ? `${data.quotaBurn.claimed} / ${data.quotaBurn.quota}` : "—"}
          sub={data ? `${data.quotaBurn.remaining} remaining (${data.quotaBurn.pctUsed}%)` : undefined}
          highlight={data && data.quotaBurn.remaining <= 10 ? "warning" : "primary"}
          loading={loading}
        />
        <KpiCard
          compact
          label="Checked In"
          icon={<CheckCircle2 />}
          value={data ? formatNumber(data.funnel.checkedIn) : "—"}
          sub={
            data
              ? `${pct(data.funnel.checkedIn, data.funnel.totalRegistered)}% of ${data.funnel.totalRegistered} reg · ${data.funnel.walkIns} walk-ins`
              : undefined
          }
          loading={loading}
        />
        <KpiCard
          compact
          label="Consult AOV Lift"
          icon={<Stethoscope />}
          value={
            data
              ? `${data.consultLift.aovLiftAmount >= 0 ? "+" : ""}${formatINR(data.consultLift.aovLiftAmount)}`
              : "—"
          }
          sub={
            data
              ? consultLiftPct !== null
                ? `${consultLiftPct >= 0 ? "+" : ""}${consultLiftPct}% vs no-consult · ${data.consultLift.optInRatePct}% opt-in`
                : `${data.consultLift.optInRatePct}% consult opt-in`
              : undefined
          }
          loading={loading}
        />
        <KpiCard
          compact
          label="Camp Revenue"
          icon={<IndianRupee />}
          value={data ? formatINRCompact(data.packageMix.totalGrossRevenue) : "—"}
          sub={
            data
              ? `${formatINRCompact(data.packageMix.totalCollectedRevenue)} collected · ${data.packageMix.paidOrderCount} paid`
              : undefined
          }
          loading={loading}
        />
        <KpiCard
          compact
          label="Red Flags Triaged"
          icon={<ShieldAlert />}
          value={data ? formatNumber(data.healthVitals.redFlagsTriaged) : "—"}
          sub={data ? `of ${formatNumber(data.healthVitals.screenedCount)} screened residents` : undefined}
          highlight={data && data.healthVitals.redFlagsTriaged > 0 ? "danger" : undefined}
          loading={loading}
        />
        <KpiCard
          compact
          label="Home-Visit Waitlist"
          icon={<UserPlus />}
          value={data ? formatNumber(data.waitlistDemand.interestedCount) : "—"}
          sub={
            data
              ? `${data.waitlistDemand.interestedPct}% of camp · ${data.waitlistDemand.syncedLeadCount} synced`
              : undefined
          }
          loading={loading}
        />
      </div>

      {/* ROW 1: Module 1 (Free CBC Quota Burn) + Module 2 (7-Stage End-to-End Funnel) */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="1. Free CBC Quota Burn (100 FCFS Cap)"
          description={
            data
              ? `${data.quotaBurn.claimed} claimed · ${data.quotaBurn.remaining} left · ${data.funnel.preRegistered} pre-reg / ${data.funnel.walkIns} walk-ins`
              : "Hourly FCFS claim velocity"
          }
          icon={<TrendingUp />}
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-60 rounded-xl" />
            </div>
          ) : !data ? null : (
            <div className="space-y-4 p-5">
              {/* Quota Gauge Bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-foreground">
                    {data.quotaBurn.claimed} of {data.quotaBurn.quota} Free CBC tests claimed
                  </span>
                  <span className="font-semibold text-primary tabular-nums">{data.quotaBurn.pctUsed}%</span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-500",
                      data.quotaBurn.pctUsed >= 90 ? "bg-warning" : "bg-signal",
                    )}
                    style={{ width: `${Math.min(100, data.quotaBurn.pctUsed)}%` }}
                  />
                </div>
                <div className="flex flex-wrap justify-between gap-2 text-[11px] text-muted-foreground">
                  <span>Pre-Registered: {data.funnel.preRegistered}</span>
                  <span>Walk-Ins: {data.funnel.walkIns}</span>
                  <span>1 Free CBC / mobile enforced atomically</span>
                </div>
              </div>

              {data.quotaBurn.hourlySeries.length === 0 ? (
                <EmptyState
                  icon={<TrendingUp />}
                  title="No claims recorded yet"
                  body="Hourly FCFS burn curve populates automatically as residents register."
                />
              ) : (
                <ChartContainer id="camp-quota-burn" config={burnConfig} className="aspect-auto h-48 w-full">
                  <AreaChart data={data.quotaBurn.hourlySeries} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                    <defs>
                      <linearGradient id="camp-burn-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--color-cumulativeClaimed)" stopOpacity={0.22} />
                        <stop offset="100%" stopColor="var(--color-cumulativeClaimed)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                    <XAxis dataKey="hour" tickFormatter={shortHourLabel} minTickGap={16} {...axisProps} />
                    <YAxis allowDecimals={false} width={44} {...axisProps} />
                    <ChartTooltip
                      content={({ active, payload }) => {
                        const row = payload?.[0]?.payload as
                          | { hour: string; claimed: number; registrations: number; cumulativeClaimed: number }
                          | undefined;
                        if (!active || !row) return null;
                        return (
                          <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
                            <div className="font-semibold text-foreground">{row.hour} IST</div>
                            <div className="mt-1 text-muted-foreground tabular-nums">
                              <div>Cumulative CBCs: <strong className="text-success">{row.cumulativeClaimed}</strong></div>
                              <div>+{row.claimed} CBCs · +{row.registrations} regs in hour</div>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Area
                      dataKey="cumulativeClaimed"
                      type="monotone"
                      stroke="var(--color-cumulativeClaimed)"
                      strokeWidth={2}
                      fill="url(#camp-burn-fill)"
                      isAnimationActive={false}
                      dot={false}
                    />
                  </AreaChart>
                </ChartContainer>
              )}
            </div>
          )}
        </Panel>

        <Panel
          title="2. End-to-End 7-Stage Camp Funnel"
          description={
            data
              ? `Vitals done: ${data.funnel.vitalsDone} · No-show: ${data.funnel.noShow} · Cancelled: ${data.funnel.cancelled}`
              : "Registration to report view conversion"
          }
          icon={<UsersRound />}
        >
          {loading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 7 }, (_, i) => (
                <Skeleton key={i} className="h-7 rounded-md" />
              ))}
            </div>
          ) : !data ? null : (
            <div className="space-y-3 p-5">
              {funnelStages.map((stage) => {
                const stepPct = stage.prev !== null && stage.prev > 0 ? pct(stage.count, stage.prev) : null;
                const barW = stage.count > 0 ? Math.max(4, (stage.count / funnelMax) * 100) : 0;
                return (
                  <div key={stage.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-foreground">{stage.label}</span>
                      <span className="flex items-center gap-2 tabular-nums">
                        {stepPct !== null && (
                          <span className="rounded-full bg-muted px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">
                            {stepPct}%
                          </span>
                        )}
                        <strong className="min-w-8 text-right font-semibold text-foreground">{stage.count}</strong>
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-500"
                        style={{ width: `${barW}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              <div className="mt-3 flex flex-wrap gap-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
                <span className="rounded-full bg-muted px-2.5 py-0.5 font-medium">
                  Free Vitals Recorded: <strong className="text-foreground">{data.funnel.vitalsDone}</strong>
                </span>
                <span className="rounded-full bg-warning-bg px-2.5 py-0.5 font-medium text-warning">
                  No-Shows: {data.funnel.noShow}
                </span>
                <span className="rounded-full bg-muted px-2.5 py-0.5 font-medium">
                  Cancelled: {data.funnel.cancelled}
                </span>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* ROW 2: Module 3 (30-Min Slot Utilization & Arrival Variance) */}
      <Panel
        title="3. 30-Minute Slot Utilization & Arrival Variance"
        description="Slots manage canopy queue flow — early/off-slot check-ins tracked without blocking residents"
        icon={<Clock />}
      >
        {loading ? (
          <div className="p-5">
            <Skeleton className="h-64 rounded-xl" />
          </div>
        ) : !data ? null : (
          <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0">
              {data.slots.length === 0 ? (
                <EmptyState icon={<Clock />} title="No 30-min slots configured" body="Generate slots in Camp Config." />
              ) : (
                <ChartContainer id="camp-slot-util" config={slotConfig} className="aspect-auto h-64 w-full">
                  <BarChart data={data.slots} margin={{ top: 8, right: 6, bottom: 0, left: -16 }} barGap={2}>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                    <XAxis
                      dataKey="label"
                      tickFormatter={(v: string) => v.split("–")[0]?.trim() || v}
                      minTickGap={12}
                      {...axisProps}
                    />
                    <YAxis allowDecimals={false} width={38} {...axisProps} />
                    <ChartTooltip
                      content={({ active, payload }) => {
                        const row = payload?.[0]?.payload as CampAnalyticsSummaryDto["slots"][number] | undefined;
                        if (!active || !row) return null;
                        return (
                          <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
                            <div className="font-semibold text-foreground">{row.label}</div>
                            <div className="mt-1 space-y-0.5 text-muted-foreground tabular-nums">
                              <div>Booked: <strong className="text-foreground">{row.booked} / {row.capacity}</strong> ({row.utilizationPct}%)</div>
                              <div>Checked In: <strong className="text-success">{row.checkedIn}</strong></div>
                              <div>No-Show: <strong className="text-warning">{row.noShow}</strong></div>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="booked" fill="var(--color-booked)" radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
                    <Bar dataKey="checkedIn" fill="var(--color-checkedIn)" radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
                    <Bar dataKey="noShow" fill="var(--color-noShow)" radius={[3, 3, 0, 0]} maxBarSize={14} isAnimationActive={false} />
                  </BarChart>
                </ChartContainer>
              )}
            </div>

            {/* Arrival Variance Cards */}
            <div className="space-y-3 rounded-xl border border-border/80 bg-background/50 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-foreground">Arrival Variance</span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {data.arrivalVariance.sampleCount} timed check-ins
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-primary/25 bg-aqua/25 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Early (&gt;15m)</div>
                  <div className="mt-0.5 text-lg font-bold text-primary tabular-nums">
                    {data.arrivalVariance.earlyGt15Min}
                  </div>
                </div>
                <div className="rounded-lg border border-success/30 bg-success-bg/50 p-2.5">
                  <div className="text-[11px] text-muted-foreground">On-Time (±15m)</div>
                  <div className="mt-0.5 text-lg font-bold text-success tabular-nums">
                    {data.arrivalVariance.onTimeWithin15Min}
                  </div>
                </div>
                <div className="rounded-lg border border-warning/40 bg-warning-bg/50 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Late (&gt;15m)</div>
                  <div className="mt-0.5 text-lg font-bold text-warning tabular-nums">
                    {data.arrivalVariance.lateGt15Min}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card p-2.5">
                  <div className="text-[11px] text-muted-foreground">Early Overrides</div>
                  <div className="mt-0.5 text-lg font-bold text-foreground tabular-nums">
                    {data.arrivalVariance.earlyOverrideCount}
                  </div>
                </div>
              </div>
              <div className="border-t border-border/70 pt-2.5 text-xs text-muted-foreground">
                Average arrival delta:{" "}
                <strong className="text-foreground tabular-nums">
                  {data.arrivalVariance.avgVarianceMin !== null
                    ? `${data.arrivalVariance.avgVarianceMin > 0 ? "+" : ""}${data.arrivalVariance.avgVarianceMin} min`
                    : "No check-ins yet"}
                </strong>
              </div>
            </div>
          </div>
        )}
      </Panel>

      {/* ROW 3: Module 4 (Pre-Test Doctor Consult Opt-In & Upsell Lift) + Module 5 (Package Mix & Revenue) */}
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          title="4. Pre-Test Doctor Consult Opt-In & Upsell Lift"
          description="Compares paid add-on conversion & Average Order Value with vs without pre-test doctor consultation"
          icon={<Stethoscope />}
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-64 rounded-xl" />
            </div>
          ) : !data ? null : (
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-border bg-background/60 p-3">
                  <div className="text-[11px] text-muted-foreground">Consult Opt-In</div>
                  <div className="mt-1 text-xl font-bold text-foreground tabular-nums">
                    {data.consultLift.optInRatePct}%
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {data.consultLift.optInCount} requested · {data.consultLift.consultedCount} completed
                  </div>
                </div>
                <div className="rounded-xl border border-success/35 bg-success-bg/50 p-3">
                  <div className="text-[11px] text-muted-foreground">AOV Lift (Consult)</div>
                  <div className="mt-1 flex items-center gap-1 text-xl font-bold text-success tabular-nums">
                    <ArrowUpRight className="size-4 shrink-0" />
                    {formatINR(data.consultLift.aovLiftAmount)}
                  </div>
                  <div className="text-[11px] text-success">
                    {consultLiftPct !== null ? `${consultLiftPct >= 0 ? "+" : ""}${consultLiftPct}% vs direct draw` : "Direct comparison"}
                  </div>
                </div>
                <div className="rounded-xl border border-primary/30 bg-aqua/25 p-3">
                  <div className="text-[11px] text-muted-foreground">Consult Add-On Rev</div>
                  <div className="mt-1 text-xl font-bold text-primary tabular-nums">
                    {formatINR(data.consultLift.withConsult.addonRevenue)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">Added post-consult</div>
                </div>
              </div>

              {/* Side-by-side cohort comparison */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-primary/30 bg-card p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-primary">With Doctor Consult</span>
                    <span className="rounded-full bg-aqua px-2 py-0.5 text-[11px] font-semibold text-primary">
                      n = {data.consultLift.withConsult.count}
                    </span>
                  </div>
                  <dl className="mt-2.5 space-y-1 text-xs tabular-nums">
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Avg Order Value</dt>
                      <dd className="font-bold text-foreground">{formatINR(data.consultLift.withConsult.avgOrderValue)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Paid Add-On Conv.</dt>
                      <dd className="font-semibold text-success">{data.consultLift.withConsult.addonConversionPct}%</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Cohort Revenue</dt>
                      <dd className="font-semibold text-foreground">{formatINR(data.consultLift.withConsult.totalRevenue)}</dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-xl border border-border bg-card p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted-foreground">Without Doctor Consult</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                      n = {data.consultLift.withoutConsult.count}
                    </span>
                  </div>
                  <dl className="mt-2.5 space-y-1 text-xs tabular-nums">
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Avg Order Value</dt>
                      <dd className="font-bold text-foreground">{formatINR(data.consultLift.withoutConsult.avgOrderValue)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Paid Add-On Conv.</dt>
                      <dd className="font-semibold text-foreground">{data.consultLift.withoutConsult.addonConversionPct}%</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-muted-foreground">Cohort Revenue</dt>
                      <dd className="font-semibold text-foreground">{formatINR(data.consultLift.withoutConsult.totalRevenue)}</dd>
                    </div>
                  </dl>
                </div>
              </div>

              {topConsultRecommendedItems.length > 0 && (
                <div className="rounded-xl border border-border/70 bg-background/40 p-3">
                  <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                    Top Doctor-Recommended Add-Ons
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {topConsultRecommendedItems.map((it) => (
                      <li key={it.catalogItemId} className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-foreground">{it.name}</span>
                        <span className="shrink-0 font-semibold text-primary tabular-nums">
                          +{it.consultAddonUnits} via consult
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Panel>

        <Panel
          title="5. Subsidized Package Mix & Camp Revenue"
          description={
            data
              ? `Avg paid ticket: ${formatINR(data.packageMix.avgPaidTicket)} · UPI: ${data.packageMix.upiCount} · Cash: ${data.packageMix.cashCount} · Pending: ${formatINR(data.packageMix.pendingCollection)}`
              : "Gross revenue, payment mix & unit margin"
          }
          icon={<PackageOpen />}
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-64 rounded-xl" />
            </div>
          ) : !data || data.packageMix.items.length === 0 ? (
            <EmptyState
              icon={<PackageOpen />}
              title="No subsidized packages or tests sold yet"
              body="Pre-reg selections and doctor-consult add-ons will appear here."
            />
          ) : (
            <div className="space-y-0">
              {/* Courtesy Price Override & Revenue Summary Strip */}
              <div className="grid grid-cols-2 gap-2.5 border-b border-border/70 bg-background/40 px-5 py-3 sm:grid-cols-4">
                <div>
                  <div className="text-[11px] text-muted-foreground">Gross Revenue</div>
                  <div className="mt-0.5 text-sm font-bold text-foreground tabular-nums">
                    {formatINR(data.packageMix.totalGrossRevenue)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Collected / Pending</div>
                  <div className="mt-0.5 text-sm font-bold text-success tabular-nums">
                    {formatINR(data.packageMix.totalCollectedRevenue)}{" "}
                    <span className="text-[11px] font-medium text-muted-foreground">
                      / {formatINR(data.packageMix.pendingCollection)}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Price Overrides</div>
                  <div className="mt-0.5 text-sm font-bold text-primary tabular-nums">
                    {formatNumber(data.packageMix.priceOverridesCount ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Courtesy Discounts</div>
                  <div className="mt-0.5 text-sm font-bold text-warning tabular-nums">
                    {formatINR(data.packageMix.totalDiscountGranted ?? 0)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="pl-5 text-xs">Package / Test</TableHead>
                      <TableHead className="text-right text-xs">Units</TableHead>
                      <TableHead className="text-right text-xs">Pre / Dr / Desk</TableHead>
                      <TableHead className="text-right text-xs">Gross ₹</TableHead>
                      <TableHead className="pr-5 text-right text-xs">Net Margin</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.packageMix.items.slice(0, 10).map((it) => (
                      <TableRow key={it.catalogItemId} className="text-xs">
                        <TableCell className="pl-5 font-medium text-foreground">
                          <div>{it.name}</div>
                          <div className="text-[10.5px] text-muted-foreground">{it.itemType.replace("_", " ")}</div>
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{it.units}</TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">
                          {it.preRegUnits} / <span className="text-primary font-semibold">{it.consultAddonUnits}</span> / {it.deskUnits}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{formatINR(it.grossRevenue)}</TableCell>
                        <TableCell
                          className={cn(
                            "pr-5 text-right font-semibold tabular-nums",
                            it.netMargin >= 0 ? "text-success" : "text-danger",
                          )}
                        >
                          {formatINR(it.netMargin)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* ROW 4: Module 6 (Tower / Block Penetration) + Module 7 (Acquisition Source Attribution) */}
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          title={`6. ${titleSociety} Tower / Block Penetration`}
          description={
            data
              ? `${data.towerPenetration.uniqueFlatsRegistered} unique flats${data.towerPenetration.totalUnits ? ` of ${data.towerPenetration.totalUnits} (${data.towerPenetration.penetrationPct ?? 0}%)` : ""} · spot low-turnout towers for RWA reminders`
              : "Tower-wise participation & flat penetration"
          }
          icon={<Building2 />}
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-60 rounded-xl" />
            </div>
          ) : !data || data.towerPenetration.byTower.length === 0 ? (
            <EmptyState icon={<Building2 />} title="No tower data captured yet" body="Tower/block counts populate as residents register." />
          ) : (
            <div className="space-y-4 p-5">
              <ChartContainer id="camp-tower-pen" config={towerConfig} className="aspect-auto h-52 w-full">
                <BarChart data={data.towerPenetration.byTower.slice(0, 10)} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                  <XAxis dataKey="tower" {...axisProps} />
                  <YAxis allowDecimals={false} width={38} {...axisProps} />
                  <ChartTooltip
                    content={({ active, payload }) => {
                      const row = payload?.[0]?.payload as CampAnalyticsSummaryDto["towerPenetration"]["byTower"][number] | undefined;
                      if (!active || !row) return null;
                      return (
                        <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
                          <div className="font-semibold text-foreground">{row.tower}</div>
                          <div className="mt-1 space-y-0.5 text-muted-foreground tabular-nums">
                            <div>Registered: <strong className="text-foreground">{row.registrations}</strong> ({row.uniqueFlats} flats)</div>
                            <div>Checked In: <strong className="text-success">{row.checkedIn}</strong></div>
                            <div>Revenue: <strong className="text-foreground">{formatINR(row.revenue)}</strong></div>
                            {!row.rwaSafe && <div className="text-[10.5px] text-warning">Suppressed (&lt;3) in RWA export</div>}
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="registrations" fill="var(--color-registrations)" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false}>
                    {data.towerPenetration.byTower.slice(0, 10).map((t) => (
                      <Cell key={t.tower} fill={t.registrations <= 2 ? MUTED_BAR : INK} />
                    ))}
                  </Bar>
                  <Bar dataKey="checkedIn" fill="var(--color-checkedIn)" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>

              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {data.towerPenetration.byTower.map((t) => (
                  <span
                    key={t.tower}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 font-medium tabular-nums",
                      t.registrations <= 2
                        ? "border-warning/40 bg-warning-bg/50 text-warning"
                        : "border-border bg-background text-foreground",
                    )}
                  >
                    {t.tower}: {t.registrations} reg ({t.uniqueFlats} flats)
                  </span>
                ))}
              </div>
            </div>
          )}
        </Panel>

        <Panel
          title="7. Acquisition Source & UTM Attribution"
          description="Registrations, show-up rate, revenue, and AOV by RWA channel / QR poster / walk-in"
          icon={<Megaphone />}
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-60 rounded-xl" />
            </div>
          ) : !data || data.sourceAttribution.length === 0 ? (
            <EmptyState icon={<Megaphone />} title="No attribution rows yet" body="Source tags are captured automatically from URL ?utm_source / ?src." />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow>
                    <TableHead className="pl-5 text-xs">Channel / Source</TableHead>
                    <TableHead className="text-right text-xs">Registered</TableHead>
                    <TableHead className="text-right text-xs">Show-Up %</TableHead>
                    <TableHead className="text-right text-xs">Revenue</TableHead>
                    <TableHead className="pr-5 text-right text-xs">AOV</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.sourceAttribution.map((s) => (
                    <TableRow key={s.channel} className="text-xs">
                      <TableCell className="pl-5 font-medium text-foreground">{labelChannel(s.channel)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{s.registrations}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                            s.showUpRatePct >= 75
                              ? "bg-success-bg text-success"
                              : s.showUpRatePct >= 50
                                ? "bg-warning-bg text-warning"
                                : "bg-muted text-muted-foreground",
                          )}
                        >
                          {s.showUpRatePct}%
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{formatINR(s.revenue)}</TableCell>
                      <TableCell className="pr-5 text-right text-muted-foreground tabular-nums">
                        {formatINR(s.avgOrderValue)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Panel>
      </div>

      {/* ROW 5: Module 8 (Internal Lab TAT) + Module 9 (Anonymized Society Health Vitals Summary) */}
      <div className="grid gap-5 xl:grid-cols-[420px_minmax(0,1fr)]">
        <Panel
          title="8. Internal Lab TAT & 2-Hr Pickup SLA"
          description="Draw → 2-Hr Courier Pickup → Report Upload turnaround"
          icon={<FlaskConical />}
          action={
            <span className="inline-flex items-center gap-1 rounded-full border border-warning/50 bg-warning-bg px-2 py-0.5 text-[10.5px] font-semibold text-warning">
              <Lock className="size-3" />
              Internal Only
            </span>
          }
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-60 rounded-xl" />
            </div>
          ) : !data ? null : (
            <div className="space-y-3.5 p-5">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-border bg-background/60 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Batches</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums">{data.labTat.batchCount}</div>
                </div>
                <div className="rounded-xl border border-warning/35 bg-warning-bg/40 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Pending Pickup</div>
                  <div className="mt-0.5 text-lg font-bold text-warning tabular-nums">{data.labTat.pendingPickupCount}</div>
                </div>
                <div className="rounded-xl border border-primary/30 bg-aqua/25 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Awaiting PDF</div>
                  <div className="mt-0.5 text-lg font-bold text-primary tabular-nums">{data.labTat.awaitingReportCount}</div>
                </div>
              </div>

              <dl className="space-y-2 rounded-xl border border-border/80 bg-background/40 p-3.5 text-xs tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Draw → 2-Hr Pickup (Median / P90)</dt>
                  <dd className="font-semibold text-foreground">
                    {data.labTat.medianDrawToDispatchMin !== null
                      ? `${data.labTat.medianDrawToDispatchMin}m / ${data.labTat.p90DrawToDispatchMin ?? "—"}m`
                      : "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Pickup → Report Upload (Median)</dt>
                  <dd className="font-semibold text-foreground">
                    {data.labTat.medianDispatchToReportHours !== null
                      ? `${data.labTat.medianDispatchToReportHours} hrs`
                      : "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">Total Draw → Report (Median / P90)</dt>
                  <dd className="font-semibold text-success">
                    {data.labTat.medianDrawToReportHours !== null
                      ? `${data.labTat.medianDrawToReportHours}h / ${data.labTat.p90DrawToReportHours ?? "—"}h`
                      : "—"}
                  </dd>
                </div>
              </dl>

              <div
                className={cn(
                  "flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-medium",
                  data.labTat.sla24hBreachCount > 0
                    ? "border-danger/45 bg-danger-bg text-danger"
                    : "border-success/35 bg-success-bg/50 text-success",
                )}
              >
                <span className="inline-flex items-center gap-1.5">
                  {data.labTat.sla24hBreachCount > 0 ? (
                    <AlertTriangle className="size-3.5" />
                  ) : (
                    <CheckCircle2 className="size-3.5" />
                  )}
                  Samples breaching 24h report SLA
                </span>
                <strong className="tabular-nums">{data.labTat.sla24hBreachCount}</strong>
              </div>
            </div>
          )}
        </Panel>

        <Panel
          title="9. Anonymized Society Health Vitals Summary"
          description={
            data
              ? `Mean BP: ${data.healthVitals.avgBpSystolic && data.healthVitals.avgBpDiastolic ? `${data.healthVitals.avgBpSystolic}/${data.healthVitals.avgBpDiastolic} mmHg` : "—"} · Mean SpO2: ${data.healthVitals.avgSpo2 !== null ? `${data.healthVitals.avgSpo2}%` : "—"} · Zero PHI`
              : "Population-level BP, Blood Sugar & SpO2 risk distribution for RWA impact deck"
          }
          icon={<HeartPulse />}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              disabled={!data || exportingCsv}
              onClick={() => void handleDownloadRwaCsv()}
            >
              <Download className="size-3.5" />
              RWA CSV
            </Button>
          }
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-64 rounded-xl" />
            </div>
          ) : !data ? null : (
            <div className="space-y-3 p-5">
              {/* Vitals Screening & Vitals-Only Summary Strip */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-border bg-background/60 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Total Screened</div>
                  <div className="mt-0.5 text-lg font-bold text-foreground tabular-nums">
                    {formatNumber(data.healthVitals.screenedCount)}
                  </div>
                </div>
                <div className="rounded-xl border border-primary/30 bg-aqua/25 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Vitals-Only Visitors</div>
                  <div className="mt-0.5 text-lg font-bold text-primary tabular-nums">
                    {formatNumber(data.healthVitals.vitalsOnlyCount ?? 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-danger/35 bg-danger-bg/40 p-2.5">
                  <div className="text-[11px] text-muted-foreground">Red Flags Triaged</div>
                  <div className="mt-0.5 text-lg font-bold text-danger tabular-nums">
                    {formatNumber(data.healthVitals.redFlagsTriaged)}
                  </div>
                </div>
              </div>

              <RiskBucketBar
                title="Blood Pressure Risk Buckets"
                total={data.healthVitals.screenedCount}
                items={[
                  { label: "Normal", count: data.healthVitals.bpBuckets.normal, colorClass: "bg-success", badgeClass: "text-success" },
                  { label: "Elevated", count: data.healthVitals.bpBuckets.elevated, colorClass: "bg-sky-500", badgeClass: "text-sky-700" },
                  { label: "Stage 1", count: data.healthVitals.bpBuckets.stage1, colorClass: "bg-amber-400", badgeClass: "text-amber-700" },
                  { label: "Stage 2", count: data.healthVitals.bpBuckets.stage2, colorClass: "bg-orange-500", badgeClass: "text-orange-700" },
                  { label: "Crisis (≥180)", count: data.healthVitals.bpBuckets.crisis, colorClass: "bg-danger", badgeClass: "text-danger" },
                ]}
              />

              <RiskBucketBar
                title="Instant Blood Sugar Risk Buckets (Fasting & Random)"
                total={data.healthVitals.screenedCount}
                items={[
                  { label: "Low (<70)", count: data.healthVitals.sugarBuckets.low, colorClass: "bg-amber-500", badgeClass: "text-amber-700" },
                  { label: "Normal", count: data.healthVitals.sugarBuckets.normal, colorClass: "bg-success", badgeClass: "text-success" },
                  { label: "Pre-Diabetic", count: data.healthVitals.sugarBuckets.prediabetic, colorClass: "bg-amber-400", badgeClass: "text-amber-700" },
                  { label: "Elevated", count: data.healthVitals.sugarBuckets.elevated, colorClass: "bg-orange-400", badgeClass: "text-orange-700" },
                  { label: "Diabetic Range", count: data.healthVitals.sugarBuckets.diabeticRange, colorClass: "bg-orange-600", badgeClass: "text-orange-700" },
                  { label: "Critical", count: data.healthVitals.sugarBuckets.critical, colorClass: "bg-danger", badgeClass: "text-danger" },
                ]}
              />

              <RiskBucketBar
                title="Oxygen Saturation (SpO2)"
                total={data.healthVitals.screenedCount}
                items={[
                  { label: "Normal (≥95%)", count: data.healthVitals.spo2Buckets.normal, colorClass: "bg-success", badgeClass: "text-success" },
                  { label: "Borderline (92–94%)", count: data.healthVitals.spo2Buckets.borderline, colorClass: "bg-warning", badgeClass: "text-warning" },
                  { label: "Hypoxic (<92%)", count: data.healthVitals.spo2Buckets.hypoxic, colorClass: "bg-danger", badgeClass: "text-danger" },
                ]}
              />

              {(() => {
                const bmi = data.healthVitals.bmiBuckets ?? { underweight: 0, normal: 0, overweight: 0, obese: 0 };
                const bmiTotal = bmi.underweight + bmi.normal + bmi.overweight + bmi.obese;
                return (
                  <RiskBucketBar
                    title="Body Mass Index (BMI — South Asian / ICMR Cutoffs)"
                    total={bmiTotal}
                    items={[
                      { label: "Underweight (<18.5)", count: bmi.underweight, colorClass: "bg-sky-500", badgeClass: "text-sky-700" },
                      { label: "Normal (18.5–22.9)", count: bmi.normal, colorClass: "bg-success", badgeClass: "text-success" },
                      { label: "Overweight (23–24.9)", count: bmi.overweight, colorClass: "bg-amber-400", badgeClass: "text-amber-700" },
                      { label: "Obese (≥25.0)", count: bmi.obese, colorClass: "bg-danger", badgeClass: "text-danger" },
                    ]}
                  />
                );
              })()}
            </div>
          )}
        </Panel>
      </div>

      {/* ROW 6: Module 10 (Comms Delivery & WhatsApp Engagement) + Module 11 (Post-Camp Home-Visit Waitlist Demand) */}
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          title="10. Comms Delivery & WhatsApp Engagement"
          description="Email doorbell delivery + WhatsApp Cloud API sent → delivered → read & resident replies"
          icon={<MessageCircle />}
          action={
            <Link
              href="/admin/whatsapp"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              Open WA Inbox
              <ExternalLink className="size-3" />
            </Link>
          }
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-48 rounded-xl" />
            </div>
          ) : !data ? null : (
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-border bg-background/60 p-3">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Mail className="size-3" /> Emails Sent
                  </div>
                  <div className="mt-1 text-lg font-bold tabular-nums">{data.comms.emailSent}</div>
                  <div className="text-[11px] text-muted-foreground">{data.comms.emailFailed} failed</div>
                </div>
                <div className="rounded-xl border border-border bg-background/60 p-3">
                  <div className="text-[11px] text-muted-foreground">WA Sent</div>
                  <div className="mt-1 text-lg font-bold tabular-nums">{data.comms.whatsappSent}</div>
                  <div className="text-[11px] text-muted-foreground">{data.comms.whatsappFailed} failed</div>
                </div>
                <div className="rounded-xl border border-success/30 bg-success-bg/40 p-3">
                  <div className="text-[11px] text-muted-foreground">WA Read Rate</div>
                  <div className="mt-1 text-lg font-bold text-success tabular-nums">
                    {pct(data.comms.whatsappRead, data.comms.whatsappSent)}%
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {data.comms.whatsappDelivered} deliv · {data.comms.whatsappRead} read
                  </div>
                </div>
                <div className="rounded-xl border border-primary/30 bg-aqua/25 p-3">
                  <div className="text-[11px] text-muted-foreground">WA Reply Rate</div>
                  <div className="mt-1 text-lg font-bold text-primary tabular-nums">
                    {data.comms.whatsappResponseRatePct}%
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {data.comms.whatsappUniqueRepliers} residents · {data.comms.whatsappInboundMessages} msgs
                  </div>
                </div>
              </div>

              {data.comms.whatsappUnreadInbound > 0 && (
                <Link
                  href="/admin/whatsapp"
                  className="flex items-center justify-between rounded-xl border border-warning/45 bg-warning-bg/60 px-3.5 py-2.5 text-xs font-semibold text-warning hover:bg-warning-bg"
                >
                  <span>
                    {data.comms.whatsappUnreadInbound} unread inbound resident WhatsApp message
                    {data.comms.whatsappUnreadInbound === 1 ? "" : "s"} waiting for reply
                  </span>
                  <ExternalLink className="size-3.5" />
                </Link>
              )}
            </div>
          )}
        </Panel>

        <Panel
          title="11. Post-Camp Home-Visit Launch Waitlist Demand"
          description="Residents requesting priority access when Nivar Home Nurse Visits launch in Salarpuria Sanctity"
          icon={<Sparkles />}
          action={
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs"
              disabled={!data || syncingWaitlist || data.waitlistDemand.interestedCount === 0}
              onClick={() => void handleSyncWaitlist()}
            >
              {syncingWaitlist ? <Loader2 className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />}
              Sync to Waitlist CRM
            </Button>
          }
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-48 rounded-xl" />
            </div>
          ) : !data ? null : (
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-primary/30 bg-aqua/25 p-3">
                  <div className="text-[11px] text-muted-foreground">Interested</div>
                  <div className="mt-1 text-xl font-bold text-primary tabular-nums">
                    {data.waitlistDemand.interestedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-background/60 p-3">
                  <div className="text-[11px] text-muted-foreground">Camp Opt-In %</div>
                  <div className="mt-1 text-xl font-bold text-foreground tabular-nums">
                    {data.waitlistDemand.interestedPct}%
                  </div>
                </div>
                <div className="rounded-xl border border-success/30 bg-success-bg/40 p-3">
                  <div className="text-[11px] text-muted-foreground">Synced to CRM</div>
                  <div className="mt-1 text-xl font-bold text-success tabular-nums">
                    {data.waitlistDemand.syncedLeadCount}
                  </div>
                </div>
              </div>

              {data.waitlistDemand.byInterest.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                    Requested Home-Visit Services
                  </div>
                  <div className="space-y-1.5">
                    {data.waitlistDemand.byInterest.map((item) => {
                      const w = Math.max(
                        6,
                        (item.count / Math.max(1, data.waitlistDemand.interestedCount)) * 100,
                      );
                      return (
                        <div key={item.interest} className="space-y-1 text-xs">
                          <div className="flex justify-between gap-2">
                            <span className="font-medium text-foreground capitalize">
                              {item.interest.replace(/[_-]+/g, " ")}
                            </span>
                            <span className="font-semibold tabular-nums">{item.count}</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-signal" style={{ width: `${w}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
                  <Activity className="size-4 shrink-0" />
                  Service-level interest tags will appear as residents opt into home-visit launch alerts.
                </div>
              )}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
