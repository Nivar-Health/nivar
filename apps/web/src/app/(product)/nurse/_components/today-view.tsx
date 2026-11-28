"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, CircleCheckBig, Coffee, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { DutyStatusControl } from "@/components/doctor/duty-status-control";
import { istGreeting } from "@/components/doctor/severity-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dayLabel, firstName, formatDayLong, todayISO } from "@/lib/format";
import { useOnReconnect, useSocketEvent } from "@/lib/socket";
import { refId, type Booking, type BookingRemovedEvent } from "@/lib/types";
import { VisitHeroCard, VisitRow } from "./visit-bits";
import { NURSE_DONE, ONGOING, compareVisits, slotStart } from "./visit-utils";

function SectionTitle({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
      {children}
      {count !== undefined && (
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] text-foreground tabular-nums">
          {count}
        </span>
      )}
    </h2>
  );
}

function Kpi({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-2xl border border-border bg-card px-3 py-3 shadow-soft">
      {/* No truncation: on a 320px phone "8:00 AM" and the labels must still read in full. */}
      <span
        className={
          accent
            ? "font-display text-lg leading-8 tabular-nums min-[360px]:text-xl"
            : "font-display text-2xl leading-8 tabular-nums"
        }
      >
        {value}
      </span>
      <span className="text-xs leading-tight text-muted-foreground">{label}</span>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className="grid grid-cols-3 gap-2.5">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[74px] rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-[320px] rounded-3xl" />
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-[92px] rounded-2xl" />
        <Skeleton className="h-[92px] rounded-2xl" />
      </div>
    </div>
  );
}

export function TodayView() {
  const { user } = useAuth();
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<{ bookings: Booking[] }>("/bookings", { signal: controller.signal })
      .then(({ bookings: rows }) => {
        setBookings(rows);
        setError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(err, "Couldn't load your visits."));
      });
    return () => controller.abort();
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // Catch up after a dropped connection.
  useOnReconnect(reload);

  // Immediately drop reassigned visits (Bug #9 fix)
  useSocketEvent<BookingRemovedEvent>("booking:removed", (payload) => {
    if (!payload?.bookingId) return;
    setBookings((prev) => (prev ? prev.filter((b) => b.id !== payload.bookingId) : prev));
    toast.info(payload.code ? `Visit ${payload.code} reassigned` : "Visit reassigned", {
      description: payload.reason || "Removed from your active shift list.",
    });
  });

  useSocketEvent<{ booking: Booking }>("booking:updated", (payload) => {
    const next = payload?.booking;
    if (!next || !user) return;
    const mine = refId(next.nurse) === user.id;
    setBookings((prev) => {
      if (!prev) return prev;
      const prevRow = prev.find((b) => b.id === next.id);
      if (prevRow && prevRow.status !== "cancelled" && next.status === "cancelled") {
        toast.warning(`Visit ${next.code} (${next.patient.name}) was cancelled`, {
          description: next.cancelReason || "Do not travel to this address.",
          duration: 12_000,
        });
      }
      const rest = prev.filter((b) => b.id !== next.id);
      return mine ? [...rest, next] : rest;
    });
  });

  const today = todayISO();
  const groups = useMemo(() => {
    const all = [...(bookings ?? [])].sort(compareVisits);
    const cancelledToday = all.filter((b) => b.status === "cancelled" && b.scheduledDate === today);
    const list = all.filter((b) => b.status !== "cancelled");
    const todays = list.filter((b) => b.scheduledDate === today);
    const done = todays.filter((b) => NURSE_DONE.includes(b.status));
    const open = todays.filter((b) => !NURSE_DONE.includes(b.status));
    const hero = open.find((b) => ONGOING.includes(b.status)) ?? open[0] ?? null;
    const rest = open.filter((b) => b !== hero);
    const upcoming = list.filter((b) => b.scheduledDate > today && !NURSE_DONE.includes(b.status));
    const overdue = list.filter((b) => b.scheduledDate < today && !NURSE_DONE.includes(b.status));
    return { todays, done, open, hero, rest, upcoming, overdue, cancelledToday };
  }, [bookings, today]);

  const nextVisit = groups.open.find((b) => !ONGOING.includes(b.status));
  const nextAt = nextVisit ? slotStart(nextVisit.slot) : "None left";
  const activeOngoing = groups.open.filter((b) => ONGOING.includes(b.status)).length;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          {/* IST-pinned date & greeting (Bug #12 fix) */}
          <p className="text-sm font-medium text-muted-foreground">{formatDayLong(new Date())} · IST</p>
          <h1 className="font-display text-[2rem] leading-tight">Today</h1>
          {user && (
            <p className="text-sm text-muted-foreground">
              {istGreeting()}, <span className="font-medium text-foreground">{firstName(user.name)}</span>
              {user.baseLocation?.label ? ` · ${user.baseLocation.label}` : ""}
            </p>
          )}
        </div>
        <DutyStatusControl role="nurse" activeLiveCount={activeOngoing} compact />
      </header>

      {error && !bookings ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" size="lg" className="h-11 rounded-xl px-5" onClick={reload}>
            <RotateCw /> Try again
          </Button>
        </div>
      ) : !bookings ? (
        <LoadingState />
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            <Kpi label="Visits today" value={String(groups.todays.length)} />
            <Kpi label="Completed" value={String(groups.done.length)} />
            <Kpi label="Next visit" value={nextAt} accent />
          </div>

          {/* Cancelled-during-shift awareness banner */}
          {groups.cancelledToday.length > 0 && (
            <section
              role="status"
              className="flex flex-col gap-2 rounded-2xl border border-[#D97706]/50 bg-[#FEF3C7]/60 p-3.5 text-[#92400E]"
            >
              <p className="flex items-center gap-2 text-xs font-bold tracking-wide uppercase">
                <AlertTriangle className="size-4 shrink-0" aria-hidden />
                Cancelled today ({groups.cancelledToday.length}) — Do not visit
              </p>
              <ul className="flex flex-col gap-1.5 text-xs">
                {groups.cancelledToday.map((b) => (
                  <li key={b.id} className="rounded-lg bg-white/80 px-2.5 py-2 text-foreground">
                    <span className="font-semibold">{b.patient.name}</span>{" "}
                    <span className="font-mono text-[11px] text-muted-foreground">({b.code} · {slotStart(b.slot)})</span>
                    {b.cancelReason && (
                      <span className="block text-[11px] text-muted-foreground">Reason: {b.cancelReason}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {groups.overdue.length > 0 && (
            <section className="flex flex-col gap-3">
              <SectionTitle count={groups.overdue.length}>Overdue</SectionTitle>
              <div className="flex flex-col gap-2.5">
                {groups.overdue.map((b) => (
                  <VisitRow key={b.id} booking={b} showDay />
                ))}
              </div>
            </section>
          )}

          {groups.hero ? (
            <VisitHeroCard key={groups.hero.id} booking={groups.hero} />
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-3xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
              <span className="flex size-12 items-center justify-center rounded-full border border-border bg-card text-foreground">
                {groups.done.length ? <CircleCheckBig className="size-6" /> : <Coffee className="size-6" />}
              </span>
              <p className="mt-1 font-semibold">
                {groups.done.length ? "All visits done for today" : "No visits scheduled today"}
              </p>
              <p className="max-w-xs text-sm text-muted-foreground">
                New visits appear here the moment they are assigned to you.
              </p>
            </div>
          )}

          {groups.rest.length > 0 && (
            <section className="flex flex-col gap-3">
              <SectionTitle count={groups.rest.length}>
                {groups.rest.some((b) => ONGOING.includes(b.status)) ? "Also today" : "Later today"}
              </SectionTitle>
              <div className="flex flex-col gap-2.5">
                {groups.rest.map((b) => (
                  <VisitRow key={b.id} booking={b} />
                ))}
              </div>
            </section>
          )}

          {groups.upcoming.length > 0 && (
            <section className="flex flex-col gap-3">
              <SectionTitle count={groups.upcoming.length}>Upcoming</SectionTitle>
              <div className="flex flex-col gap-2.5">
                {groups.upcoming.map((b, i) => {
                  const prev = groups.upcoming[i - 1];
                  const newDay = !prev || prev.scheduledDate !== b.scheduledDate;
                  return (
                    <div key={b.id} className="flex flex-col gap-2">
                      {newDay && (
                        <p className="flex items-center gap-1.5 pt-1 text-xs font-medium text-muted-foreground">
                          <CalendarClock className="size-3.5" aria-hidden />
                          {dayLabel(b.scheduledDate)}
                        </p>
                      )}
                      <VisitRow booking={b} />
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {groups.done.length > 0 && (
            <section className="flex flex-col gap-3">
              <SectionTitle count={groups.done.length}>Completed today</SectionTitle>
              <div className="flex flex-col gap-2.5 opacity-90">
                {groups.done.map((b) => (
                  <VisitRow key={b.id} booking={b} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
