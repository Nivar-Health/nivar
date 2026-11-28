"use client";

import Link from "next/link";
import { CalendarDays, ExternalLink, Home, Mail, MapPin, Phone, Users } from "lucide-react";
import {
  FollowUpBadge,
  PaymentBadge,
  RedFlagBadge,
  ReportStatusBadge,
} from "@/components/ops/ops-badges";
import { StatusBadge } from "@/components/status-badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-menu";
import { dayLabel, formatDate, formatINR, formatPhone, slotLabel } from "@/lib/format";
import type { Booking, User } from "@/lib/types";
import { BookingCode, ErrorState } from "./admin-ui";
import { useAdminResource } from "./use-admin-data";

interface CustomerDetailResponse {
  customer: User;
  patients: Array<{
    id: string;
    fullName: string;
    age?: number | null;
    gender?: string | null;
    relation: string;
    phone?: string | null;
    abhaNumber?: string | null;
  }>;
  bookings: Booking[];
  summary: {
    bookingCount: number;
    lifetimeSpend: number;
    lastBookingAt: string | null;
  };
}

/**
 * Customer Detail Drawer (`GET /api/admin/customers/[id]`).
 * Displays account info, saved family patients, addresses, and Tier-1 PHI-masked booking history.
 */
export function CustomerDrawer({
  customerId,
  open,
  onOpenChange,
}: {
  customerId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, error, loading, reload } = useAdminResource<CustomerDetailResponse>(
    open && customerId ? `/admin/customers/${customerId}` : null,
  );

  const c = data?.customer;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="flex items-center gap-3 text-lg">
            {c && <UserAvatar name={c.name} size="default" />}
            <span className="truncate">{c?.name || "Customer profile"}</span>
          </SheetTitle>
          <SheetDescription>
            {c ? `Joined ${formatDate(c.createdAt)} · Tier-1 non-PHI Ops view` : "Loading customer details..."}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-5 px-5 py-4">
          {error && <ErrorState message={error} onRetry={reload} />}

          {loading && !data ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-28 rounded-xl" />
              <Skeleton className="h-48 rounded-xl" />
            </div>
          ) : data && c ? (
            <>
              {/* Summary & Contact */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="text-[11px] font-medium text-muted-foreground">Bookings</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">{data.summary.bookingCount}</div>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="text-[11px] font-medium text-muted-foreground">Lifetime spend</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">{formatINR(data.summary.lifetimeSpend)}</div>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <div className="text-[11px] font-medium text-muted-foreground">Family members</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">{data.patients.length}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/35 px-4 py-3 text-xs">
                {c.phone && (
                  <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary tabular-nums">
                    <Phone className="size-3.5 text-primary" />
                    {formatPhone(c.phone)}
                  </a>
                )}
                {c.email && (
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Mail className="size-3.5" />
                    {c.email}
                  </span>
                )}
              </div>

              {/* Saved Family Patients */}
              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Users className="size-3.5" />
                  Saved family patients ({data.patients.length})
                </h3>
                {data.patients.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border px-3.5 py-3 text-xs text-muted-foreground">
                    No saved family profiles yet.
                  </p>
                ) : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {data.patients.map((p) => (
                      <li key={p.id} className="rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">{p.fullName}</span>
                          <span className="rounded bg-muted px-1.5 py-px text-[10.5px] capitalize text-muted-foreground">
                            {p.relation}
                          </span>
                        </div>
                        <div className="mt-0.5 text-muted-foreground">
                          {[p.age ? `${p.age} yrs` : null, p.gender].filter(Boolean).join(" · ") || "Demographics not set"}
                        </div>
                        {p.abhaNumber && (
                          <div className="mt-1 font-mono text-[10.5px] text-muted-foreground">ABHA: {p.abhaNumber}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Saved Addresses */}
              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Home className="size-3.5" />
                  Saved addresses ({c.addresses?.length ?? 0})
                </h3>
                {!c.addresses?.length ? (
                  <p className="rounded-xl border border-dashed border-border px-3.5 py-3 text-xs text-muted-foreground">
                    No saved addresses on profile.
                  </p>
                ) : (
                  <ul className="grid gap-2">
                    {c.addresses.map((a) => (
                      <li key={a.id} className="flex items-start gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
                        <MapPin className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                        <div>
                          <div className="font-semibold text-foreground">{a.label}</div>
                          <div className="text-muted-foreground">
                            {a.line1}, {a.area}, {a.city} {a.pincode}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Booking History (Tier-1 PHI Masked) */}
              <section>
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <CalendarDays className="size-3.5" />
                  Booking history ({data.bookings.length})
                </h3>
                {data.bookings.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border px-3.5 py-3 text-xs text-muted-foreground">
                    No bookings placed yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
                    {data.bookings.map((b) => (
                      <li key={b.id}>
                        <Link
                          href={`/admin/bookings/${b.id}`}
                          onClick={() => onOpenChange(false)}
                          className="flex flex-col gap-1.5 px-3.5 py-3 transition-colors hover:bg-muted/40"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <BookingCode code={b.code} />
                              <span className="text-xs font-medium text-foreground">{b.patient.name}</span>
                            </div>
                            <StatusBadge status={b.status} size="sm" />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground tabular-nums">
                            <span>
                              {dayLabel(b.scheduledDate)} · {slotLabel(b.slot)}
                            </span>
                            <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                              {formatINR(b.amount)}
                              <ExternalLink className="size-3 text-primary" />
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <RedFlagBadge severity={b.highestAlertSeverity} news2Score={b.news2Score} compact />
                            <ReportStatusBadge status={b.reportStatus} />
                            <FollowUpBadge needed={b.followUpNeeded} />
                            <PaymentBadge booking={b} compact />
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
