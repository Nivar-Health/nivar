"use client";

import Link from "next/link";
import { ChevronRight, FileHeart, RotateCcw } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { useAuth } from "@/lib/auth";
import { dayLabel, formatINR, slotLabel } from "@/lib/format";
import type { Booking, Catalog } from "@/lib/types";
import { saveDraftFromVisit } from "./book-wizard";
import { DateLeaf, Unbroken, bookAgainHref, bookingTitle } from "./shared";

const ACTION =
  "flex min-h-11 flex-1 items-center justify-center gap-2 px-4 text-sm font-semibold text-primary transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted focus-ring focus-visible:-outline-offset-2";

/**
 * A booking on the bookings list: its date, what it is, its status and price. The card opens the visit,
 * where the code and the tests live. A past visit also offers its report (once published) and "Book
 * again", as a row of their own under the card's link so they never nest. Like the visit page's, "Book
 * again" brings the person and the address along and opens on the date.
 */
export function BookingCard({ booking, catalog, past }: { booking: Booking; catalog: Catalog | null; past?: boolean }) {
  const { user } = useAuth();
  return (
    <div className="overflow-hidden rounded-3xl border border-border/70 bg-card transition-transform duration-150 has-[a:active]:scale-[0.985] motion-reduce:transform-none">
      <Link
        href={`/app/bookings/${booking.id}`}
        className="group flex items-center gap-3.5 p-4 outline-none focus-visible:bg-muted/60 focus-ring focus-visible:-outline-offset-2"
      >
        <DateLeaf date={booking.scheduledDate} tone={past ? "quiet" : "filled"} />
        <div className="min-w-0 flex-1">
          <p className="text-small leading-snug font-semibold">
            <Unbroken>{bookingTitle(booking, catalog)}</Unbroken>
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {past ? "" : `${dayLabel(booking.scheduledDate)}, `}
            {slotLabel(booking.slot)}
            {booking.patient.relation !== "self" ? ` · for ${booking.patient.name}` : ""}
          </p>
          <div className="mt-2 flex items-center justify-between gap-2">
            <StatusBadge status={booking.status} audience="patient" />
            <span className="tabular shrink-0 text-small font-semibold">{formatINR(booking.amount)}</span>
          </div>
        </div>
        <ChevronRight className="-mr-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>
      {past && (
        <div className="flex divide-x divide-border border-t border-dashed border-border">
          {booking.status === "completed" && (
            <Link href={`/app/bookings/${booking.id}/report`} className={ACTION}>
              <FileHeart className="size-4 shrink-0" aria-hidden />
              View report
              <span className="sr-only">: {bookingTitle(booking, catalog)}</span>
            </Link>
          )}
          <Link
            href={bookAgainHref(booking, { onDate: !!user })}
            onClick={user ? () => saveDraftFromVisit(booking, user) : undefined}
            className={ACTION}
          >
            <RotateCcw className="size-4 shrink-0" aria-hidden />
            Book again
            <span className="sr-only">: {bookingTitle(booking, catalog)}</span>
          </Link>
        </div>
      )}
    </div>
  );
}
