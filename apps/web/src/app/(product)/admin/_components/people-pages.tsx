"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Contact, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { UserAvatar } from "@/components/user-menu";
import { qs } from "@/lib/api";
import { formatDate, formatDateTime, formatINR, formatPhone, relative } from "@/lib/format";
import type { CustomerRow } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader, SearchInput, TableSkeleton } from "./admin-ui";
import { CustomerDrawer } from "./customer-drawer";
import { useAdminResource, useNow } from "./use-admin-data";

const PAGE_SIZE = 25;
const headCls = "text-xs font-medium text-muted-foreground";

interface CustomersResponse {
  customers: CustomerRow[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Server-paginated Customer Directory (`GET /api/admin/customers?search=&page=&limit=25`).
 * Uses SQL-aggregated `bookingCount`, `lifetimeSpend`, and `lastBookingAt` (zero full-table bookings fetch!)
 * and opens a rich clickable Customer Detail Drawer.
 */
export function CustomersPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);

  const [queryInput, setQueryInput] = useState(params.get("q") ?? "");
  const [debouncedQuery, setDebouncedQuery] = useState(params.get("q") ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useNow(60_000);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(queryInput.trim()), 280);
    return () => clearTimeout(t);
  }, [queryInput]);

  const queryString = qs({
    search: debouncedQuery || undefined,
    page,
    limit: PAGE_SIZE,
  });

  const { data, error, loading, reload } = useAdminResource<CustomersResponse>(`/admin/customers${queryString}`, 2000);
  const rows = data?.customers ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const setPage = (nextPage: number) => {
    const sp = new URLSearchParams(params.toString());
    if (nextPage <= 1) sp.delete("page");
    else sp.set("page", String(nextPage));
    const s = sp.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  return (
    <>
      <PageHeader
        title="Customers"
        description={
          data
            ? `${total} registered customer${total === 1 ? "" : "s"} · click any row for family profiles, addresses & visit history`
            : "Server-paginated customer accounts with SQL-computed lifetime value"
        }
      />

      <SearchInput
        value={queryInput}
        onChange={(v) => {
          setQueryInput(v);
          if (page !== 1) setPage(1);
        }}
        placeholder="Search customer name or phone"
        className="mb-4 md:w-80"
      />

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={reload} />
        </div>
      )}

      <div className="overflow-hidden rounded-[14px] border border-border bg-card shadow-soft">
        {loading && !data ? (
          <TableSkeleton rows={8} cols={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Contact />}
            title={debouncedQuery ? "No customers match that search" : "No customers yet"}
            className="py-14"
          />
        ) : (
          <>
            {/* Mobile / tablet list */}
            <ul className="divide-y divide-border/70 md:hidden">
              {rows.map((c) => {
                const home = c.addresses?.[0];
                return (
                  <li
                    key={c.id}
                    onClick={() => setSelectedId(c.id)}
                    className="flex cursor-pointer flex-col gap-1.5 px-4 py-3.5 transition-colors hover:bg-muted/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2.5">
                        <UserAvatar name={c.name} size="sm" />
                        <span className="text-sm font-semibold">{c.name || "Unnamed"}</span>
                      </span>
                      <span className="text-sm font-semibold tabular-nums">{formatINR(c.lifetimeSpend ?? 0)}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>{c.phone ? formatPhone(c.phone) : "No phone"}</span>
                      <span>
                        {c.bookingCount} visit{c.bookingCount === 1 ? "" : "s"}
                        {home ? ` · ${home.area}` : ""}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Desktop table */}
            <Table className="hidden min-w-[820px] md:table">
              <TableHeader className="bg-muted/40 [&_tr]:border-border/70">
                <TableRow className="hover:bg-transparent">
                  <TableHead className={cn(headCls, "pl-5")}>Customer</TableHead>
                  <TableHead className={headCls}>Phone</TableHead>
                  <TableHead className={headCls}>Area</TableHead>
                  <TableHead className={cn(headCls, "text-right")}>Bookings</TableHead>
                  <TableHead className={cn(headCls, "text-right")}>Lifetime value</TableHead>
                  <TableHead className={headCls}>Last booking</TableHead>
                  <TableHead className={cn(headCls, "pr-5")}>Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => {
                  const home = c.addresses?.[0];
                  const extra = (c.addresses?.length ?? 0) - 1;
                  return (
                    <TableRow
                      key={c.id}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("a")) return;
                        setSelectedId(c.id);
                      }}
                      className="cursor-pointer border-border/70 hover:bg-muted/35"
                    >
                      <TableCell className="py-3 pl-5">
                        <span className="flex items-center gap-2.5">
                          <UserAvatar name={c.name} size="sm" className="[&_[data-slot=avatar-fallback]]:text-[10px]" />
                          <span className="leading-tight">
                            <span className="block text-[13px] font-medium">{c.name || "Unnamed"}</span>
                            {c.gender && <span className="block text-xs text-muted-foreground capitalize">{c.gender}</span>}
                          </span>
                        </span>
                      </TableCell>
                      <TableCell className="py-3 text-[13px] tabular-nums">
                        {c.phone ? (
                          <a href={`tel:${c.phone}`} className="hover:underline">
                            {formatPhone(c.phone)}
                          </a>
                        ) : (
                          <span className="text-muted-foreground">None</span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 text-[13px]">
                        {home ? (
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="size-3.5 text-muted-foreground" />
                            {home.area}
                            {extra > 0 && <span className="text-xs text-muted-foreground">+{extra}</span>}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">No address</span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 text-right">
                        <span
                          className={cn(
                            "inline-flex h-5 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums",
                            c.bookingCount > 1 ? "bg-aqua text-primary" : "bg-muted text-muted-foreground",
                          )}
                        >
                          {c.bookingCount}
                        </span>
                      </TableCell>
                      <TableCell className="py-3 text-right text-[13px] font-semibold tabular-nums">
                        {formatINR(c.lifetimeSpend ?? 0)}
                      </TableCell>
                      <TableCell className="py-3 text-[13px]" title={c.lastBookingAt ? formatDateTime(c.lastBookingAt) : undefined}>
                        {c.lastBookingAt ? relative(c.lastBookingAt) : <span className="text-muted-foreground">Never</span>}
                      </TableCell>
                      <TableCell className="py-3 pr-5 text-[13px] text-muted-foreground">{formatDate(c.createdAt)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <div className="flex items-center justify-between gap-3 border-t border-border/70 px-5 py-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total} customers
              </span>
              {pages > 1 && (
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Previous page"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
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
                    onClick={() => setPage(page + 1)}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <CustomerDrawer
        customerId={selectedId}
        open={Boolean(selectedId)}
        onOpenChange={(o) => {
          if (!o) setSelectedId(null);
        }}
        onUpdated={reload}
      />
    </>
  );
}
