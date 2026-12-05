"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  Award,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Filter,
  IndianRupee,
  LoaderCircle,
  MapPinned,
  MessageSquareText,
  PackageOpen,
  RefreshCw,
  ShieldAlert,
  Star,
  ThumbsUp,
  TrendingUp,
  UsersRound,
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { dayShortIST, dayTooltipIST } from "@/components/ops/ist-utils";
import { DutyStatusBadge } from "@/components/ops/ops-badges";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage, qs } from "@/lib/api";
import { formatDateTime, formatINR, formatINRCompact, formatNumber, relative } from "@/lib/format";
import type {
  AdminAnalyticsResponse,
  AnalyticsRange,
  FeedbackCategory,
  FeedbackSource,
  FeedbackStatus,
  FeedbackSubmission,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader, Panel, SearchInput, TableSkeleton } from "./admin-ui";
import { KpiCard, deltaOf } from "./dashboard-charts";
import { useAdminResource } from "./use-admin-data";

const RANGES: Array<{ value: AnalyticsRange; label: string }> = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
];

const FEEDBACK_CATEGORY_LABELS: Record<string, string> = {
  visit_care: "Visit care",
  app_ux: "App UX",
  bug_report: "Bug report",
  doctor_consult: "Doctor consult",
  nurse_care: "Nurse care",
  feature_request: "Feature request",
  general: "General",
};

const FEEDBACK_SOURCE_LABELS: Record<string, string> = {
  post_visit: "Post-visit",
  patient_app: "Patient app",
  nurse_portal: "Nurse portal",
  doctor_portal: "Doctor portal",
  admin_portal: "Admin portal",
  landing_footer: "Website footer",
};

const FEEDBACK_STATUS_META: Record<FeedbackStatus, { label: string; cls: string }> = {
  new: { label: "New", cls: "border-warning/50 bg-warning-bg text-warning" },
  reviewed: { label: "Reviewed", cls: "border-primary/40 bg-aqua/65 text-primary" },
  resolved: { label: "Resolved", cls: "border-success/40 bg-success-bg text-success" },
};

const INK = "var(--chart-1)";
const SIGNAL = "var(--chart-2)";
const MUTED_BAR = "var(--chart-5)";

interface FeedbackPageResponse {
  submissions: FeedbackSubmission[];
  total: number;
  page: number;
  limit: number;
  counts: {
    total: number;
    newCount: number;
    lowScoreNewCount: number;
  };
}

function parseRange(v: string | null): AnalyticsRange {
  if (v === "7d" || v === "30d" || v === "90d") return v;
  return "30d";
}

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildAnalyticsCsv(data: AdminAnalyticsResponse): string {
  const lines: string[] = [];
  const pushRow = (cols: unknown[]) => lines.push(cols.map(csvCell).join(","));

  pushRow(["Nivar Health Operations & Clinical Analytics (Non-PHI Aggregate Export)"]);
  pushRow(["Range", data.range, "From (IST)", data.fromDate, "To (IST)", data.toDate, "Generated At", data.generatedAt]);
  lines.push("");

  pushRow(["EXECUTIVE SUMMARY"]);
  pushRow(["Metric", "Value"]);
  pushRow(["Gross Revenue (INR)", data.summary.grossRevenue]);
  pushRow(["Previous Period Revenue (INR)", data.summary.prevPeriodRevenue]);
  pushRow(["Average Order Value (INR)", data.summary.avgOrderValue]);
  pushRow(["Total Bookings", data.summary.totalBookings]);
  pushRow(["Paid Bookings", data.summary.paidBookings]);
  pushRow(["Completed Bookings", data.summary.completedBookings]);
  pushRow(["Cancelled Bookings", data.summary.cancelledBookings]);
  pushRow(["Completion Rate (%)", data.summary.completionRate]);
  pushRow(["Cancellation Rate (%)", data.summary.cancellationRate]);
  pushRow(["Average Rating (1-5)", data.summary.avgRating ?? "N/A"]);
  pushRow(["NPS Score (-100 to +100)", data.summary.npsScore ?? "N/A"]);
  pushRow(["Total Feedback Submissions", data.summary.totalFeedback]);
  pushRow(["Open Red Flags", data.summary.openRedFlags]);
  pushRow(["Open Low-Score Feedback", data.summary.lowScoreOpen]);
  lines.push("");

  pushRow(["DAILY TREND (IST)"]);
  pushRow(["Date", "Bookings", "Completed", "Cancelled", "Revenue (INR)", "Leads"]);
  for (const row of data.dailySeries) {
    pushRow([row.date, row.bookings, row.completed, row.cancelled, row.revenue, row.leads]);
  }
  lines.push("");

  pushRow(["CONVERSION FUNNEL"]);
  pushRow(["Stage", "Count"]);
  pushRow(["Leads Received", data.funnel.leads]);
  pushRow(["Leads Contacted", data.funnel.leadsContacted]);
  pushRow(["Leads Converted", data.funnel.leadsConverted]);
  pushRow(["Bookings Created", data.funnel.bookingsCreated]);
  pushRow(["Bookings Confirmed", data.funnel.confirmed]);
  pushRow(["Visits Completed", data.funnel.completed]);
  pushRow(["Visits Rated", data.funnel.rated]);
  lines.push("");

  pushRow(["BENGALURU ZONE & WAITLIST DEMAND"]);
  pushRow(["Zone", "Active", "Bookings", "Completed", "Revenue (INR)", "Waitlist Leads"]);
  for (const z of data.zoneBreakdown) {
    pushRow([z.zoneName, z.isActive ? "Active" : "Waitlist", z.bookings, z.completed, z.revenue, z.waitlistLeads]);
  }
  lines.push("");

  pushRow(["TOP PACKAGES"]);
  pushRow(["Package", "Bookings", "Revenue (INR)"]);
  for (const p of data.packageBreakdown) {
    pushRow([p.name, p.count, p.revenue]);
  }
  lines.push("");

  pushRow(["TOP SERVICES"]);
  pushRow(["Code", "Service", "Category", "Bookings", "Est. Revenue (INR)"]);
  for (const s of data.serviceBreakdown) {
    pushRow([s.code, s.name, s.category, s.count, s.revenue]);
  }
  lines.push("");

  pushRow(["SLA ADHERENCE"]);
  pushRow(["SLA", "On-Time (%)", "Sample Size", "Average Minutes"]);
  pushRow(["Dispatch Assign (<15m)", data.slaAdherence.assignOnTimePct ?? "N/A", data.slaAdherence.assignSample, data.slaAdherence.avgAssignMin ?? "N/A"]);
  pushRow(["Nurse Arrival On-Time", data.slaAdherence.arrivalOnTimePct ?? "N/A", data.slaAdherence.arrivalSample, "N/A"]);
  pushRow(["Report Sign-Off (<30m)", data.slaAdherence.reportOnTimePct ?? "N/A", data.slaAdherence.reportSample, data.slaAdherence.avgReportMin ?? "N/A"]);
  pushRow(["Callback SLA (<30m)", data.slaAdherence.callbackOnTimePct ?? "N/A", data.slaAdherence.callbackSample, data.slaAdherence.avgCallbackMin ?? "N/A"]);
  lines.push("");

  pushRow(["STAFF PERFORMANCE (AGGREGATE)"]);
  pushRow(["Staff", "Role", "Duty Status", "Completed Visits", "Active Now", "Avg Rating", "Ratings Count"]);
  for (const st of data.staffPerformance) {
    pushRow([st.name, st.role, st.dutyStatus, st.completedVisits, st.activeNow, st.avgRating ?? "N/A", st.ratingCount]);
  }

  return lines.join("\r\n");
}

function slaColorClass(pct: number | null): { bar: string; text: string; badge: string } {
  if (pct === null) {
    return {
      bar: "bg-muted-foreground/30",
      text: "text-muted-foreground",
      badge: "border-border bg-muted text-muted-foreground",
    };
  }
  if (pct >= 90) {
    return {
      bar: "bg-success",
      text: "text-success",
      badge: "border-success/40 bg-success-bg text-success",
    };
  }
  if (pct >= 75) {
    return {
      bar: "bg-warning",
      text: "text-warning",
      badge: "border-warning/50 bg-warning-bg text-warning",
    };
  }
  return {
    bar: "bg-danger",
    text: "text-danger",
    badge: "border-danger/50 bg-danger-bg text-danger",
  };
}

function isLowScore(sub: FeedbackSubmission): boolean {
  return (typeof sub.rating === "number" && sub.rating <= 3) || (typeof sub.npsScore === "number" && sub.npsScore <= 6);
}

function DailyTooltip({
  active,
  payload,
  mode,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{
    payload?: { date: string; bookings: number; completed: number; cancelled: number; revenue: number; leads: number };
  }>;
  mode: "revenue" | "bookings";
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="rounded-lg border border-border/80 bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="font-semibold text-foreground">{dayTooltipIST(row.date)}</div>
      {mode === "revenue" ? (
        <div className="mt-1 space-y-0.5 text-muted-foreground tabular-nums">
          <div className="font-semibold text-success">{formatINR(row.revenue)}</div>
          <div>
            {row.bookings} booking{row.bookings === 1 ? "" : "s"} · {row.leads} lead{row.leads === 1 ? "" : "s"}
          </div>
        </div>
      ) : (
        <div className="mt-1 space-y-0.5 text-muted-foreground tabular-nums">
          <div className="font-semibold text-foreground">
            {row.bookings} total · {row.completed} completed
          </div>
          <div>
            {row.cancelled} cancelled · {row.leads} lead{row.leads === 1 ? "" : "s"}
          </div>
        </div>
      )}
    </div>
  );
}

function ZoneTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{
    payload?: { zoneName: string; bookings: number; completed: number; waitlistLeads: number; revenue: number; isActive: boolean };
  }>;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="rounded-lg border border-border/80 bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="font-semibold text-foreground">{row.zoneName}</div>
      <div className="mt-1 space-y-0.5 text-muted-foreground tabular-nums">
        <div>
          Bookings: <strong className="text-foreground">{row.bookings}</strong> ({row.completed} completed)
        </div>
        <div>
          Waitlist leads: <strong className="text-warning">{row.waitlistLeads}</strong>
        </div>
        <div>
          Revenue: <strong className="text-success">{formatINR(row.revenue)}</strong>
        </div>
      </div>
    </div>
  );
}

export function AnalyticsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const range = parseRange(searchParams.get("range"));

  const analytics = useAdminResource<AdminAnalyticsResponse>(`/admin/analytics?range=${range}`, {
    debounceMs: 1200,
    events: ["booking:updated", "lead:updated", "alert:created"],
  });

  // Staff role filter
  const [staffRoleFilter, setStaffRoleFilter] = useState<"all" | "nurse" | "doctor">("all");

  const tabParam = searchParams.get("tab");
  const [seenTab, setSeenTab] = useState<string | null>(tabParam);

  // Feedback triage state
  const [fbStatus, setFbStatus] = useState<"all" | FeedbackStatus>("all");
  const [fbCategory, setFbCategory] = useState<string>("all");
  const [fbSource, setFbSource] = useState<string>("all");
  const [fbLowScoreOnly, setFbLowScoreOnly] = useState<boolean>(tabParam === "feedback");
  const [fbSearch, setFbSearch] = useState("");
  const [fbDebouncedSearch, setFbDebouncedSearch] = useState("");
  const [fbPage, setFbPage] = useState(1);

  if (seenTab !== tabParam) {
    setSeenTab(tabParam);
    if (tabParam === "feedback") {
      setFbLowScoreOnly(true);
      setFbPage(1);
    }
  }

  const [fbState, setFbState] = useState<{
    query: string | null;
    data: FeedbackPageResponse | null;
    error: string | null;
  }>({ query: null, data: null, error: null });
  const [fbNonce, setFbNonce] = useState(0);
  const [triageTarget, setTriageTarget] = useState<FeedbackSubmission | null>(null);
  const [triageStatus, setTriageStatus] = useState<FeedbackStatus>("reviewed");
  const [triageNotes, setTriageNotes] = useState("");
  const [triageSaving, setTriageSaving] = useState(false);
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setFbDebouncedSearch(fbSearch.trim());
      setFbPage(1);
    }, 280);
    return () => clearTimeout(t);
  }, [fbSearch]);

  const feedbackQuery = qs({
    status: fbStatus === "all" ? undefined : fbStatus,
    category: fbCategory === "all" ? undefined : fbCategory,
    source: fbSource === "all" ? undefined : fbSource,
    lowScoreOnly: fbLowScoreOnly ? "true" : undefined,
    search: fbDebouncedSearch || undefined,
    page: fbPage,
    limit: 15,
  });

  const loadFeedback = useCallback(() => setFbNonce((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<FeedbackPageResponse>(`/admin/feedback${feedbackQuery}`, { signal: controller.signal })
      .then((res) => {
        setFbState({ query: feedbackQuery, data: res, error: null });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setFbState((prev) => ({
          query: feedbackQuery,
          data: prev.query === feedbackQuery ? prev.data : null,
          error: errorMessage(err, "Couldn't load feedback submissions."),
        }));
      });
    return () => controller.abort();
  }, [feedbackQuery, fbNonce]);

  const fbData = fbState.data;
  const fbError = fbState.query === feedbackQuery ? fbState.error : null;
  const fbLoading = fbState.query !== feedbackQuery;

  const setRange = (nextRange: AnalyticsRange) => {
    const sp = new URLSearchParams(searchParams.toString());
    sp.set("range", nextRange);
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  };

  const handleExportCsv = () => {
    if (!analytics.data) return;
    const csv = buildAnalyticsCsv(analytics.data);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `nivar-analytics-${analytics.data.range}-${analytics.data.toDate}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success("Analytics CSV exported", { description: "Aggregate non-PHI metrics downloaded." });
  };

  const openTriageDialog = (sub: FeedbackSubmission) => {
    setTriageTarget(sub);
    setTriageStatus(sub.status === "new" ? "reviewed" : sub.status);
    setTriageNotes(sub.adminNotes ?? "");
  };

  const submitTriage = async () => {
    if (!triageTarget || triageSaving) return;
    setTriageSaving(true);
    try {
      const { submission } = await api.patch<{ submission: FeedbackSubmission }>(`/admin/feedback/${triageTarget.id}`, {
        status: triageStatus,
        adminNotes: triageNotes.trim(),
      });
      setFbState((prev) =>
        prev.data
          ? {
              ...prev,
              data: {
                ...prev.data,
                submissions: prev.data.submissions.map((item) => (item.id === submission.id ? submission : item)),
              },
            }
          : prev,
      );
      toast.success(`Feedback marked ${FEEDBACK_STATUS_META[submission.status].label}`);
      setTriageTarget(null);
      loadFeedback();
      analytics.reload();
    } catch (err) {
      toast.error("Couldn't update feedback", { description: errorMessage(err) });
    } finally {
      setTriageSaving(false);
    }
  };

  const quickUpdateFeedbackStatus = async (sub: FeedbackSubmission, nextStatus: FeedbackStatus) => {
    if (quickBusyId) return;
    setQuickBusyId(sub.id);
    try {
      const { submission } = await api.patch<{ submission: FeedbackSubmission }>(`/admin/feedback/${sub.id}`, {
        status: nextStatus,
      });
      setFbState((prev) =>
        prev.data
          ? {
              ...prev,
              data: {
                ...prev.data,
                submissions: prev.data.submissions.map((item) => (item.id === submission.id ? submission : item)),
              },
            }
          : prev,
      );
      toast.success(`Marked ${FEEDBACK_STATUS_META[nextStatus].label}`);
      loadFeedback();
      analytics.reload();
    } catch (err) {
      toast.error("Couldn't update feedback", { description: errorMessage(err) });
    } finally {
      setQuickBusyId(null);
    }
  };

  const d = analytics.data;
  const loading = analytics.loading;

  const filteredStaff = useMemo(() => {
    const list = d?.staffPerformance ?? [];
    if (staffRoleFilter === "all") return list;
    return list.filter((s) => s.role === staffRoleFilter);
  }, [d?.staffPerformance, staffRoleFilter]);

  const funnelSteps = useMemo(() => {
    if (!d) return [];
    const f = d.funnel;
    return [
      { key: "leads", label: "Leads received", count: f.leads, prev: null as number | null },
      { key: "bookings", label: "Bookings created", count: f.bookingsCreated, prev: f.leads > 0 ? f.leads : null },
      { key: "confirmed", label: "Confirmed", count: f.confirmed, prev: f.bookingsCreated },
      { key: "completed", label: "Completed visits", count: f.completed, prev: f.confirmed },
      { key: "rated", label: "Rated by patient", count: f.rated, prev: f.completed },
    ];
  }, [d]);

  const funnelMax = useMemo(() => Math.max(1, ...funnelSteps.map((s) => s.count)), [funnelSteps]);

  const slaItems = useMemo(() => {
    if (!d) return [];
    const s = d.slaAdherence;
    return [
      {
        key: "assign",
        label: "Assign within 15m",
        pct: s.assignOnTimePct,
        sample: s.assignSample,
        avgLabel: s.avgAssignMin !== null ? `Avg ${s.avgAssignMin} min` : "No samples",
      },
      {
        key: "arrival",
        label: "Nurse arrival on time",
        pct: s.arrivalOnTimePct,
        sample: s.arrivalSample,
        avgLabel: s.arrivalSample > 0 ? `${s.arrivalSample} tracked trips` : "No samples",
      },
      {
        key: "report",
        label: "Report signed within 30m",
        pct: s.reportOnTimePct,
        sample: s.reportSample,
        avgLabel: s.avgReportMin !== null ? `Avg ${s.avgReportMin} min` : "No samples",
      },
      {
        key: "callback",
        label: "Callback within 30m",
        pct: s.callbackOnTimePct,
        sample: s.callbackSample,
        avgLabel: s.avgCallbackMin !== null ? `Avg ${s.avgCallbackMin} min` : "No samples",
      },
    ];
  }, [d]);

  const dailySeries = d?.dailySeries ?? [];
  const revenueConfig = { revenue: { label: "Revenue", color: SIGNAL } } satisfies ChartConfig;
  const bookingsConfig = {
    bookings: { label: "Bookings", color: INK },
    completed: { label: "Completed", color: SIGNAL },
  } satisfies ChartConfig;
  const zoneConfig = {
    bookings: { label: "Bookings", color: INK },
    waitlistLeads: { label: "Waitlist leads", color: "var(--warning)" },
  } satisfies ChartConfig;

  const zoneChartData = useMemo(
    () =>
      (d?.zoneBreakdown ?? []).slice(0, 8).map((z) => ({
        ...z,
        shortName: z.zoneName.split(" (")[0].slice(0, 20),
      })),
    [d?.zoneBreakdown],
  );

  const axisProps = { tickLine: false, axisLine: false, tickMargin: 8 } as const;
  const fbRows = fbData?.submissions ?? [];
  const fbTotal = fbData?.total ?? 0;
  const fbPages = Math.max(1, Math.ceil(fbTotal / 15));

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Non-PHI Operational Intelligence · IST"
        title="Operations & Clinical Analytics"
        description={
          d
            ? `Aggregated metrics from ${dayTooltipIST(d.fromDate)} to ${dayTooltipIST(d.toDate)} · zero clinical PHI exposed`
            : "Revenue trends, conversion funnel, zone demand, SLA adherence, staff ratings, and feedback triage"
        }
        actions={
          <>
            <div
              role="group"
              aria-label="Analytics time range"
              className="inline-flex h-9 items-center rounded-lg border border-border bg-card p-0.5"
            >
              {RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  aria-pressed={range === r.value}
                  onClick={() => setRange(r.value)}
                  className={cn(
                    "h-full rounded-md px-3 text-xs font-semibold transition-colors outline-none focus-ring",
                    range === r.value
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 bg-card"
              onClick={() => {
                analytics.reload();
                loadFeedback();
              }}
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9"
              disabled={!d}
              onClick={handleExportCsv}
            >
              <Download className="size-3.5" />
              Export CSV
            </Button>
          </>
        }
      />

      {analytics.error && (
        <ErrorState
          message={analytics.error}
          onRetry={() => {
            analytics.reload();
            loadFeedback();
          }}
        />
      )}

      {/* Society Health Camp Analytics Spotlight Banner */}
      <div className="flex flex-col gap-3 rounded-[14px] border border-primary/25 bg-aqua/25 px-4 py-3.5 shadow-soft sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-primary/25 bg-card text-primary">
            <Building2 className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold tracking-wide text-primary uppercase">
              Active Pilot · Society Health Camp
            </div>
            <p className="text-sm font-semibold text-foreground">
              Salarpuria Sanctity Camp Intelligence (11 Live Modules)
            </p>
            <p className="text-xs text-muted-foreground">
              Track 100 FCFS Free CBC burn, 7-stage funnel, doctor consult AOV lift, tower penetration, anonymized RWA
              vitals &amp; home-visit waitlist demand.
            </p>
          </div>
        </div>
        <Link
          href="/admin/camp?tab=analytics"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Open Camp Analytics
          <ExternalLink className="size-3.5" />
        </Link>
      </div>

      {/* Executive KPI Strip (6 cards) */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          compact
          label="Gross Revenue"
          icon={<IndianRupee />}
          value={d ? formatINRCompact(d.summary.grossRevenue) : "—"}
          delta={
            d
              ? deltaOf(d.summary.grossRevenue, d.summary.prevPeriodRevenue, "vs prev period", formatINRCompact)
              : undefined
          }
          loading={loading}
        />
        <KpiCard
          compact
          label="Avg Order Value"
          icon={<TrendingUp />}
          value={d ? formatINR(d.summary.avgOrderValue) : "—"}
          sub={d ? `${formatNumber(d.summary.paidBookings)} paid visits` : undefined}
          loading={loading}
        />
        <KpiCard
          compact
          label="Completion Rate"
          icon={<CheckCircle2 />}
          value={d ? `${d.summary.completionRate}%` : "—"}
          sub={
            d
              ? `${formatNumber(d.summary.completedBookings)} done · ${formatNumber(d.summary.cancelledBookings)} cancelled`
              : undefined
          }
          loading={loading}
        />
        <KpiCard
          compact
          label="Avg Rating"
          icon={<Star />}
          value={d?.summary.avgRating !== null && d?.summary.avgRating !== undefined ? `${d.summary.avgRating.toFixed(2)} ★` : "—"}
          sub={d ? `${formatNumber(d.summary.totalFeedback)} responses` : undefined}
          href="#feedback"
          loading={loading}
        />
        <KpiCard
          compact
          label="NPS Score"
          icon={<ThumbsUp />}
          value={
            d?.summary.npsScore !== null && d?.summary.npsScore !== undefined
              ? `${d.summary.npsScore > 0 ? "+" : ""}${d.summary.npsScore}`
              : "—"
          }
          sub={
            d
              ? `${d.feedbackBreakdown.promoters}P · ${d.feedbackBreakdown.passives}N · ${d.feedbackBreakdown.detractors}D`
              : undefined
          }
          href="#feedback"
          loading={loading}
        />
        <KpiCard
          compact
          label="Open Red Flags"
          icon={<ShieldAlert />}
          value={d ? formatNumber(d.summary.openRedFlags) : "—"}
          sub={
            d
              ? d.summary.lowScoreOpen > 0
                ? `${d.summary.lowScoreOpen} low-score feedback open`
                : "All clinical alerts clear"
              : undefined
          }
          href="/admin/bookings?severity=critical"
          highlight={d && d.summary.openRedFlags > 0 ? "danger" : undefined}
          loading={loading}
        />
      </div>

      {/* Revenue & Bookings Daily Trend */}
      <section id="revenue" className="scroll-mt-20">
        <Panel
          title="Revenue & Bookings Daily Trend"
          description={d ? `${range} IST daily breakdown · ${formatNumber(d.summary.totalBookings)} total bookings` : "Daily revenue and bookings"}
          icon={<BarChart3 />}
        >
          {loading ? (
            <div className="grid gap-6 p-5 lg:grid-cols-2">
              <Skeleton className="h-64 rounded-xl" />
              <Skeleton className="h-64 rounded-xl" />
            </div>
          ) : dailySeries.length === 0 ? (
            <EmptyState icon={<BarChart3 />} title="No activity in this window" body="Try switching to a wider date range." />
          ) : (
            <div className="grid gap-6 p-5 lg:grid-cols-2">
              <div className="min-w-0">
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-muted-foreground">Daily revenue collected</div>
                    <div className="mt-0.5 text-xl font-semibold tracking-tight tabular-nums">
                      {formatINR(d?.summary.grossRevenue ?? 0)}
                    </div>
                  </div>
                  <span className="text-xs text-muted-foreground">INR · paid visits</span>
                </div>
                <ChartContainer id="analytics-revenue" config={revenueConfig} className="aspect-auto h-64 w-full">
                  <AreaChart data={dailySeries} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                    <defs>
                      <linearGradient id="analytics-rev-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--color-revenue)" stopOpacity={0.2} />
                        <stop offset="100%" stopColor="var(--color-revenue)" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                    <XAxis dataKey="date" tickFormatter={dayShortIST} minTickGap={18} {...axisProps} />
                    <YAxis tickFormatter={(v: number) => formatINRCompact(v)} width={56} {...axisProps} />
                    <ChartTooltip
                      cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
                      content={<DailyTooltip mode="revenue" />}
                    />
                    <Area
                      dataKey="revenue"
                      type="monotone"
                      stroke="var(--color-revenue)"
                      strokeWidth={2}
                      fill="url(#analytics-rev-fill)"
                      isAnimationActive={false}
                      dot={false}
                      activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)", fill: "var(--color-revenue)" }}
                    />
                  </AreaChart>
                </ChartContainer>
              </div>

              <div className="min-w-0">
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-muted-foreground">Daily bookings &amp; completed visits</div>
                    <div className="mt-0.5 text-xl font-semibold tracking-tight tabular-nums">
                      {formatNumber(d?.summary.totalBookings ?? 0)}{" "}
                      <span className="text-sm font-normal text-muted-foreground">
                        ({formatNumber(d?.summary.completedBookings ?? 0)} completed)
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2 rounded-xs bg-foreground" /> Bookings
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2 rounded-xs bg-signal" /> Completed
                    </span>
                  </div>
                </div>
                <ChartContainer id="analytics-bookings" config={bookingsConfig} className="aspect-auto h-64 w-full">
                  <BarChart data={dailySeries} margin={{ top: 8, right: 4, bottom: 0, left: -16 }} barGap={2}>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                    <XAxis dataKey="date" tickFormatter={dayShortIST} minTickGap={18} {...axisProps} />
                    <YAxis allowDecimals={false} width={44} {...axisProps} />
                    <ChartTooltip
                      cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                      content={<DailyTooltip mode="bookings" />}
                    />
                    <Bar dataKey="bookings" fill="var(--color-bookings)" radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />
                    <Bar dataKey="completed" fill="var(--color-completed)" radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />
                  </BarChart>
                </ChartContainer>
              </div>
            </div>
          )}
        </Panel>
      </section>

      {/* Conversion Funnel + 4 SLA Adherence Bars */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Conversion Funnel"
          description="Leads → Bookings → Confirmed → Completed → Rated"
          icon={<Activity />}
        >
          {loading || !d ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-9 rounded-lg" />
              ))}
            </div>
          ) : (
            <div className="space-y-3.5 p-5">
              {funnelSteps.map((step, idx) => {
                const widthPct = step.count > 0 ? Math.max(6, Math.round((step.count / funnelMax) * 100)) : 0;
                const convPct =
                  step.prev && step.prev > 0 ? Math.min(100, Math.round((step.count / step.prev) * 100)) : null;
                return (
                  <div key={step.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-foreground">
                        {idx + 1}. {step.label}
                      </span>
                      <div className="flex items-center gap-2 tabular-nums">
                        {convPct !== null && (
                          <span className="rounded-full bg-muted px-2 py-px text-[11px] font-medium text-muted-foreground">
                            {convPct}% of prev
                          </span>
                        )}
                        <span className="min-w-9 text-right text-sm font-semibold text-foreground">
                          {formatNumber(step.count)}
                        </span>
                      </div>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          "h-full rounded-full transition-[width] duration-500",
                          idx === funnelSteps.length - 1 ? "bg-success" : idx >= 2 ? "bg-primary" : "bg-foreground/80",
                        )}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-border/70 pt-3.5 text-xs">
                <div className="rounded-lg bg-muted/45 px-3 py-2">
                  <div className="text-muted-foreground">Leads contacted</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums">
                    {formatNumber(d.funnel.leadsContacted)} / {formatNumber(d.funnel.leads)}
                  </div>
                </div>
                <div className="rounded-lg bg-muted/45 px-3 py-2">
                  <div className="text-muted-foreground">Leads converted to booking</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums">
                    {formatNumber(d.funnel.leadsConverted)}{" "}
                    {d.funnel.leads > 0 && (
                      <span className="text-xs font-normal text-muted-foreground">
                        ({Math.round((d.funnel.leadsConverted / d.funnel.leads) * 100)}%)
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </Panel>

        <Panel
          title="SLA Adherence"
          description="Operational speed across dispatch, nurse arrival, clinical sign-off & callbacks"
          icon={<Clock />}
        >
          {loading || !d ? (
            <div className="space-y-4 p-5">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-12 rounded-lg" />
              ))}
            </div>
          ) : (
            <div className="space-y-4 p-5">
              {slaItems.map((item) => {
                const tone = slaColorClass(item.pct);
                return (
                  <div key={item.key} className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground">{item.label}</span>
                      <div className="flex items-center gap-2 tabular-nums">
                        <span className="text-muted-foreground">{item.avgLabel}</span>
                        <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-bold", tone.badge)}>
                          {item.pct !== null ? `${item.pct}%` : "N/A"}
                        </span>
                      </div>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("h-full rounded-full transition-[width] duration-500", tone.bar)}
                        style={{ width: `${item.pct ?? 0}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      Sample: {formatNumber(item.sample)} measured {item.sample === 1 ? "event" : "events"}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      {/* Bengaluru Zone & Waitlist Demand + Top Packages & Services */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Bengaluru Zone & Waitlist Demand"
          description="Active HSR/border bookings vs waitlist lead demand for expansion planning"
          icon={<MapPinned />}
          action={
            <Link
              href="/admin/zones"
              className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-aqua/60 focus-ring"
            >
              Manage zones →
            </Link>
          }
        >
          {loading ? (
            <div className="p-5">
              <Skeleton className="h-64 rounded-xl" />
            </div>
          ) : zoneChartData.length === 0 ? (
            <EmptyState icon={<MapPinned />} title="No zone activity yet" body="Bookings and waitlist leads by zone will appear here." />
          ) : (
            <div className="space-y-4 p-5">
              <ChartContainer id="analytics-zones" config={zoneConfig} className="aspect-auto h-56 w-full">
                <BarChart data={zoneChartData} layout="vertical" margin={{ top: 4, right: 12, bottom: 0, left: 6 }}>
                  <CartesianGrid horizontal={false} stroke="var(--border)" strokeOpacity={0.7} />
                  <XAxis type="number" allowDecimals={false} {...axisProps} />
                  <YAxis type="category" dataKey="shortName" width={118} {...axisProps} />
                  <ChartTooltip cursor={{ fill: "var(--muted)", opacity: 0.5 }} content={<ZoneTooltip />} />
                  <Bar dataKey="bookings" fill="var(--color-bookings)" radius={[0, 3, 3, 0]} maxBarSize={14} isAnimationActive={false}>
                    {zoneChartData.map((entry, idx) => (
                      <Cell key={entry.zoneId ?? entry.zoneName ?? idx} fill={entry.isActive ? INK : MUTED_BAR} />
                    ))}
                  </Bar>
                  <Bar dataKey="waitlistLeads" fill="var(--color-waitlistLeads)" radius={[0, 3, 3, 0]} maxBarSize={14} isAnimationActive={false} />
                </BarChart>
              </ChartContainer>

              <div className="divide-y divide-border/70 rounded-xl border border-border">
                {(d?.zoneBreakdown ?? []).slice(0, 6).map((z) => (
                  <div key={z.zoneId ?? z.zoneName} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-foreground">{z.zoneName}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold",
                          z.isActive ? "bg-success-bg text-success" : "bg-warning-bg text-warning",
                        )}
                      >
                        {z.isActive ? "Active" : "Waitlist"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 tabular-nums text-muted-foreground">
                      <span>
                        <strong className="text-foreground">{z.bookings}</strong> visits
                      </span>
                      {z.waitlistLeads > 0 && (
                        <span className="text-warning">
                          <strong>{z.waitlistLeads}</strong> waitlist
                        </span>
                      )}
                      <span className="min-w-14 text-right font-semibold text-foreground">{formatINRCompact(z.revenue)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>

        <Panel
          title="Top Packages & Services"
          description="Volume and revenue across home check-up packages and individual tests"
          icon={<PackageOpen />}
          action={
            <Link
              href="/admin/packages"
              className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-aqua/60 focus-ring"
            >
              Edit catalog →
            </Link>
          }
        >
          {loading || !d ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-8 rounded-lg" />
              ))}
            </div>
          ) : (
            <div className="grid gap-5 p-5">
              <div>
                <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Packages</h3>
                {d.packageBreakdown.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No package bookings in this period.</p>
                ) : (
                  <div className="space-y-2.5">
                    {d.packageBreakdown.slice(0, 5).map((p) => {
                      const maxPkg = Math.max(1, ...d.packageBreakdown.map((x) => x.count));
                      const pct = Math.max(8, Math.round((p.count / maxPkg) * 100));
                      return (
                        <div key={p.packageId ?? p.name} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-medium text-foreground">{p.name}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              <strong className="text-foreground">{p.count}</strong> · {formatINRCompact(p.revenue)}
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="border-t border-border/70 pt-4">
                <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Individual Services</h3>
                {d.serviceBreakdown.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No individual service bookings in this period.</p>
                ) : (
                  <div className="space-y-2.5">
                    {d.serviceBreakdown.slice(0, 6).map((s) => {
                      const maxSvc = Math.max(1, ...d.serviceBreakdown.map((x) => x.count));
                      const pct = Math.max(8, Math.round((s.count / maxSvc) * 100));
                      return (
                        <div key={s.code} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate font-medium text-foreground">{s.name}</span>
                              <span className="rounded bg-muted px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                                {s.code}
                              </span>
                            </span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              <strong className="text-foreground">{s.count}</strong> · {formatINRCompact(s.revenue)}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-foreground/80" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Staff Performance & Ratings Table */}
      <Panel
        title="Staff Performance & Ratings"
        description="Nurse and doctor completed throughput, current live load, and patient satisfaction"
        icon={<Award />}
        action={
          <div className="inline-flex h-8 items-center rounded-lg border border-border bg-background p-0.5 text-xs">
            {(["all", "nurse", "doctor"] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={staffRoleFilter === r}
                onClick={() => setStaffRoleFilter(r)}
                className={cn(
                  "h-full rounded-md px-2.5 font-medium capitalize transition-colors outline-none focus-ring",
                  staffRoleFilter === r
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {r === "all" ? "All staff" : `${r}s`}
              </button>
            ))}
          </div>
        }
      >
        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : filteredStaff.length === 0 ? (
          <EmptyState icon={<UsersRound />} title="No staff performance rows" body="Staff visits and ratings in this range will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <Table className="min-w-[720px]">
              <TableHeader className="bg-muted/40 [&_tr]:border-border/70">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-10 pl-5 text-xs font-medium text-muted-foreground">Clinician</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Role</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Duty Status</TableHead>
                  <TableHead className="text-right text-xs font-medium text-muted-foreground">Completed ({range})</TableHead>
                  <TableHead className="text-right text-xs font-medium text-muted-foreground">Active Now</TableHead>
                  <TableHead className="text-right text-xs font-medium text-muted-foreground">Avg Rating</TableHead>
                  <TableHead className="pr-5 text-right text-xs font-medium text-muted-foreground">Visits</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredStaff.map((member) => {
                  const filterHref =
                    member.role === "nurse"
                      ? `/admin/bookings?nurseId=${member.id}`
                      : `/admin/bookings?doctorId=${member.id}`;
                  return (
                    <TableRow key={member.id} className="border-border/70">
                      <TableCell className="py-3 pl-5 font-medium text-foreground">
                        {member.name}
                        {!member.isActive && (
                          <span className="ml-2 rounded border border-danger/35 bg-danger-bg px-1.5 py-px text-[10px] font-semibold text-danger">
                            Inactive
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 text-xs capitalize text-muted-foreground">{member.role}</TableCell>
                      <TableCell className="py-3">
                        <DutyStatusBadge status={member.dutyStatus} compact />
                      </TableCell>
                      <TableCell className="py-3 text-right font-semibold tabular-nums">
                        {formatNumber(member.completedVisits)}
                      </TableCell>
                      <TableCell className="py-3 text-right tabular-nums">
                        {member.activeNow > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-aqua px-2 py-0.5 text-[11px] font-semibold text-primary">
                            {member.activeNow} live
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">0</span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 text-right tabular-nums">
                        {member.avgRating !== null ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
                            <Star className="size-3.5 fill-saffron text-saffron" aria-hidden />
                            {member.avgRating.toFixed(2)}
                            <span className="font-normal text-muted-foreground">({member.ratingCount})</span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">No ratings</span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 pr-5 text-right">
                        <Link
                          href={filterHref}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          View visits
                          <ExternalLink className="size-3" aria-hidden />
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>

      {/* Feedback & CSAT Dimensions + Interactive Triage Inbox */}
      <section id="feedback" className="scroll-mt-20 space-y-5">
        {d && (
          <div className="grid gap-5 lg:grid-cols-3">
            <Panel
              title="CSAT Experience Dimensions"
              description="Post-visit sub-ratings across care touchpoints (1–5★)"
              icon={<Star />}
              className="lg:col-span-2"
            >
              <div className="grid gap-4 p-5 sm:grid-cols-2">
                {(
                  [
                    { label: "Nurse bedside care", value: d.feedbackBreakdown.dimensions.nurseCare },
                    { label: "Doctor video clarity", value: d.feedbackBreakdown.dimensions.doctorClarity },
                    { label: "Smart ECG & devices", value: d.feedbackBreakdown.dimensions.smartDevice },
                    { label: "Booking & app ease", value: d.feedbackBreakdown.dimensions.bookingEase },
                  ] as const
                ).map((dim) => (
                  <div key={dim.label} className="rounded-xl border border-border bg-background/50 p-3.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-foreground">{dim.label}</span>
                      <span className="font-semibold tabular-nums text-foreground">
                        {dim.value !== null ? `${dim.value.toFixed(2)} / 5` : "—"}
                      </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-500"
                        style={{ width: dim.value !== null ? `${Math.round((dim.value / 5) * 100)}%` : "0%" }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel
              title="Feedback by Category"
              description={`${formatNumber(d.feedbackBreakdown.total)} submissions in ${range}`}
              icon={<Filter />}
            >
              <div className="p-5">
                {d.feedbackBreakdown.byCategory.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No categorized feedback in this range yet.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {d.feedbackBreakdown.byCategory.map((cat) => (
                      <li key={cat.category} className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-foreground">
                          {FEEDBACK_CATEGORY_LABELS[cat.category] ?? cat.category}
                        </span>
                        <span className="flex items-center gap-2 tabular-nums text-muted-foreground">
                          {cat.avgRating !== null && <span>{cat.avgRating.toFixed(1)}★</span>}
                          <span className="rounded-full bg-muted px-2 py-0.5 font-semibold text-foreground">
                            {cat.count}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
          </div>
        )}

        <Panel
          title="Patient & Staff Feedback Triage"
          description={
            fbData
              ? `${fbData.counts.newCount} new · ${fbData.counts.lowScoreNewCount} low-score alerts · ${fbData.counts.total} total`
              : "Review post-visit ratings, NPS comments, and portal bug reports"
          }
          icon={<MessageSquareText />}
        >
          {/* Feedback Filter Bar */}
          <div className="flex flex-col gap-3 border-b border-border/70 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "new", "reviewed", "resolved"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  aria-pressed={fbStatus === st}
                  onClick={() => {
                    setFbStatus(st);
                    setFbPage(1);
                  }}
                  className={cn(
                    "inline-flex h-8 items-center rounded-full border px-3 text-xs font-semibold capitalize transition-colors outline-none focus-ring",
                    fbStatus === st
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {st === "all" ? "All" : FEEDBACK_STATUS_META[st].label}
                </button>
              ))}

              <button
                type="button"
                aria-pressed={fbLowScoreOnly}
                onClick={() => {
                  setFbLowScoreOnly((v) => !v);
                  setFbPage(1);
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors outline-none focus-ring",
                  fbLowScoreOnly
                    ? "border-danger bg-danger text-white"
                    : "border-danger/35 bg-danger-bg/60 text-danger hover:bg-danger-bg",
                )}
              >
                <ShieldAlert className="size-3.5" aria-hidden />
                Low-score alerts
                {fbData && fbData.counts.lowScoreNewCount > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-px text-[10.5px] font-bold tabular-nums",
                      fbLowScoreOnly ? "bg-white/20 text-white" : "bg-danger text-white",
                    )}
                  >
                    {fbData.counts.lowScoreNewCount}
                  </span>
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={fbCategory}
                onValueChange={(v) => {
                  setFbCategory((v as string) ?? "all");
                  setFbPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-36 bg-card text-xs" aria-label="Filter feedback by category">
                  <SelectValue>
                    {(v: string) => (v === "all" ? "All categories" : FEEDBACK_CATEGORY_LABELS[v] ?? v)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {(Object.keys(FEEDBACK_CATEGORY_LABELS) as FeedbackCategory[]).map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {FEEDBACK_CATEGORY_LABELS[cat]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={fbSource}
                onValueChange={(v) => {
                  setFbSource((v as string) ?? "all");
                  setFbPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-36 bg-card text-xs" aria-label="Filter feedback by source">
                  <SelectValue>
                    {(v: string) => (v === "all" ? "All sources" : FEEDBACK_SOURCE_LABELS[v] ?? v)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sources</SelectItem>
                  {(Object.keys(FEEDBACK_SOURCE_LABELS) as FeedbackSource[]).map((src) => (
                    <SelectItem key={src} value={src}>
                      {FEEDBACK_SOURCE_LABELS[src]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <SearchInput
                value={fbSearch}
                onChange={setFbSearch}
                placeholder="Search comments..."
                className="w-48 sm:w-56"
              />
            </div>
          </div>

          {fbError && (
            <div className="p-4">
              <ErrorState message={fbError} onRetry={loadFeedback} />
            </div>
          )}

          {fbLoading && !fbData ? (
            <TableSkeleton rows={5} cols={6} />
          ) : fbRows.length === 0 ? (
            <EmptyState
              icon={<MessageSquareText />}
              title="No feedback matches these filters"
              body="Post-visit ratings, NPS responses, and staff bug reports will show up here for triage."
              className="py-12"
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table className="min-w-[880px]">
                  <TableHeader className="bg-muted/40 [&_tr]:border-border/70">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="h-10 pl-5 text-xs font-medium text-muted-foreground">Received</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">Source &amp; Category</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">Score</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">Comment &amp; Notes</TableHead>
                      <TableHead className="text-xs font-medium text-muted-foreground">Status</TableHead>
                      <TableHead className="pr-5 text-right text-xs font-medium text-muted-foreground">Triage</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fbRows.map((sub) => {
                      const low = isLowScore(sub);
                      const stMeta = FEEDBACK_STATUS_META[sub.status] ?? FEEDBACK_STATUS_META.new;
                      const isQuickBusy = quickBusyId === sub.id;
                      return (
                        <TableRow
                          key={sub.id}
                          className={cn("border-border/70", low && sub.status === "new" && "bg-danger-bg/35")}
                        >
                          <TableCell className="py-3 pl-5 align-top text-xs whitespace-nowrap">
                            <div className="font-medium text-foreground">{relative(sub.createdAt)}</div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                              {formatDateTime(sub.createdAt)}
                            </div>
                            {sub.bookingId && (
                              <Link
                                href={`/admin/bookings/${sub.bookingId}`}
                                className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                              >
                                View booking
                                <ExternalLink className="size-2.5" aria-hidden />
                              </Link>
                            )}
                          </TableCell>

                          <TableCell className="py-3 align-top text-xs">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="rounded-md bg-muted px-1.5 py-0.5 font-medium text-foreground">
                                {FEEDBACK_SOURCE_LABELS[sub.source] ?? sub.source}
                              </span>
                              <span className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[11px] capitalize text-muted-foreground">
                                {sub.role}
                              </span>
                            </div>
                            <div className="mt-1 font-medium text-muted-foreground">
                              {FEEDBACK_CATEGORY_LABELS[sub.category] ?? sub.category}
                            </div>
                          </TableCell>

                          <TableCell className="py-3 align-top text-xs whitespace-nowrap">
                            <div className="flex flex-col gap-1">
                              {typeof sub.rating === "number" ? (
                                <span
                                  className={cn(
                                    "inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 font-semibold tabular-nums",
                                    sub.rating <= 3
                                      ? "border-danger/45 bg-danger-bg text-danger"
                                      : "border-success/40 bg-success-bg text-success",
                                  )}
                                >
                                  <Star className="size-3 fill-current" aria-hidden />
                                  {sub.rating}/5
                                </span>
                              ) : (
                                <span className="text-muted-foreground">No star</span>
                              )}
                              {typeof sub.npsScore === "number" && (
                                <span
                                  className={cn(
                                    "inline-flex w-fit rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                                    sub.npsScore <= 6
                                      ? "border-danger/40 bg-danger-bg text-danger"
                                      : sub.npsScore >= 9
                                        ? "border-success/40 bg-success-bg text-success"
                                        : "border-border bg-muted text-foreground",
                                  )}
                                >
                                  NPS {sub.npsScore}/10
                                </span>
                              )}
                            </div>
                          </TableCell>

                          <TableCell className="max-w-md py-3 align-top text-xs whitespace-normal">
                            <p className="leading-relaxed text-foreground">
                              {sub.comment || <span className="italic text-muted-foreground">No written comment</span>}
                            </p>
                            {sub.tags && sub.tags.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {sub.tags.map((t) => (
                                  <span
                                    key={t}
                                    className="rounded-full bg-muted px-2 py-px text-[10.5px] font-medium text-muted-foreground"
                                  >
                                    {t}
                                  </span>
                                ))}
                              </div>
                            )}
                            {sub.allowFollowup && (sub.contactName || sub.contactPhone) && (
                              <div className="mt-1.5 text-[11px] font-medium text-primary">
                                Follow-up requested: {[sub.contactName, sub.contactPhone].filter(Boolean).join(" · ")}
                              </div>
                            )}
                            {sub.adminNotes && (
                              <div className="mt-1.5 rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11px] text-foreground-2">
                                <span className="font-semibold text-foreground">Ops note:</span> {sub.adminNotes}
                              </div>
                            )}
                          </TableCell>

                          <TableCell className="py-3 align-top">
                            <span
                              className={cn(
                                "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                                stMeta.cls,
                              )}
                            >
                              {stMeta.label}
                            </span>
                          </TableCell>

                          <TableCell className="py-3 pr-5 text-right align-top">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {sub.status === "new" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={isQuickBusy}
                                  className="h-7 px-2 text-xs"
                                  onClick={() => void quickUpdateFeedbackStatus(sub, "reviewed")}
                                >
                                  Reviewed
                                </Button>
                              )}
                              {sub.status !== "resolved" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={isQuickBusy}
                                  className="h-7 border-success/40 px-2 text-xs text-success hover:bg-success-bg"
                                  onClick={() => void quickUpdateFeedbackStatus(sub, "resolved")}
                                >
                                  Resolve
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => openTriageDialog(sub)}
                              >
                                Notes
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {fbPages > 1 && (
                <div className="flex items-center justify-between border-t border-border/70 px-5 py-3 text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    Page {fbPage} of {fbPages} · {fbTotal} matching submissions
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={fbPage <= 1}
                      onClick={() => setFbPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={fbPage >= fbPages}
                      onClick={() => setFbPage((p) => Math.min(fbPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </Panel>
      </section>

      {/* Triage & Admin Notes Dialog */}
      <Dialog open={Boolean(triageTarget)} onOpenChange={(o) => !o && !triageSaving && setTriageTarget(null)}>
        <DialogContent className="gap-4 p-5 sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>Triage feedback submission</DialogTitle>
            <DialogDescription>
              Update triage status and record internal ops resolution notes (audit-logged under{" "}
              <code className="rounded bg-muted px-1 py-px text-[11px]">FEEDBACK_TRIAGED</code>).
            </DialogDescription>
          </DialogHeader>

          {triageTarget && (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  <span>{FEEDBACK_SOURCE_LABELS[triageTarget.source] ?? triageTarget.source}</span>
                  <span>·</span>
                  <span>{FEEDBACK_CATEGORY_LABELS[triageTarget.category] ?? triageTarget.category}</span>
                  {typeof triageTarget.rating === "number" && <span>· {triageTarget.rating}/5★</span>}
                  {typeof triageTarget.npsScore === "number" && <span>· NPS {triageTarget.npsScore}/10</span>}
                </div>
                {triageTarget.comment && (
                  <p className="mt-1.5 leading-relaxed text-foreground-2">&ldquo;{triageTarget.comment}&rdquo;</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Status</label>
                <Select value={triageStatus} onValueChange={(v) => v && setTriageStatus(v as FeedbackStatus)}>
                  <SelectTrigger className="h-9 bg-card text-xs">
                    <SelectValue>{(v: FeedbackStatus) => FEEDBACK_STATUS_META[v]?.label ?? v}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new">New</SelectItem>
                    <SelectItem value="reviewed">Reviewed</SelectItem>
                    <SelectItem value="resolved">Resolved</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="feedback-admin-notes" className="text-xs font-semibold text-foreground">
                  Admin resolution notes
                </label>
                <Textarea
                  id="feedback-admin-notes"
                  rows={3}
                  maxLength={1500}
                  value={triageNotes}
                  onChange={(e) => setTriageNotes(e.target.value)}
                  placeholder="e.g. Called patient, coached nurse on punctuality, refunded ₹199..."
                  className="bg-card text-sm"
                />
              </div>
            </div>
          )}

          <DialogFooter className="-mx-5 -mb-5 px-5">
            <Button type="button" variant="outline" disabled={triageSaving} onClick={() => setTriageTarget(null)}>
              Cancel
            </Button>
            <Button type="button" disabled={triageSaving} onClick={() => void submitTriage()}>
              {triageSaving && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              Save triage
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
