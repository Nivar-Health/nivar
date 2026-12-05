"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { MotionConfig, motion } from "motion/react";
import {
  ArrowRight,
  Banknote,
  Bell,
  CalendarDays,
  ChevronRight,
  Clock,
  FileHeart,
  QrCode,
  ShieldCheck,
  Stethoscope,
  TestTubeDiagonal,
  Upload,
  Video,
} from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { CAMP_STATUS_LABELS, type PatientCampRegistrationDto } from "@/lib/camp-types";
import { campPilotMode } from "@/lib/features";
import { ACTIVE_STATUSES, STATUS_META, checksLabel, dayLabel, firstName, formatDate, formatDateLong, formatINR, slotLabel } from "@/lib/format";
import { SITE } from "@/lib/site-facts";
import { useSocketEvent } from "@/lib/socket";
import { populated, type Booking, type Catalog } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ShaderBackdrop } from "@/components/shader-backdrop";
import {
  ErrorState,
  IndiaTimeNote,
  PersonAvatar,
  SectionTitle,
  Surface,
  Unbroken,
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
  const [campPasses, setCampPasses] = useState<PatientCampRegistrationDto[]>([]);
  const [campPassesLoaded, setCampPassesLoaded] = useState(false);
  const [campNonce, setCampNonce] = useState(0);
  const [salarpuriaCbcLeft, setSalarpuriaCbcLeft] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<{ registrations: PatientCampRegistrationDto[] }>("/camp/my-registrations", { signal: controller.signal })
      .then((res) => {
        setCampPasses(Array.isArray(res.registrations) ? res.registrations : []);
      })
      .catch(() => {
        // Non-fatal: home page still works if camp API is offline
      })
      .finally(() => {
        if (!controller.signal.aborted) setCampPassesLoaded(true);
      });
    return () => controller.abort();
  }, [campNonce]);

  useEffect(() => {
    if (!campPilotMode) return;
    const controller = new AbortController();
    api
      .get<{ freeCbcRemaining?: number }>("/camp/salarpuria-sanctity", { signal: controller.signal, anonymous: true })
      .then((res) => {
        if (typeof res?.freeCbcRemaining === "number") setSalarpuriaCbcLeft(res.freeCbcRemaining);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useSocketEvent<{ booking: Booking }>("booking:updated", (p) => {
    if (p?.booking) upsert(p.booking);
  });

  useSocketEvent("camp:updated", () => {
    setCampNonce((n) => n + 1);
  });

  const activeCampPass = campPasses.find((r) => r.status !== "cancelled") ?? null;
  const campReports = campPasses.filter((r) => Boolean(r.latestReport));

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
  const totalReportsCount = reports.length + campReports.length;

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
      <h1 className="font-display text-xl leading-tight font-normal md:text-2xl">
        {name ? `${greeting()}, ` : ""}
        <span className="font-semibold">{name || "Welcome to Nivar"}</span>
      </h1>

      {/* Society Health Camp Pass OR Salarpuria Sanctity Pre-Reg Spotlight */}
      {activeCampPass ? (
        <div className="animate-fade-up">
          <CampPassHeroCard pass={activeCampPass} />
        </div>
      ) : campPilotMode && campPassesLoaded ? (
        <CampPreRegHeroCard cbcRemaining={salarpuriaCbcLeft} />
      ) : null}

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

      {campPilotMode ? (
        <HomeVisitsSoonCard />
      ) : (
        <div className="space-y-2.5">
          <BookCta compact={hasVisit} />
          <Link
            href="/book?mode=rx"
            className="flex items-center gap-3.5 rounded-2xl border border-border/70 bg-card px-4 py-3.5 transition-colors outline-none hover:border-primary/40 focus-ring"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-primary">
              <Upload className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-small font-semibold text-foreground">Have a doctor&apos;s prescription?</span>
              <span className="block text-sm text-muted-foreground">Upload photo for Injections, IV drips, Wound care or Blood tests</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </div>
      )}

      {reports[0] && <LastReadings booking={reports[0]} />}

      {!campPilotMode && (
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
      )}

      {!failed && (
        <section aria-labelledby="home-reports">
          <SectionTitle
            id="home-reports"
            action={
              totalReportsCount > 2 ? (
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
          ) : totalReportsCount === 0 ? (
            <EmptyReports hasVisit={hasVisit || Boolean(activeCampPass)} />
          ) : (
            <Surface className="divide-y divide-border overflow-hidden">
              {campReports.slice(0, 2).map((reg) => (
                <CampReportRow key={reg.id} registration={reg} />
              ))}
              {reports.slice(0, Math.max(0, 2 - campReports.length)).map((b) => (
                <ReportRow key={b.id} booking={b} catalog={catalog} />
              ))}
            </Surface>
          )}
        </section>
      )}

      {/* Reassurance for a first visit; someone with a report on file has already seen it kept. */}
      {!loading && totalReportsCount === 0 && <TrustStrip />}
    </div>
  );
}

function formatCampDateIst(iso: string | null | undefined): string {
  const clean = (iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return "";
  const d = new Date(`${clean}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return clean;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

function CampPassHeroCard({ pass }: { pass: PatientCampRegistrationDto }) {
  const reportReady = Boolean(pass.latestReport) && (pass.status === "report_ready" || pass.status === "completed");
  const ctaHref = reportReady ? `/app/camp/${pass.id}/report` : `/app/camp/${pass.id}`;
  const ctaLabel = reportReady ? "View Diagnostic Report" : "Open Digital Camp Pass & QR";
  const campDateText = !pass.dateTbd && pass.campDate ? formatCampDateIst(pass.campDate) : "";

  return (
    <Link
      href={ctaHref}
      className="theme-pine relative block overflow-hidden rounded-3xl bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_56%,#012B36_100%)] p-5 text-white shadow-soft outline-none focus-ring"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-mint-glow">
          <span className="live-dot size-1.5! text-trace" aria-hidden />
          {CAMP_STATUS_LABELS[pass.status]}
        </span>
        <span className="tabular font-mono text-sm font-semibold text-white/90">{pass.bookingCode}</span>
      </div>

      <p className="mt-3 font-display text-xl leading-tight font-semibold text-white">
        {pass.societyName} Health Camp
      </p>
      <p className="mt-1 text-small text-on-pine">{pass.statusDescription}</p>

      <div className="mt-3.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-medium text-white/90">
        {campDateText && (
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="size-3.5 text-trace" aria-hidden />
            {campDateText}
          </span>
        )}
        {pass.bookedSlot && (
          <span className="inline-flex items-center gap-1.5">
            <Clock className="size-3.5 text-trace" aria-hidden />
            {pass.bookedSlot.label} IST
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <Stethoscope className="size-3.5 text-trace" aria-hidden />
          {pass.wantsPreTestDoctorConsult
            ? "Pre-Test Doctor Consult"
            : pass.isVitalsOnly
              ? "Free 5-Parameter Vitals Only"
              : "Direct Vitals + Blood Draw"}
        </span>
      </div>

      <span className="mt-4 flex h-11 items-center justify-center gap-2 rounded-full bg-marigold px-5 text-small font-semibold text-ink">
        {reportReady ? <FileHeart className="size-4 shrink-0" aria-hidden /> : <QrCode className="size-4 shrink-0" aria-hidden />}
        {ctaLabel}
        <ArrowRight className="size-4 shrink-0" aria-hidden />
      </span>
    </Link>
  );
}

function CampPreRegHeroCard({ cbcRemaining }: { cbcRemaining: number | null }) {
  return (
    <div className="theme-pine relative overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_56%,#012B36_100%)] p-5 text-white shadow-soft sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-mint-glow">
          <span className="live-dot size-1.5! text-trace" aria-hidden />
          Sun, 6 Dec 2026 · 7 AM – 5 PM IST
        </span>
        <span className="tabular inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-xs font-semibold text-white">
          <TestTubeDiagonal className="size-3.5 text-trace" aria-hidden />
          {cbcRemaining !== null ? `${cbcRemaining}/100 Free CBC left` : "100 Free CBC (FCFS)"}
        </span>
      </div>

      <h2 className="mt-3.5 font-display text-2xl leading-tight font-semibold text-white">
        Salarpuria Sanctity Health Camp
      </h2>
      <p className="mt-1.5 text-small leading-relaxed text-on-pine">
        Free 5-parameter vitals (BP, SpO₂, instant sugar, weight &amp; height + BMI), Free ECG (worth ₹399), 100
        first-come free CBC blood tests, optional free doctor consult, and subsidized packages from ₹399 (tests from
        ₹79).
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Link
          href="/camp/salarpuria-sanctity"
          className={cn(TACTILE, "h-11 flex-1 bg-marigold px-5 text-ink hover:bg-marigold-hover")}
        >
          <span>Reserve Your Free Slot</span>
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </Link>
        <Link
          href="/camp"
          className="inline-flex h-11 items-center justify-center rounded-full border border-white/25 bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white/18 focus-ring"
        >
          All camps
        </Link>
      </div>
    </div>
  );
}

function HomeVisitsSoonCard() {
  return (
    <Link
      href="/book"
      className="flex items-center gap-3.5 rounded-2xl border border-border/80 bg-card px-4 py-4 transition-colors outline-none hover:border-primary/40 focus-ring"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-aqua text-primary">
        <Bell className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-small font-semibold text-foreground">Home Nurse Visits &amp; Smart ECG</span>
          <span className="rounded-full bg-aqua px-2 py-0.5 text-[11px] font-semibold text-primary">
            Launching Soon
          </span>
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          Join the Salarpuria Sanctity priority waitlist for ₹0 travel fee at launch
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function CampReportRow({ registration }: { registration: PatientCampRegistrationDto }) {
  return (
    <Link
      href={`/app/camp/${registration.id}/report`}
      className="flex items-center gap-3.5 px-4 py-3.5 transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted focus-ring focus-visible:-outline-offset-2"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/25 bg-aqua/65 text-primary">
        <FileHeart className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-1 text-small leading-snug font-semibold text-foreground">
          {registration.societyName} Health Camp Report
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          {registration.bookingCode}
          {registration.latestReport?.uploadedAt ? ` · ${formatDateLong(registration.latestReport.uploadedAt)}` : ""}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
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

function BookCta({ compact }: { compact: boolean }) {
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
      <p className="mt-1.5 text-sm text-primary-foreground/85">
        A registered Nivar nurse comes to your home, and a Nivar doctor joins on video when needed. Your report
        follows, {SITE.report.checkup}.
      </p>
      <Link href="/book" className={cn(TACTILE, "mt-4 h-11 bg-white text-foreground")}>
        <span>
          <Unbroken>Book a check-up</Unbroken>
        </span>
        <ArrowRight className="size-4 shrink-0" aria-hidden />
      </Link>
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
