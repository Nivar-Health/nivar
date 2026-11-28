"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FileSearch,
  Lock,
  RotateCw,
  ShieldAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { qs } from "@/lib/api";
import { formatDateTimeLong, relative } from "@/lib/format";
import type { AuditLog } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from "./admin-ui";
import { useAdminResource } from "./use-admin-data";

const PAGE_SIZE = 30;

const ACTION_OPTIONS = [
  "BREAK_GLASS_CLINICAL_VIEW",
  "REPORT_SIGNED",
  "REPORT_ADDENDUM_SIGNED",
  "REPORT_SHARED",
  "DOWNLOAD_REPORT",
  "VIEW_PRESCRIPTION",
  "VIEW_PATIENT_HISTORY",
  "BOOKING_ASSIGNED",
  "BOOKING_REASSIGNED",
  "BOOKING_RESCHEDULED",
  "BOOKING_CANCELLED",
  "PAYMENT_COLLECTED",
  "ADMIN_BOOKING_CREATED",
  "LEAD_CONVERTED_TO_BOOKING",
  "LEAD_UPDATED",
  "ADMIN_STATUS_OVERRIDE",
  "ZONE_CREATED",
  "ZONE_UPDATED",
  "SERVICE_CREATED",
  "SERVICE_UPDATED",
  "STAFF_UPDATED",
] as const;

const RESOURCE_OPTIONS = [
  "booking",
  "clinical_report",
  "file_object",
  "lead",
  "patient",
  "profile",
  "service",
  "service_zone",
] as const;

const QUICK_FILTERS = [
  { action: "BREAK_GLASS_CLINICAL_VIEW", label: "Break-Glass PHI" },
  { action: "REPORT_SIGNED", label: "Reports Signed" },
  { action: "VIEW_PRESCRIPTION", label: "Rx Views" },
  { action: "PAYMENT_COLLECTED", label: "Payments Collected" },
  { action: "BOOKING_ASSIGNED", label: "Assignments" },
] as const;

interface AuditLogsResponse {
  logs: AuditLog[];
  total: number;
  page: number;
  limit: number;
}

function ActionBadge({ action }: { action: string }) {
  const isBreakGlass = action === "BREAK_GLASS_CLINICAL_VIEW";
  const isClinical =
    action.includes("REPORT") || action.includes("PRESCRIPTION") || action.includes("PATIENT_HISTORY");
  const isMoney = action.includes("PAYMENT");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold",
        isBreakGlass
          ? "border-danger bg-danger-bg text-danger"
          : isClinical
            ? "border-primary/40 bg-aqua text-primary"
            : isMoney
              ? "border-success/40 bg-success-bg text-success"
              : "border-border bg-muted/60 text-foreground",
      )}
    >
      {isBreakGlass && <ShieldAlert className="size-3 shrink-0" />}
      {action}
    </span>
  );
}

export function AuditLogsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const action = params.get("action") ?? "all";
  const resourceType = params.get("resourceType") ?? "all";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [resourceIdInput, setResourceIdInput] = useState(params.get("resourceId") ?? "");
  const [debouncedResourceId, setDebouncedResourceId] = useState(params.get("resourceId") ?? "");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedResourceId(resourceIdInput.trim()), 300);
    return () => clearTimeout(t);
  }, [resourceIdInput]);

  const queryString = qs({
    action: action === "all" ? undefined : action,
    resourceType: resourceType === "all" ? undefined : resourceType,
    resourceId: debouncedResourceId || undefined,
    page,
    limit: PAGE_SIZE,
  });

  const { data, error, loading, reload } = useAdminResource<AuditLogsResponse>(`/admin/audit-logs${queryString}`);
  const logs = data?.logs ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const setParams = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "all") sp.delete(k);
      else sp.set(k, v);
    }
    if (!("page" in patch)) sp.delete("page");
    const s = sp.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const hasFilters = action !== "all" || resourceType !== "all" || Boolean(debouncedResourceId);

  return (
    <>
      <PageHeader
        title="Immutable DPDP & Ops Audit Ledger"
        description={
          data
            ? `${total} append-only audit event${total === 1 ? "" : "s"} · retains PHI Break-Glass, report sign-offs, Rx access & dispatch actions`
            : "Append-only compliance ledger (DPDP Rules 2025 Rule 6)"
        }
        actions={
          <Button variant="outline" size="sm" className="h-9" onClick={reload}>
            <RotateCw /> Refresh
          </Button>
        }
      />

      {/* Quick compliance filter pills */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <Lock className="size-3" /> Quick filters:
        </span>
        {QUICK_FILTERS.map((qf) => {
          const active = action === qf.action;
          return (
            <button
              key={qf.action}
              type="button"
              onClick={() => setParams({ action: active ? null : qf.action })}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-ring",
                active
                  ? qf.action === "BREAK_GLASS_CLINICAL_VIEW"
                    ? "border-danger bg-danger-bg text-danger"
                    : "border-primary bg-aqua text-primary"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {qf.label}
            </button>
          );
        })}
      </div>

      {/* Filter bar */}
      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <Select value={action} onValueChange={(v) => setParams({ action: (v as string) ?? "all" })}>
          <SelectTrigger className="h-9 min-w-56 bg-card text-xs" aria-label="Filter by action">
            <SelectValue>
              {(v: string) => (v === "all" ? "All actions" : v)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All actions</SelectItem>
            {ACTION_OPTIONS.map((a) => (
              <SelectItem key={a} value={a} className="font-mono text-xs">
                {a}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={resourceType} onValueChange={(v) => setParams({ resourceType: (v as string) ?? "all" })}>
          <SelectTrigger className="h-9 min-w-44 bg-card text-xs" aria-label="Filter by resource type">
            <SelectValue>
              {(v: string) => (v === "all" ? "All resource types" : v)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All resource types</SelectItem>
            {RESOURCE_OPTIONS.map((rt) => (
              <SelectItem key={rt} value={rt} className="font-mono text-xs">
                {rt}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          value={resourceIdInput}
          onChange={(e) => {
            setResourceIdInput(e.target.value);
            if (page !== 1) setParams({ page: null });
          }}
          placeholder="Exact resource ID (UUID or service code)"
          className="h-9 w-72 bg-card font-mono text-xs"
        />

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            className="h-9 text-xs text-muted-foreground"
            onClick={() => {
              setResourceIdInput("");
              setDebouncedResourceId("");
              router.replace(pathname, { scroll: false });
            }}
          >
            <X /> Clear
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
          <TableSkeleton rows={10} cols={5} />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={<FileSearch />}
            title={hasFilters ? "No audit events match these filters" : "No audit events recorded yet"}
            body="All Break-Glass unlocks, signed reports, prescription reads, payments, and assignments are recorded here."
            className="py-14"
          />
        ) : (
          <>
            <Table className="min-w-[900px]">
              <TableHeader className="bg-muted/40 [&_tr]:border-border/70">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5 text-xs font-medium text-muted-foreground">Timestamp (IST)</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Action</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Actor</TableHead>
                  <TableHead className="text-xs font-medium text-muted-foreground">Resource</TableHead>
                  <TableHead className="pr-5 text-xs font-medium text-muted-foreground">Reason & Metadata</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => {
                  const isBreakGlass = log.action === "BREAK_GLASS_CLINICAL_VIEW";
                  const expanded = expandedId === log.id;
                  const metaKeys = log.metadata ? Object.keys(log.metadata) : [];
                  return (
                    <TableRow
                      key={log.id}
                      className={cn(
                        "border-border/70 align-top",
                        isBreakGlass ? "bg-danger-bg/45 hover:bg-danger-bg/65" : "hover:bg-muted/30",
                      )}
                    >
                      <TableCell className="w-44 py-3 pl-5 text-xs tabular-nums">
                        <div className="font-medium text-foreground">{formatDateTimeLong(log.createdAt)}</div>
                        <div className="text-[11px] text-muted-foreground">{relative(log.createdAt)}</div>
                      </TableCell>
                      <TableCell className="py-3">
                        <ActionBadge action={log.action} />
                      </TableCell>
                      <TableCell className="py-3 text-xs">
                        <span className="rounded bg-muted px-1.5 py-0.5 font-medium capitalize text-foreground">
                          {log.actorRole}
                        </span>
                        {log.actorId && (
                          <div className="mt-1 font-mono text-[10.5px] text-muted-foreground">
                            {log.actorId.slice(0, 8)}…
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="py-3 text-xs">
                        <div className="font-mono text-[11px] text-muted-foreground">{log.resourceType}</div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <span className="font-mono text-[11.5px] font-medium text-foreground">
                            {log.resourceId.length > 16 ? `${log.resourceId.slice(0, 12)}…` : log.resourceId}
                          </span>
                          {log.resourceType === "booking" && (
                            <Link
                              href={`/admin/bookings/${log.resourceId}`}
                              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
                            >
                              Open <ExternalLink className="size-3" />
                            </Link>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-md py-3 pr-5 whitespace-normal text-xs">
                        {log.reason && (
                          <p className={cn("font-medium", isBreakGlass ? "text-danger" : "text-foreground")}>
                            Reason: {log.reason}
                          </p>
                        )}
                        {metaKeys.length > 0 && (
                          <div className="mt-1">
                            <button
                              type="button"
                              onClick={() => setExpandedId(expanded ? null : log.id)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                            >
                              {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                              {expanded ? "Hide metadata" : `Metadata (${metaKeys.length} fields)`}
                            </button>
                            {expanded && (
                              <pre className="mt-1.5 overflow-x-auto rounded-lg border border-border bg-muted/50 p-2 font-mono text-[10.5px] leading-relaxed text-foreground">
                                {JSON.stringify(log.metadata, null, 2)}
                              </pre>
                            )}
                          </div>
                        )}
                        {!log.reason && metaKeys.length === 0 && (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <div className="flex items-center justify-between gap-3 border-t border-border/70 px-5 py-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} audit events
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
    </>
  );
}
