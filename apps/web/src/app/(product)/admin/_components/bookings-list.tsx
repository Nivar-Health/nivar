"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Plus,
  ShieldAlert,
  UserPlus,
  X,
  Zap,
} from "lucide-react";
import { addDays, calendarDateToISO, isoToCalendarDate, todayIST } from "@/components/ops/ist-utils";
import {
  FollowUpBadge,
  PaymentBadge,
  RedFlagBadge,
  ReportStatusBadge,
} from "@/components/ops/ops-badges";
import { ElapsedSlaTimer, SlaCountdown, useTicker } from "@/components/ops/sla-timer";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { qs } from "@/lib/api";
import { EXPRESS_SLOT, STATUS_META, dayLabel, formatINR, formatPhone, slotLabel } from "@/lib/format";
import {
  BOOKING_STATUSES,
  populated,
  type Booking,
  type BookingStatus,
  type ServiceZone,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  BookingCode,
  EmptyState,
  ErrorState,
  PageHeader,
  SearchInput,
  ServiceChips,
  TableSkeleton,
  bookedByLabel,
  customerOf,
} from "./admin-ui";
import { AssignDialog } from "./assign-dialog";
import { NewBookingDialog } from "./new-booking-dialog";
import { LIVE_STATUSES } from "./ops-panels";
import { useAdminBookingsPage, useAdminResource, useStaff } from "./use-admin-data";

const PAGE_SIZE = 25;

type StatusFilter = "all" | "live" | "open" | BookingStatus;
type SeverityFilter = "all" | "critical" | "warning";

const VIEWS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All bookings" },
  { value: "open", label: "Open bookings" },
  { value: "live", label: "Live now" },
];

const OPEN_STATUS_PARAM = "pending_payment,confirmed,assigned,en_route,arrived,testing,consult,reporting";
const LIVE_STATUS_PARAM = LIVE_STATUSES.join(",");

function parseStatus(v: string | null): StatusFilter {
  if (!v) return "all";
  if (v === "live" || v === "open" || v === "all") return v;
  return (BOOKING_STATUSES as readonly string[]).includes(v) ? (v as BookingStatus) : "all";
}

function parseSeverity(v: string | null): SeverityFilter {
  if (v === "critical" || v === "warning") return v;
  return "all";
}

function statusFilterLabel(f: StatusFilter) {
  return VIEWS.find((v) => v.value === f)?.label ?? STATUS_META[f as BookingStatus]?.staffLabel ?? "All bookings";
}

function sinceStatus(b: Booking): string | undefined {
  for (let i = (b.timeline?.length ?? 0) - 1; i >= 0; i--) {
    if (b.timeline[i].status === b.status) return b.timeline[i].at;
  }
  return b.updatedAt;
}

function canQuickAssign(status: BookingStatus): boolean {
  return status === "confirmed" || status === "assigned" || status === "en_route";
}

function StaffMini({ name, role }: { name?: string; role: "N" | "D" }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-5">
      <span
        className={cn(
          "grid size-4 shrink-0 place-items-center rounded text-[9px] font-semibold",
          role === "N" ? "bg-foreground text-background" : "border border-border bg-card text-foreground",
        )}
        title={role === "N" ? "Nurse" : "Doctor"}
      >
        {role}
      </span>
      {name ? <span className="truncate">{name}</span> : <span className="text-muted-foreground/80">Unassigned</span>}
    </span>
  );
}

function RowSla({ booking, nowMs }: { booking: Booking; nowMs: number }) {
  const since = sinceStatus(booking);
  if (booking.status === "confirmed") {
    return booking.slaAssignDueAt ? (
      <SlaCountdown dueAt={booking.slaAssignDueAt} warnRemainingMin={5} label="Assign" nowMs={nowMs} compact />
    ) : (
      <ElapsedSlaTimer since={since ?? booking.createdAt} warnMin={7} breachMin={10} prefix="Wait" nowMs={nowMs} compact />
    );
  }
  if (booking.status === "consult") {
    return <ElapsedSlaTimer since={since} warnMin={3} breachMin={5} prefix="Dr" nowMs={nowMs} compact />;
  }
  if (booking.status === "en_route" && booking.slaArrivalDueAt) {
    return <SlaCountdown dueAt={booking.slaArrivalDueAt} warnRemainingMin={10} label="ETA" nowMs={nowMs} compact />;
  }
  if (booking.status === "reporting" && booking.slaReportDueAt) {
    return <SlaCountdown dueAt={booking.slaReportDueAt} warnRemainingMin={15} label="Rpt" nowMs={nowMs} compact />;
  }
  return null;
}

function BookingCard({
  booking: b,
  zoneName,
  flashing,
  nowMs,
  onAssign,
}: {
  booking: Booking;
  zoneName?: string;
  flashing: boolean;
  nowMs: number;
  onAssign: (b: Booking) => void;
}) {
  const nurse = populated(b.nurse);
  const doctor = populated(b.doctor);
  const team = [nurse?.name, doctor?.name].filter(Boolean).join(" · ");
  const isCritical = b.highestAlertSeverity === "critical";

  return (
    <li
      className={cn(
        "p-4 transition-colors duration-700",
        flashing && "bg-muted duration-150",
        isCritical && "border-l-4 border-l-danger bg-danger-bg/45",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link href={`/admin/bookings/${b.id}`} className="min-w-0 flex-1 outline-none focus-visible:underline">
          <div className="flex flex-wrap items-center gap-1.5">
            <BookingCode code={b.code} />
            <StatusBadge status={b.status} size="sm" />
            <RowSla booking={b} nowMs={nowMs} />
          </div>
          <div className="mt-1 text-[15px] font-semibold">
            {b.patient.name}
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              {b.patient.age}
              {b.patient.gender?.[0]?.toUpperCase()}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground tabular-nums">
            {b.slot === EXPRESS_SLOT && <Zap className="size-3 fill-current text-foreground" aria-hidden />}
            <span>
              {dayLabel(b.scheduledDate)}, {b.slot === EXPRESS_SLOT ? "Express" : slotLabel(b.slot)}
            </span>
            <span aria-hidden>·</span>
            <span>{b.address.area}</span>
            {zoneName && (
              <>
                <span aria-hidden>·</span>
                <span className="font-medium text-foreground/80">{zoneName}</span>
              </>
            )}
          </div>
        </Link>
        {canQuickAssign(b.status) && (
          <Button size="sm" variant={b.nurse ? "outline" : "default"} className="h-8 shrink-0 px-2.5 text-xs" onClick={() => onAssign(b)}>
            {b.nurse ? "Reassign" : "Assign"}
          </Button>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <RedFlagBadge severity={b.highestAlertSeverity} news2Score={b.news2Score} activeAlertsCount={b.activeAlertsCount} compact />
        <ReportStatusBadge status={b.reportStatus} />
        <FollowUpBadge needed={b.followUpNeeded} />
        <PaymentBadge booking={b} compact />
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
        <span className={cn("min-w-0 truncate", team ? "text-foreground" : "font-medium text-warning")}>
          {team || "Needs care team"}
        </span>
        <span className="shrink-0 font-semibold tabular-nums">{formatINR(b.amount)}</span>
      </div>
    </li>
  );
}

export function BookingsList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const nowMs = useTicker(1_000);

  const status = parseStatus(params.get("status") ?? params.get("view"));
  const dateFrom = params.get("dateFrom") ?? params.get("date") ?? "";
  const dateTo = params.get("dateTo") ?? params.get("date") ?? "";
  const zoneId = params.get("zoneId") ?? "";
  const nurseId = params.get("nurseId") ?? "";
  const doctorId = params.get("doctorId") ?? "";
  const severity = parseSeverity(params.get("severity"));
  const page = Math.max(1, Number(params.get("page")) || 1);

  const [queryInput, setQueryInput] = useState(params.get("q") ?? "");
  const [debouncedQuery, setDebouncedQuery] = useState(params.get("q") ?? "");
  const [fromOpen, setFromOpen] = useState(false);
  const [toOpen, setToOpen] = useState(false);
  const [assignBooking, setAssignBooking] = useState<Booking | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(queryInput.trim()), 280);
    return () => clearTimeout(t);
  }, [queryInput]);

  const zonesRes = useAdminResource<{ zones: ServiceZone[] }>("/admin/zones");
  const staffRes = useStaff(null, false);
  const zones = useMemo(() => zonesRes.data?.zones ?? [], [zonesRes.data]);
  const zoneById = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);
  const nurses = useMemo(() => (staffRes.staff ?? []).filter((s) => s.role === "nurse"), [staffRes.staff]);
  const doctors = useMemo(() => (staffRes.staff ?? []).filter((s) => s.role === "doctor"), [staffRes.staff]);

  const apiStatusParam =
    status === "all"
      ? undefined
      : status === "open"
        ? OPEN_STATUS_PARAM
        : status === "live"
          ? LIVE_STATUS_PARAM
          : status;

  const queryString = qs({
    status: apiStatusParam,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    zoneId: zoneId || undefined,
    nurseId: nurseId || undefined,
    doctorId: doctorId || undefined,
    severity: severity === "all" ? undefined : severity,
    search: debouncedQuery || undefined,
    page,
    limit: PAGE_SIZE,
  });

  const { data, error, loading, reload, flashing } = useAdminBookingsPage(queryString);
  const rows = data?.bookings ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const setParams = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    sp.delete("view");
    const legacyDate = sp.get("date");
    if (legacyDate) {
      if (!sp.has("dateFrom") && !("dateFrom" in patch)) sp.set("dateFrom", legacyDate);
      if (!sp.has("dateTo") && !("dateTo" in patch)) sp.set("dateTo", legacyDate);
      sp.delete("date");
    }
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "all") sp.delete(k);
      else sp.set(k, v);
    }
    if (!("page" in patch)) sp.delete("page");
    const s = sp.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const today = todayIST();
  const hasFilters =
    status !== "all" ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    Boolean(zoneId) ||
    Boolean(nurseId) ||
    Boolean(doctorId) ||
    severity !== "all" ||
    Boolean(debouncedQuery);

  const quickPills: Array<{
    key: string;
    label: string;
    active: boolean;
    live?: boolean;
    danger?: boolean;
    onClick: () => void;
  }> = [
    {
      key: "all",
      label: "All",
      active: status === "all" && severity === "all",
      onClick: () => setParams({ status: null, severity: null }),
    },
    {
      key: "live",
      label: "Live now",
      active: status === "live" && severity === "all",
      live: true,
      onClick: () => setParams({ status: "live", severity: null }),
    },
    {
      key: "confirmed",
      label: "Needs Assignment",
      active: status === "confirmed" && severity === "all",
      onClick: () => setParams({ status: "confirmed", severity: null }),
    },
    {
      key: "red_flags",
      label: "Red Flags",
      active: severity === "critical",
      danger: true,
      onClick: () => setParams({ severity: severity === "critical" ? null : "critical" }),
    },
    {
      key: "completed",
      label: "Completed",
      active: status === "completed" && severity === "all",
      onClick: () => setParams({ status: "completed", severity: null }),
    },
    {
      key: "cancelled",
      label: "Cancelled",
      active: status === "cancelled" && severity === "all",
      onClick: () => setParams({ status: "cancelled", severity: null }),
    },
  ];

  return (
    <>
      <PageHeader
        title="Bookings Dispatch"
        description={
          data
            ? `${total} matching booking${total === 1 ? "" : "s"} · Tier-1 safety & SLA view · server-paginated`
            : "Server-paginated dispatch ledger, updated live"
        }
        actions={
          <Button className="h-9 px-3.5" onClick={() => setNewOpen(true)}>
            <Plus />
            New booking
          </Button>
        }
      />

      {/* 1-click quick-filter pills (preserves dateFrom/dateTo cleanly) */}
      <div
        role="toolbar"
        aria-label="Quick booking filters"
        className="mb-3 flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {quickPills.map((pill) => (
          <button
            key={pill.key}
            type="button"
            aria-pressed={pill.active}
            onClick={pill.onClick}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors outline-none focus-ring",
              pill.active
                ? pill.danger
                  ? "border-danger bg-danger text-white"
                  : pill.live
                    ? "border-success bg-success text-white"
                    : "border-primary bg-primary text-primary-foreground"
                : pill.danger
                  ? "border-danger/35 bg-danger-bg/60 text-danger hover:bg-danger-bg"
                  : pill.live
                    ? "border-success/40 bg-success-bg/65 text-success hover:bg-success-bg"
                    : "border-border bg-card text-foreground-2 hover:bg-muted hover:text-foreground",
            )}
          >
            {pill.live && (
              <span
                className={cn("live-dot size-1.5", pill.active ? "text-white" : "text-signal")}
                aria-hidden
              />
            )}
            {pill.danger && <ShieldAlert className="size-3.5 shrink-0" aria-hidden />}
            <span>{pill.label}</span>
          </button>
        ))}
      </div>

      {/* Primary filter row */}
      <div className="mb-3 flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <SearchInput
          value={queryInput}
          onChange={(v) => {
            setQueryInput(v);
            if (page !== 1) setParams({ page: null });
          }}
          placeholder="Search code, patient, area, or phone"
          className="lg:w-72"
        />

        <div className="flex flex-wrap items-center gap-2">
          {/* Status filter */}
          <Select value={status} onValueChange={(v) => setParams({ status: (v as string) ?? "all" })}>
            <SelectTrigger className="h-9 min-w-44 bg-card" aria-label="Filter by status">
              <SelectValue>
                {(v: StatusFilter) => (
                  <span className="flex items-center gap-2">
                    {v in STATUS_META && (
                      <span className={cn("size-2 rounded-full bg-current", STATUS_META[v as BookingStatus].dotClass)} />
                    )}
                    {statusFilterLabel(v)}
                  </span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className="min-w-52">
              <SelectGroup>
                {VIEWS.map((v) => (
                  <SelectItem key={v.value} value={v.value}>
                    {v.label}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel className="pl-1.5">By status</SelectLabel>
                {BOOKING_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    <span className="flex items-center gap-2">
                      <span className={cn("size-2 shrink-0 rounded-full bg-current", STATUS_META[s].dotClass)} />
                      <span>{STATUS_META[s].staffLabel}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          {/* Red-Flag Severity filter */}
          <Select value={severity} onValueChange={(v) => setParams({ severity: (v as string) ?? "all" })}>
            <SelectTrigger
              className={cn(
                "h-9 min-w-36 bg-card",
                severity === "critical" && "border-danger text-danger",
                severity === "warning" && "border-warning text-warning",
              )}
              aria-label="Filter by safety alert severity"
            >
              <SelectValue>
                {(v: SeverityFilter) =>
                  v === "critical" ? "STAT · Red Flags" : v === "warning" ? "Warnings" : "Any alert level"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any alert level</SelectItem>
              <SelectItem value="critical">
                <span className="flex items-center gap-1.5 font-medium text-danger">
                  <ShieldAlert className="size-3.5" /> STAT · Critical Red Flags
                </span>
              </SelectItem>
              <SelectItem value="warning">Warning alerts</SelectItem>
            </SelectContent>
          </Select>

          {/* Date From */}
          <Popover open={fromOpen} onOpenChange={setFromOpen}>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  className={cn("h-9 min-w-32 justify-start bg-card text-xs font-normal", !dateFrom && "text-muted-foreground")}
                />
              }
            >
              <CalendarDays className="size-3.5 text-muted-foreground" />
              {dateFrom ? `From ${dayLabel(dateFrom)}` : "From date"}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto p-0">
              <Calendar
                mode="single"
                selected={dateFrom ? isoToCalendarDate(dateFrom) : undefined}
                onSelect={(d) => {
                  setParams({ dateFrom: d ? calendarDateToISO(d) : null });
                  setFromOpen(false);
                }}
              />
              <div className="flex gap-1.5 border-t border-border p-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1 text-xs"
                  onClick={() => {
                    setParams({ dateFrom: today, dateTo: today });
                    setFromOpen(false);
                  }}
                >
                  Today only
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1 text-xs"
                  onClick={() => {
                    setParams({ dateFrom: addDays(today, -6), dateTo: today });
                    setFromOpen(false);
                  }}
                >
                  Last 7d
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          {/* Date To */}
          <Popover open={toOpen} onOpenChange={setToOpen}>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  className={cn("h-9 min-w-32 justify-start bg-card text-xs font-normal", !dateTo && "text-muted-foreground")}
                />
              }
            >
              <CalendarDays className="size-3.5 text-muted-foreground" />
              {dateTo ? `To ${dayLabel(dateTo)}` : "To date"}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto p-0">
              <Calendar
                mode="single"
                selected={dateTo ? isoToCalendarDate(dateTo) : undefined}
                onSelect={(d) => {
                  setParams({ dateTo: d ? calendarDateToISO(d) : null });
                  setToOpen(false);
                }}
              />
              <div className="flex gap-1.5 border-t border-border p-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1 text-xs"
                  onClick={() => {
                    setParams({ dateTo: null });
                    setToOpen(false);
                  }}
                >
                  Clear end date
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Secondary facet filters: Zone, Nurse, Doctor */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={zoneId || "all"} onValueChange={(v) => setParams({ zoneId: v === "all" ? null : (v as string) })}>
          <SelectTrigger className="h-8 min-w-40 bg-card text-xs" aria-label="Filter by service zone">
            <SelectValue>
              {(v: string) => (v === "all" ? "All zones" : zoneById.get(v)?.name ?? "Zone")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All zones</SelectItem>
            {zones.map((z) => (
              <SelectItem key={z.id} value={z.id}>
                {z.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={nurseId || "all"} onValueChange={(v) => setParams({ nurseId: v === "all" ? null : (v as string) })}>
          <SelectTrigger className="h-8 min-w-40 bg-card text-xs" aria-label="Filter by nurse">
            <SelectValue>
              {(v: string) => (v === "all" ? "All nurses" : nurses.find((n) => n.id === v)?.name ?? "Nurse")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All nurses</SelectItem>
            {nurses.map((n) => (
              <SelectItem key={n.id} value={n.id}>
                {n.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={doctorId || "all"} onValueChange={(v) => setParams({ doctorId: v === "all" ? null : (v as string) })}>
          <SelectTrigger className="h-8 min-w-40 bg-card text-xs" aria-label="Filter by doctor">
            <SelectValue>
              {(v: string) => (v === "all" ? "All doctors" : doctors.find((d) => d.id === v)?.name ?? "Doctor")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All doctors</SelectItem>
            {doctors.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-muted-foreground"
            onClick={() => {
              setQueryInput("");
              setDebouncedQuery("");
              router.replace(pathname, { scroll: false });
            }}
          >
            <X /> Clear all
          </Button>
        )}
      </div>

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={reload} />
        </div>
      )}

      <div className="overflow-hidden rounded-[14px] border border-border bg-card shadow-soft">
        {loading && !data ? (
          <TableSkeleton rows={10} cols={7} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<ClipboardList />}
            title={hasFilters ? "No bookings match these filters" : "No bookings yet"}
            body={hasFilters ? "Try clearing one of the filters or date bounds." : "New bookings appear here instantly."}
            className="py-16"
          />
        ) : (
          <>
            {/* Mobile / tablet list */}
            <ul className="divide-y divide-border/70 lg:hidden">
              {rows.map((b) => (
                <BookingCard
                  key={b.id}
                  booking={b}
                  zoneName={b.zoneId ? zoneById.get(b.zoneId)?.name : undefined}
                  flashing={flashing.has(b.id)}
                  nowMs={nowMs}
                  onAssign={(bk) => setAssignBooking(bk)}
                />
              ))}
            </ul>

            {/* Desktop high-density table */}
            <Table className="hidden min-w-[1040px] lg:table">
              <TableHeader className="bg-muted/40 [&_tr]:border-border/70">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-10 pl-5 text-xs font-medium text-muted-foreground">Booking & Zone</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Patient</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Status & SLA</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Safety & Report (Tier-1)</TableHead>
                  <TableHead className="text-right text-xs font-medium text-muted-foreground">Payment</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Care Team</TableHead>
                  <TableHead className="pr-5 text-right text-xs font-medium text-muted-foreground">Dispatch</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((b) => {
                  const by = bookedByLabel(b);
                  const nurse = populated(b.nurse);
                  const doctor = populated(b.doctor);
                  const zone = b.zoneId ? zoneById.get(b.zoneId) : undefined;
                  const href = `/admin/bookings/${b.id}`;
                  const isCritical = b.highestAlertSeverity === "critical";

                  return (
                    <TableRow
                      key={b.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("a,button")) return;
                        if (e.metaKey || e.ctrlKey) window.open(href, "_blank");
                        else router.push(href);
                      }}
                      className={cn(
                        "cursor-pointer border-border/70 transition-colors duration-700",
                        flashing.has(b.id) && "bg-muted duration-150",
                        isCritical && "bg-danger-bg/40 hover:bg-danger-bg/65",
                      )}
                    >
                      <TableCell className="py-3 pl-5">
                        <Link href={href} className="rounded-sm outline-none hover:underline focus-visible:underline focus-ring">
                          <BookingCode code={b.code} />
                        </Link>
                        <div className="mt-0.5 max-w-44 truncate text-xs text-muted-foreground">
                          {b.address.area}
                          {zone ? ` · ${zone.name.split(" (")[0]}` : ""}
                        </div>
                        <div className="mt-1">
                          <ServiceChips codes={b.serviceCodes} max={2} className="flex-nowrap" />
                        </div>
                      </TableCell>

                      <TableCell className="max-w-48 py-3">
                        <div className="truncate text-[13px] font-medium">
                          {b.patient.name}
                          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                            {b.patient.age}
                            {b.patient.gender?.[0]?.toUpperCase()}
                          </span>
                        </div>
                        <div className="truncate text-xs text-muted-foreground tabular-nums">
                          {by ?? formatPhone(customerOf(b)?.phone)}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1 text-[11.5px] text-muted-foreground tabular-nums">
                          {b.slot === EXPRESS_SLOT && <Zap className="size-3 fill-current text-foreground" />}
                          <span>
                            {dayLabel(b.scheduledDate)}, {b.slot === EXPRESS_SLOT ? "Express" : slotLabel(b.slot)}
                          </span>
                        </div>
                      </TableCell>

                      <TableCell className="py-3">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={b.status} size="sm" />
                          <RowSla booking={b} nowMs={nowMs} />
                        </div>
                      </TableCell>

                      <TableCell className="py-3 whitespace-normal">
                        <div className="flex max-w-56 flex-wrap items-center gap-1">
                          <RedFlagBadge
                            severity={b.highestAlertSeverity}
                            news2Score={b.news2Score}
                            activeAlertsCount={b.activeAlertsCount}
                            compact
                          />
                          <ReportStatusBadge status={b.reportStatus} />
                          <FollowUpBadge needed={b.followUpNeeded} />
                        </div>
                      </TableCell>

                      <TableCell className="py-3 text-right">
                        <div className="text-[13px] font-semibold tabular-nums">{formatINR(b.amount)}</div>
                        <div className="mt-1 flex justify-end">
                          <PaymentBadge booking={b} compact />
                        </div>
                      </TableCell>

                      <TableCell className="max-w-48 py-3">
                        <StaffMini name={nurse?.name} role="N" />
                        <StaffMini name={doctor?.name} role="D" />
                      </TableCell>

                      <TableCell className="py-3 pr-5 text-right">
                        {canQuickAssign(b.status) ? (
                          <Button
                            type="button"
                            size="sm"
                            variant={b.nurse ? "outline" : "default"}
                            className="h-7 px-2.5 text-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAssignBooking(b);
                            }}
                          >
                            <UserPlus className="size-3" />
                            {b.nurse ? "Reassign" : "Assign"}
                          </Button>
                        ) : (
                          <Link
                            href={href}
                            className="text-xs font-medium text-primary hover:underline"
                          >
                            Inspect
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {/* Pagination Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-border/70 px-5 py-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} bookings
              </span>
              {pages > 1 && (
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Previous page"
                    disabled={page <= 1}
                    onClick={() => setParams({ page: String(page - 1) })}
                  >
                    <ChevronLeft />
                  </Button>
                  <span className="px-1.5 font-medium text-foreground tabular-nums">
                    {page} / {pages}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Next page"
                    disabled={page >= pages}
                    onClick={() => setParams({ page: String(page + 1) })}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <AssignDialog
        booking={assignBooking}
        open={Boolean(assignBooking)}
        onOpenChange={(o) => {
          if (!o) setAssignBooking(null);
        }}
        onAssigned={() => reload()}
      />

      <NewBookingDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={() => reload()}
      />
    </>
  );
}
