"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { MapPinned, Radar, ShieldAlert, UserPlus, UsersRound } from "lucide-react";
import { FleetMap } from "@/components/ops/fleet-map";
import { DutyStatusBadge, RedFlagBadge } from "@/components/ops/ops-badges";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FALLBACK_SERVICE_ZONES } from "@/lib/zones";
import { populated, type Booking, type ServiceZone } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BookingCode, EmptyState, ErrorState, PageHeader, Panel } from "./admin-ui";
import { AssignDialog } from "./assign-dialog";
import { LIVE_STATUSES } from "./ops-panels";
import { useAdminBookings, useAdminResource, useStaff } from "./use-admin-data";

type FilterMode = "all_active" | "live" | "unassigned" | "red_flags";

export function FleetMapPage() {
  const zonesRes = useAdminResource<{ zones: ServiceZone[] }>("/admin/zones");
  const { bookings, error, reload } = useAdminBookings(undefined, "?scope=active&limit=100");
  const { staff: nurses } = useStaff("nurse");

  const [filter, setFilter] = useState<FilterMode>("all_active");
  const [showWaitlist, setShowWaitlist] = useState(false);
  const [showNurses, setShowNurses] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [assignBooking, setAssignBooking] = useState<Booking | null>(null);

  const zones = zonesRes.data?.zones?.length ? zonesRes.data.zones : FALLBACK_SERVICE_ZONES;
  const activeBookings = useMemo(
    () => (bookings ?? []).filter((b) => b.status !== "completed" && b.status !== "cancelled"),
    [bookings],
  );

  const filtered = useMemo(() => {
    return activeBookings
      .filter((b) => {
        if (filter === "live") return LIVE_STATUSES.includes(b.status);
        if (filter === "unassigned") return b.status === "confirmed";
        if (filter === "red_flags") return b.highestAlertSeverity === "critical" || b.highestAlertSeverity === "warning";
        return true;
      })
      .sort((a, b) => {
        const ra = a.highestAlertSeverity === "critical" ? 0 : a.highestAlertSeverity === "warning" ? 1 : 2;
        const rb = b.highestAlertSeverity === "critical" ? 0 : b.highestAlertSeverity === "warning" ? 1 : 2;
        return ra - rb || a.scheduledDate.localeCompare(b.scheduledDate);
      });
  }, [activeBookings, filter]);

  const activeZonesCount = zones.filter((z) => z.isActive).length;
  const onDutyNurses = (nurses ?? []).filter((n) => n.isActive !== false && n.dutyStatus !== "off_duty");

  return (
    <>
      <PageHeader
        title="Bengaluru Fleet Map"
        description={`${activeZonesCount} active service zones · ${filtered.length} visits on map · ${onDutyNurses.length} RNs on duty`}
        actions={
          <Link
            href="/admin/zones"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
          >
            <MapPinned className="size-3.5 text-primary" />
            Manage Zones
          </Link>
        }
      />

      {/* Map controls bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-card px-3.5 py-2.5 shadow-soft">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all_active", label: `All Active (${activeBookings.length})` },
              { id: "live", label: `Live Visits (${activeBookings.filter((b) => LIVE_STATUSES.includes(b.status)).length})` },
              { id: "unassigned", label: `Unassigned (${activeBookings.filter((b) => b.status === "confirmed").length})` },
              {
                id: "red_flags",
                label: `Red Flags (${activeBookings.filter((b) => b.highestAlertSeverity === "critical" || b.highestAlertSeverity === "warning").length})`,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-ring tabular-nums",
                filter === f.id
                  ? f.id === "red_flags"
                    ? "border-danger bg-danger-bg text-danger"
                    : "border-primary bg-aqua text-primary"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {f.id === "red_flags" && <ShieldAlert className="size-3.5" />}
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
            <Switch checked={showNurses} onCheckedChange={setShowNurses} />
            Show RNs ({(nurses ?? []).length})
          </label>
          <label className="flex cursor-pointer items-center gap-2 font-medium text-muted-foreground">
            <Switch checked={showWaitlist} onCheckedChange={setShowWaitlist} />
            Waitlist zones
          </label>
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={reload} />
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <FleetMap
            zones={zones}
            bookings={filtered}
            nurses={nurses ?? []}
            showWaitlistZones={showWaitlist}
            showNurses={showNurses}
            selectedBookingId={selectedId}
            onSelectBooking={(b) => setSelectedId(b.id)}
            onAssignBooking={(b) => setAssignBooking(b)}
            height={560}
          />
        </div>

        {/* Synchronized Dispatch & Fleet Sidebar */}
        <div className="flex min-w-0 flex-col gap-4">
          <Panel
            title="Visits on map"
            description="Click to center map or dispatch"
            icon={<Radar />}
            className="max-h-[340px]"
            bodyClassName="overflow-y-auto"
          >
            {filtered.length === 0 ? (
              <EmptyState title="No visits match" body="Switch filters to inspect other active visits." />
            ) : (
              <ul className="divide-y divide-border/70">
                {filtered.map((b) => {
                  const nurse = populated(b.nurse);
                  const canAssign = b.status === "confirmed" || b.status === "assigned" || b.status === "en_route";
                  return (
                    <li
                      key={b.id}
                      onClick={() => setSelectedId(b.id)}
                      className={cn(
                        "cursor-pointer px-4 py-3 transition-colors hover:bg-muted/40",
                        selectedId === b.id && "bg-aqua/50",
                        b.highestAlertSeverity === "critical" && "border-l-4 border-l-danger bg-danger-bg/40",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <BookingCode code={b.code} />
                          <RedFlagBadge severity={b.highestAlertSeverity} news2Score={b.news2Score} compact />
                        </div>
                        <StatusBadge status={b.status} size="sm" />
                      </div>
                      <div className="mt-1 text-xs font-medium">{b.patient.name} · {b.address.area}</div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                        <span className="truncate">RN: {nurse?.name ?? "Unassigned"}</span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Link
                            href={`/admin/bookings/${b.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-medium text-primary hover:underline"
                          >
                            Open
                          </Link>
                          {canAssign && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAssignBooking(b);
                              }}
                            >
                              <UserPlus className="size-3" />
                              {b.nurse ? "Swap" : "Assign"}
                            </Button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel
            title="RN Field Roster"
            description="Duty status & active visit load"
            icon={<UsersRound />}
            className="max-h-[205px]"
            bodyClassName="overflow-y-auto"
          >
            <ul className="divide-y divide-border/70">
              {(nurses ?? []).map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{n.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {n.baseLocation?.label?.replace(/^Nivar Hub,\s*/i, "") ?? "HSR Hub"} · {n.activeBookings} active
                    </div>
                  </div>
                  <DutyStatusBadge status={n.dutyStatus} compact />
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>

      <AssignDialog
        booking={assignBooking}
        open={Boolean(assignBooking)}
        onOpenChange={(o) => {
          if (!o) setAssignBooking(null);
        }}
        onAssigned={() => reload()}
      />
    </>
  );
}
