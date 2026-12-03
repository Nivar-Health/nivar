"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { MotionConfig, motion } from "motion/react";
import { ArrowRight, Banknote, CalendarDays, ChevronRight, FileHeart, RotateCcw, ShieldCheck, Stethoscope, Video } from "lucide-react";
import { RX_CATEGORIES } from "@/app/(product)/book/_components/rx-quote-flow";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { ACTIVE_STATUSES, STATUS_META, checksLabel, dayLabel, firstName, formatDate, formatINR, slotLabel } from "@/lib/format";
import { SITE } from "@/lib/site-facts";
import { useSocketEvent } from "@/lib/socket";
import { populated, type Booking, type Catalog } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ShaderBackdrop } from "@/components/shader-backdrop";
import { saveDraftFromVisit } from "./book-wizard";
import {
  ErrorState,
  IndiaTimeNote,
  PersonAvatar,
  SectionTitle,
  Surface,
  Unbroken,
  bookAgainHref,
  bookingTitle,
  packagePhoto,
  scheduleKey,
  sectionLinkClass,
  useCatalog,
  useMyBookings,
} from "./shared";
import { buildVitalCards } from "./vitals-section";

/** A pill button with a small give when pressed. */
const TACTILE =
  "flex items-center justify-center gap-2 rounded-full text-small font-semibold outline-none transition-transform duration-150 focus-ring active:scale-[0.97] motion-reduce:transform-none";

/** A row that scrolls sideways under the thumb and reaches the screen's edges on a phone. */
const SWIPE_ROW = "-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-3 [scrollbar-width:none] md:mx-0 md:px-0";

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

/** Whether Home showed a visit in progress the last time it loaded in this tab. */
const HAD_VISIT_KEY = "nivar:home-had-visit";

function hadVisitLastTime(): boolean {
  try {
    return window.sessionStorage.getItem(HAD_VISIT_KEY) === "1";
  } catch {
    return false;
  }
}

export function PatientHome() {
  const { user } = useAuth();
  const { bookings, error, loading, reload, upsert } = useMyBookings();
  const { catalog, error: catalogError, reload: reloadCatalog } = useCatalog();
  const [expectVisit] = useState(hadVisitLastTime);

  useSocketEvent<{ booking: Booking }>("booking:updated", (p) => {
    if (p?.booking) upsert(p.booking);
  });

  const active = (bookings ?? [])
    .filter((b) => ACTIVE_STATUSES.includes(b.status))
    .sort((a, b) => {
      const live = Number(STATUS_META[b.status].live) - Number(STATUS_META[a.status].live);
      return live || scheduleKey(a).localeCompare(scheduleKey(b));
    });
  const reports = (bookings ?? []).filter((b) => b.status === "completed").reverse();
  const name = firstName(user?.name);
  const failed = Boolean(error && !bookings);
  const hasVisit = active.length > 0;

  useEffect(() => {
    if (!bookings) return;
    try {
      window.sessionStorage.setItem(HAD_VISIT_KEY, hasVisit ? "1" : "0");
    } catch {
      // Storage blocked: the placeholder simply stays off.
    }
  }, [bookings, hasVisit]);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-xl leading-tight font-semibold md:text-2xl">
        {name ? `${greeting()}, ${name}` : "Welcome to Nivar"}
      </h1>

      {loading ? (
        expectVisit && <Skeleton className="h-[17.5rem] rounded-3xl" />
      ) : failed ? (
        <ErrorState title="Couldn't load your visits" message={error} onRetry={reload} />
      ) : hasVisit ? (
        <div className="animate-fade-up space-y-2.5">
          <ActiveHero booking={active[0]} catalog={catalog} />
          {active.length > 1 && (
            <Link
              href="/app/bookings"
              className="flex min-h-12 items-center justify-between rounded-2xl border border-border bg-card px-4 py-3 text-small font-medium transition-colors outline-none hover:bg-muted/50 focus-ring"
            >
              <span>
                {active.length - 1} more upcoming visit{active.length - 1 === 1 ? "" : "s"}
              </span>
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
            </Link>
          )}
          <IndiaTimeNote className="px-1" />
        </div>
      ) : null}

      <BookCta compact={hasVisit} last={reports[0]} catalog={catalog} />

      <section aria-labelledby="home-rx">
        <SectionTitle id="home-rx">Have a doctor&apos;s prescription?</SectionTitle>
        <ul className="grid grid-cols-4 gap-2">
          {RX_CATEGORIES.slice(0, 4).map((c, i) => (
            <li key={c.slug}>
              <Link
                href={`/book?mode=rx&category=${c.slug}`}
                className="flex h-full flex-col items-center gap-2 rounded-2xl border border-border/70 bg-card px-0.5 py-3 text-center transition-transform duration-150 outline-none focus-ring active:scale-[0.96] motion-reduce:transform-none"
              >
                <span className={cn("grid size-11 place-items-center rounded-full text-primary", TINTS[i])}>
                  <c.icon className="size-5" aria-hidden />
                </span>
                <span className="text-xs leading-tight font-semibold tracking-tight whitespace-nowrap">{c.short}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {reports[0] && <LastReadings booking={reports[0]} />}

      <section aria-labelledby="home-packages">
        <SectionTitle
          id="home-packages"
          action={
            <Link href="/book" className={sectionLinkClass}>
              See all
            </Link>
          }
        >
          Check-up packages
        </SectionTitle>
        {catalog ? (
          <PackagePicks catalog={catalog} />
        ) : catalogError ? (
          <ErrorState compact title="Couldn't load the check-ups." onRetry={reloadCatalog} />
        ) : (
          <Skeleton className="h-52 rounded-3xl" />
        )}
      </section>

      {!failed && (
        <section aria-labelledby="home-reports">
          <SectionTitle
            id="home-reports"
            action={
              reports.length > 2 ? (
                <Link href="/app/bookings?tab=past" className={sectionLinkClass}>
                  View all
                </Link>
              ) : undefined
            }
          >
            Recent reports
          </SectionTitle>
          {loading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-[4.75rem] rounded-2xl" />
              <Skeleton className="h-[4.75rem] rounded-2xl" />
            </div>
          ) : reports.length === 0 ? (
            <EmptyReports hasVisit={hasVisit} />
          ) : (
            <Surface className="divide-y divide-border overflow-hidden">
              {reports.slice(0, 2).map((b) => (
                <ReportRow key={b.id} booking={b} catalog={catalog} />
              ))}
            </Surface>
          )}
        </section>
      )}

      {/* Reassurance for a first visit; someone with a report on file has already seen it kept. */}
      {!loading && reports.length === 0 && <TrustStrip />}
    </div>
  );
}

function ActiveHero({ booking, catalog }: { booking: Booking; catalog: Catalog | null }) {
  const nurse = populated(booking.nurse);
  const doctor = populated(booking.doctor);
  const meta = STATUS_META[booking.status];
  const isCall = booking.status === "consult";
  const isPending = booking.status === "pending_payment";
  const payAtVisitPending =
    (booking.paymentMode === "pay_at_visit" || booking.payment?.mode === "pay_at_visit") &&
    booking.payment.status === "pending";
  const cta = isCall
    ? "Join video call"
    : isPending
      ? `Complete payment ${formatINR(booking.amount)}`
      : booking.status === "reporting"
        ? "View visit"
        : "Track visit";

  return (
    <Link
      href={`/app/bookings/${booking.id}`}
      className="relative block overflow-hidden rounded-3xl bg-primary p-5 text-primary-foreground outline-none focus-ring"
    >
      <ShaderBackdrop />
      <div className="relative">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={booking.status} audience="patient" className="bg-card ring-card" />
            {payAtVisitPending && (
              <span className="inline-flex h-6 items-center gap-1 rounded-full bg-white/15 px-2.5 text-caption font-semibold text-primary-foreground">
                <Banknote className="size-3.5" aria-hidden /> Pay at Visit
              </span>
            )}
          </div>
          <span className="tabular font-mono text-sm text-primary-foreground/75">{booking.code}</span>
        </div>
        <p className="mt-3 font-display text-xl leading-tight font-semibold">
          <Unbroken>{bookingTitle(booking, catalog)}</Unbroken>
        </p>
        {booking.patient.relation !== "self" && (
          <p className="mt-1 text-small font-medium">For {booking.patient.name}</p>
        )}
        <p className="mt-1 text-small text-primary-foreground/85">{meta.patientDescription}</p>
        <p className="mt-4 flex items-center gap-2 text-small font-medium">
          <CalendarDays className="size-4 shrink-0 text-primary-foreground/80" aria-hidden />
          {dayLabel(booking.scheduledDate)}, {slotLabel(booking.slot)}
        </p>

        {nurse || doctor ? (
          <div className="mt-4 flex items-center gap-2.5">
            <div className="flex shrink-0 -space-x-2">
              {nurse && <PersonAvatar name={nurse.name} tone="outline" size="sm" className="border-0 ring-primary" />}
              {doctor && <PersonAvatar name={doctor.name} tone="outline" size="sm" className="border-0 ring-primary" />}
            </div>
            <p className="min-w-0 text-sm text-primary-foreground/85">
              {[firstName(nurse?.name), doctor?.name].filter(Boolean).join(" and ")}
            </p>
          </div>
        ) : (
          <p className="mt-4 text-sm text-primary-foreground/85">
            {isPending ? "Slot held for 15 minutes" : "Assigning your nurse and doctor"}
          </p>
        )}
        <span className="mt-4 flex h-11 items-center justify-center gap-2 rounded-full bg-card px-5 text-small font-semibold text-foreground">
          {isCall && <Video className="size-4 shrink-0" aria-hidden />}
          {cta}
          {!isCall && <ArrowRight className="size-4 shrink-0" aria-hidden />}
        </span>
      </div>
    </Link>
  );
}

function BookCta({ compact, last, catalog }: { compact: boolean; last?: Booking; catalog: Catalog | null }) {
  const { user } = useAuth();
  if (compact) {
    return (
      <Link
        href="/book"
        className="flex items-center gap-4 rounded-3xl border border-border bg-card p-4 transition-colors outline-none hover:border-primary/40 focus-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-display text-lg leading-tight font-semibold">
            <Unbroken>Book a home check-up</Unbroken>
          </span>
          <span className="mt-1 block text-small text-foreground-2">For you or your family · Pay at visit available</span>
        </span>
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-primary">
          <ArrowRight className="size-5" aria-hidden />
        </span>
      </Link>
    );
  }
  // A photograph of the visit itself, with the words on a jade scrim at its foot. --ring is white here
  // so focus shows on the dark.
  return (
    <div className="relative isolate flex h-80 flex-col justify-end overflow-hidden rounded-[1.75rem] bg-primary p-5 text-primary-foreground [--ring:#fff]">
      <MotionConfig reducedMotion="user">
        <motion.div
          initial={{ scale: 1.08 }}
          animate={{ scale: 1 }}
          transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0 -z-20"
        >
          <Image src="/img/nurse-arrival.jpg" alt="" fill priority sizes="(min-width: 768px) 624px, 100vw" className="object-cover object-[center_18%]" />
        </motion.div>
      </MotionConfig>
      <span aria-hidden className="absolute inset-x-0 bottom-0 -z-10 h-3/4 bg-gradient-to-t from-primary via-primary/85 to-transparent" />
      <span className="absolute top-4 left-4 inline-flex h-7 items-center gap-1.5 rounded-full bg-primary/55 px-2.5 text-caption font-semibold backdrop-blur-md">
        <ShieldCheck className="size-3.5 text-trace" aria-hidden /> Registered nurse at home
      </span>
      <h2 className="font-display text-[1.625rem] leading-[1.1] font-semibold">
        <Unbroken>Book a home check-up</Unbroken>
      </h2>
      <p className="mt-1.5 text-sm text-primary-foreground/85">Report {SITE.report.checkup}.</p>
      <div className="mt-4 flex gap-2">
        <Link href="/book" className={cn(TACTILE, "h-11 flex-1 bg-white text-foreground")}>
          <span>
            <Unbroken>Book a check-up</Unbroken>
          </span>
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </Link>
        {last && (
          <Link
            href={bookAgainHref(last, { onDate: !!user })}
            onClick={user ? () => saveDraftFromVisit(last, user) : undefined}
            className={cn(TACTILE, "h-11 shrink-0 bg-white/15 px-4 backdrop-blur-md")}
          >
            <RotateCcw className="size-4 shrink-0" aria-hidden />
            Repeat
            <span className="sr-only"> last check-up: {bookingTitle(last, catalog)}</span>
          </Link>
        )}
      </div>
    </div>
  );
}

/** Up to four readings from the latest report, as one jade block split by hairlines. */
function LastReadings({ booking }: { booking: Booking }) {
  const cards = buildVitalCards(booking).filter((c) => c.value).slice(0, 4);
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="home-readings" className="rounded-[1.75rem] bg-primary px-5 pt-5 pb-1 text-primary-foreground [--ring:#fff]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="home-readings" className="text-base font-semibold tracking-tight">
            Your last readings
          </h2>
          <p className="text-sm text-primary-foreground/70">{formatDate(booking.scheduledDate)}</p>
        </div>
        <Link
          href={`/app/bookings/${booking.id}/report`}
          className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/12 pr-2 pl-3 text-sm font-semibold outline-none focus-ring"
        >
          Full report <ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
      {/* The gaps of this grid are its dividers: the lighter fill shows through them. */}
      <ul className="mt-3 grid grid-cols-2 gap-px bg-white/15">
        {cards.map((c, i) => (
          <motion.li
            key={c.key}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06 * i, type: "spring", stiffness: 260, damping: 24 }}
            className={cn("min-w-0 bg-primary py-4 odd:pr-4 even:pl-4", cards.length % 2 === 1 && "last:col-span-2")}
          >
            <p className="flex items-center gap-1.5 text-caption text-primary-foreground/70">
              <c.icon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{c.label.replace(/ \(.*\)$/, "")}</span>
            </p>
            <p className="tabular mt-2 font-display text-[1.75rem] leading-none font-semibold">
              {c.value}
              <span className="ml-1 text-caption font-medium text-primary-foreground/70">{c.unit}</span>
            </p>
            {c.assessment && (
              <p className="mt-2.5 flex items-center gap-1.5 text-caption font-semibold">
                <span aria-hidden className={cn("size-2 rounded-full", c.assessment.level === "normal" ? "bg-trace" : "bg-saffron")} />
                {c.assessment.label}
              </p>
            )}
          </motion.li>
        ))}
      </ul>
    </section>
  );
}

const TINTS = ["bg-sky", "bg-blush", "bg-sand", "bg-aqua"];

function PackagePicks({ catalog }: { catalog: Catalog }) {
  // Cards to swipe through on a phone; a row of four on a wide screen.
  return (
    <ul className={cn(SWIPE_ROW, "md:grid md:grid-cols-4 md:overflow-visible")}>
      {catalog.packages.slice(0, 4).map((p) => (
        <li key={p.id} className="w-60 shrink-0 snap-start md:w-auto">
          <Link
            href={`/book?package=${p.slug || p.id}`}
            className="group block h-full overflow-hidden rounded-3xl border border-border/70 bg-card transition-transform duration-150 outline-none focus-ring active:scale-[0.97] motion-reduce:transform-none"
          >
            <span className="relative block h-32 overflow-hidden bg-aqua">
              <Image
                src={packagePhoto(p.slug)}
                alt=""
                fill
                sizes="(min-width: 768px) 160px, 240px"
                className="object-cover transition-transform duration-500 group-hover:scale-[1.04] motion-reduce:transform-none"
              />
              <span className="tabular absolute bottom-2.5 left-2.5 rounded-full bg-card px-2.5 py-1 text-sm font-semibold">{formatINR(p.price)}</span>
            </span>
            <span className="block p-3.5">
              <span className="block truncate text-small leading-snug font-semibold">{p.name}</span>
              <span className="block truncate text-sm text-muted-foreground">{checksLabel(p.serviceCodes)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ReportRow({ booking, catalog }: { booking: Booking; catalog: Catalog | null }) {
  const doctor = populated(booking.doctor);
  return (
    <Link
      href={`/app/bookings/${booking.id}/report`}
      className="flex items-center gap-3.5 px-4 py-3.5 transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted focus-ring focus-visible:-outline-offset-2"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
        <FileHeart className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-small leading-snug font-semibold">
          <Unbroken>{bookingTitle(booking, catalog)}</Unbroken>
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          {formatDate(booking.scheduledDate)}
          {doctor ? ` · ${doctor.name}` : ""}
          {booking.patient.relation !== "self" ? ` · for ${firstName(booking.patient.name)}` : ""}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function EmptyReports({ hasVisit }: { hasVisit: boolean }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card/60 px-6 py-8 text-center">
      <span className="relative grid size-14 place-items-center rounded-2xl border border-border bg-card text-primary">
        <Stethoscope className="size-6" aria-hidden />
        <span className="absolute -right-1.5 -bottom-1.5 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-card">
          <FileHeart className="size-3.5" aria-hidden />
        </span>
      </span>
      <p className="mt-3 font-semibold">No reports yet</p>
      <p className="mt-1 max-w-xs text-small text-muted-foreground">
        {hasVisit
          ? "Your report will appear here as soon as your doctor publishes it."
          : "After your first check-up, your report and prescription will be kept here."}
      </p>
    </div>
  );
}

function TrustStrip() {
  const facts = [
    { icon: ShieldCheck, label: "Registered nurses" },
    { icon: Video, label: "A Nivar doctor on video" },
    { icon: FileHeart, label: `Report ${SITE.report.checkup}` },
  ];
  return (
    <ul className="grid gap-x-4 gap-y-2.5 rounded-2xl border border-border bg-card px-4 py-4 sm:grid-cols-3">
      {facts.map((fact) => (
        <li key={fact.label} className="flex items-center gap-2.5 text-small text-foreground-2">
          <fact.icon className="size-4 shrink-0 text-primary" aria-hidden />
          {fact.label}
        </li>
      ))}
    </ul>
  );
}
