"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { motion } from "motion/react";
import { useSearchParams } from "next/navigation";
import { CalendarPlus, ChevronRight, Clock, FileHeart, QrCode, Stethoscope } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { CAMP_STATUS_LABELS, type PatientCampRegistrationDto } from "@/lib/camp-types";
import { campPilotMode } from "@/lib/features";
import { ACTIVE_STATUSES, formatDateLong, formatINR, todayISO } from "@/lib/format";
import { useSocketEvent } from "@/lib/socket";
import type { Booking } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BookingCard } from "./booking-card";
import { ErrorState, IndiaTimeNote, SectionTitle, Unbroken, scheduleKey, useCatalog, useMyBookings } from "./shared";

const TABS = ["today", "upcoming", "past"] as const;
type Tab = (typeof TABS)[number];

export function BookingsList() {
  // The tab lives in the URL (?tab=past), so coming back from a visit, or in from Home's
  // "View all", opens the list that was asked for.
  const searchParams = useSearchParams();
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const { bookings, error, loading, reload, upsert } = useMyBookings();
  const { catalog } = useCatalog();
  const [campPasses, setCampPasses] = useState<PatientCampRegistrationDto[]>([]);
  const [campLoading, setCampLoading] = useState(true);
  const [campNonce, setCampNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<{ registrations: PatientCampRegistrationDto[] }>("/camp/my-registrations", { signal: controller.signal })
      .then((res) => {
        setCampPasses(Array.isArray(res.registrations) ? res.registrations : []);
      })
      .catch(() => {
        // Non-fatal
      })
      .finally(() => {
        if (!controller.signal.aborted) setCampLoading(false);
      });
    return () => controller.abort();
  }, [campNonce]);

  useSocketEvent<{ booking: Booking }>("booking:updated", (p) => {
    if (p?.booking) upsert(p.booking);
  });

  useSocketEvent("camp:updated", () => {
    setCampNonce((n) => n + 1);
  });

  const selectTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", next);
    // Replaced, not pushed: Back leaves the list instead of walking through its tabs.
    window.history.replaceState(null, "", params.size ? `?${params}` : window.location.pathname);
  };

  const onTabKey = (e: KeyboardEvent) => {
    const at = TABS.indexOf(tab);
    const next =
      e.key === "ArrowRight"
        ? TABS[(at + 1) % TABS.length]
        : e.key === "ArrowLeft"
          ? TABS[(at + TABS.length - 1) % TABS.length]
          : e.key === "Home"
            ? TABS[0]
            : e.key === "End"
              ? TABS[TABS.length - 1]
              : null;
    if (!next) return;
    e.preventDefault();
    selectTab(next);
    tabRefs.current[next]?.focus();
  };

  const active = (bookings ?? [])
    .filter((b) => ACTIVE_STATUSES.includes(b.status))
    .sort((a, b) => scheduleKey(a).localeCompare(scheduleKey(b)));
  // Today also keeps a visit still open from an earlier date, so nothing in progress is ever hidden.
  const day = todayISO();
  const today = active.filter((b) => b.scheduledDate <= day);
  const upcoming = active.filter((b) => b.scheduledDate > day);
  // The API sorts ascending; the most recent past visit should come first.
  const past = (bookings ?? [])
    .filter((b) => !ACTIVE_STATUSES.includes(b.status))
    .sort((a, b) => scheduleKey(b).localeCompare(scheduleKey(a)));
  // With no tab asked for, open on the first list that has something in it: someone with only past
  // visits came for a report, not for an empty "Today".
  const asked = searchParams.get("tab");
  const lists = { today, upcoming, past };
  const tab: Tab = TABS.find((t) => t === asked) ?? TABS.find((t) => lists[t].length > 0) ?? "today";
  const list = lists[tab];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 font-display text-xl leading-tight font-semibold md:text-2xl">My bookings</h1>
        <Link
          href={campPilotMode ? "/camp/salarpuria-sanctity" : "/book"}
          className={cn(buttonVariants(), "h-10 rounded-full px-4 text-sm font-semibold")}
        >
          {campPilotMode ? (
            <>
              <Stethoscope className="size-4" aria-hidden /> Health Camp
            </>
          ) : (
            <>
              <CalendarPlus aria-hidden /> Book
            </>
          )}
        </Link>
      </div>

      {/* Society Health Camp Passes Section */}
      {!campLoading && (campPasses.length > 0 || campPilotMode) && (
        <section aria-labelledby="camp-passes-heading" className="space-y-2.5">
          <SectionTitle id="camp-passes-heading">Society Health Camp Passes</SectionTitle>
          {campPasses.length > 0 ? (
            <div className="space-y-2.5">
              {campPasses.map((pass) => (
                <CampPassRowCard key={pass.id} pass={pass} />
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-start justify-between gap-3 rounded-3xl border border-primary/25 bg-aqua/40 p-4 sm:flex-row sm:items-center">
              <div>
                <p className="text-small font-semibold text-ink">Salarpuria Sanctity Society Health Camp</p>
                <p className="mt-0.5 text-sm text-ink-2">
                  Reserve your free vitals check, 100 FCFS free CBC test &amp; optional pre-test doctor consultation.
                </p>
              </div>
              <Link
                href="/camp/salarpuria-sanctity"
                className={cn(buttonVariants(), "h-10 shrink-0 rounded-full px-4 text-sm font-semibold")}
              >
                Pre-Register Free
              </Link>
            </div>
          )}
        </section>
      )}

      {campPasses.length > 0 && <SectionTitle>Home Nurse Visits</SectionTitle>}

      <div role="tablist" aria-label="Bookings" onKeyDown={onTabKey} className="grid grid-cols-3 gap-1 rounded-full border border-border bg-card/70 p-1 backdrop-blur-sm">
        {(
          [
            { id: "today", label: "Today", count: today.length },
            { id: "upcoming", label: "Upcoming", count: upcoming.length },
            { id: "past", label: "Past", count: past.length },
          ] as const
        ).map((t) => {
          const selected = tab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={`bookings-tab-${t.id}`}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls="bookings-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => selectTab(t.id)}
              className={cn(
                "inline-flex min-h-10 flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 rounded-full px-1 py-1 text-sm font-semibold transition-colors outline-none focus-ring",
                "relative isolate",
                selected ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {selected && (
                <motion.span
                  layoutId="bookings-tab-pill"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  className="absolute inset-0 -z-10 rounded-full bg-primary"
                />
              )}
              {t.label}
              {t.count > 0 && (
                <span
                  className={cn(
                    "tabular grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-sm",
                    selected ? "bg-white/20" : "bg-muted",
                  )}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id="bookings-panel" aria-labelledby={`bookings-tab-${tab}`} className="space-y-3">
        {loading ? (
          [0, 1, 2].map((i) => <Skeleton key={i} className="h-44 rounded-2xl" />)
        ) : error && !bookings ? (
          <ErrorState title="Couldn't load your bookings" message={error} onRetry={reload} />
        ) : list.length === 0 ? (
          <div className="flex flex-col items-center rounded-3xl border border-border/70 bg-card px-6 py-10 text-center">
            <Image src="/img/nurse-portrait-1x1.jpg" alt="" width={80} height={80} className="size-20 rounded-full object-cover" />
            <p className="mt-4 font-semibold">
              {tab === "today" ? "No visits today" : tab === "upcoming" ? "No upcoming visits" : "No past visits yet"}
            </p>
            <p className="mt-1 max-w-xs text-small text-muted-foreground">
              {tab === "today"
                ? "Nothing is booked for today. Book a check-up and a Nivar nurse will come to your home."
                : tab === "upcoming"
                  ? "Book a check-up and a Nivar nurse will come to your home."
                : "Completed and cancelled visits will show up here with their reports."}
            </p>
            {tab !== "past" && (
              <Link
                href={campPilotMode ? "/camp/salarpuria-sanctity" : "/book"}
                className={cn(buttonVariants(), "mt-5 h-11 w-full rounded-full px-6 text-small font-semibold sm:w-auto")}
              >
                <span>
                  <Unbroken>{campPilotMode ? "Pre-register for Health Camp" : "Book a home check-up"}</Unbroken>
                </span>
              </Link>
            )}
          </div>
        ) : (
          <div key={tab} className="animate-fade-up space-y-3">
            <IndiaTimeNote className="px-1" />
            {list.map((b) => (
              <BookingCard key={b.id} booking={b} catalog={catalog} past={tab === "past"} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CampPassRowCard({ pass }: { pass: PatientCampRegistrationDto }) {
  const hasReport = Boolean(pass.latestReport);
  const cancelled = pass.status === "cancelled";
  return (
    <div className="overflow-hidden rounded-3xl border border-primary/25 bg-card">
      <Link
        href={`/app/camp/${pass.id}`}
        className="group flex items-center gap-3.5 p-4 outline-none focus-visible:bg-muted/60 focus-ring focus-visible:-outline-offset-2"
      >
        <span
          className={cn(
            "grid size-14 shrink-0 place-items-center rounded-2xl",
            cancelled ? "bg-muted text-muted-foreground" : "bg-primary text-white",
          )}
        >
          <QrCode className="size-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-small font-semibold text-foreground">{pass.societyName} Health Camp</span>
            <span className="tabular rounded-full bg-aqua px-2 py-0.5 font-mono text-[11px] font-semibold text-primary">
              {pass.bookingCode}
            </span>
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
            {pass.bookedSlot && (
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3.5" aria-hidden />
                {pass.bookedSlot.label} IST
              </span>
            )}
            {!pass.dateTbd && pass.campDate && <span>· {formatDateLong(pass.campDate)}</span>}
          </p>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
                cancelled
                  ? "bg-muted text-muted-foreground"
                  : pass.status === "report_ready" || pass.status === "completed"
                    ? "bg-success-bg text-success"
                    : "bg-aqua text-primary",
              )}
            >
              {CAMP_STATUS_LABELS[pass.status]}
            </span>
            <span className="tabular text-small font-semibold text-foreground">
              {pass.totalAmount > 0 ? formatINR(pass.totalAmount) : "FREE"}
            </span>
          </div>
        </div>
        <ChevronRight
          className="-mr-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </Link>
      {!cancelled && (
        <div className="flex divide-x divide-border border-t border-dashed border-border">
          <Link
            href={`/app/camp/${pass.id}`}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 px-4 text-sm font-semibold text-primary transition-colors hover:bg-muted/50 focus-ring focus-visible:-outline-offset-2"
          >
            <QrCode className="size-4 shrink-0" aria-hidden />
            Open QR Pass
          </Link>
          {hasReport && (
            <Link
              href={`/app/camp/${pass.id}/report`}
              className="flex min-h-11 flex-1 items-center justify-center gap-2 px-4 text-sm font-semibold text-primary transition-colors hover:bg-muted/50 focus-ring focus-visible:-outline-offset-2"
            >
              <FileHeart className="size-4 shrink-0" aria-hidden />
              View Report
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
