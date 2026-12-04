"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  ArrowUp,
  BadgeCheck,
  Banknote,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleX,
  Clock,
  Copy,
  CreditCard,
  Download,
  FileHeart,
  FilePenLine,
  Gauge,
  House,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Phone,
  Pill,
  RotateCcw,
  Share2,
  ShieldCheck,
  Star,
  UserRound,
  Video,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BookingStepper } from "@/components/booking-stepper";
import { LiveMap } from "@/components/live/live-map";
import { VideoCall } from "@/components/live/video-call";
import { etaMinutes, formatDistance, haversineKm } from "@/components/live/geo";
import { StatusBadge } from "@/components/status-badge";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { API_BASE, api, errorMessage, tokenStore } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import {
  CANCELLABLE_STATUSES,
  EARLIEST_VISIT,
  EXPRESS_SLOT,
  STATUS_META,
  checksLabel,
  dayLabel,
  firstName,
  formatDate,
  formatDateTime,
  formatDayParts,
  formatINR,
  relative,
  slotLabel,
  testName,
  todayISO,
} from "@/lib/format";
import { SITE } from "@/lib/site-facts";
import { useBooking, useNurseLocation, useSignalling, useSocketConnected } from "@/lib/socket";
import {
  populated,
  type Booking,
  type BookingStatus,
  type PaymentStatus,
  type RatingSubScores,
  type Slot,
  type SlotsResponse,
  type UserSummary,
  type Vitals,
} from "@/lib/types";
import { useStatusAutoScroll } from "@/lib/use-status-auto-scroll";
import { cn } from "@/lib/utils";
import {
  formatBpReadingsBreakdown,
  formatScalarReadingsBreakdown,
  getActiveReadingCount,
} from "@/lib/vitals-avg";
import { addDays } from "@/server/time";
import { saveDraftFromVisit } from "./book-wizard";
import { SHEET_BACKDROP, SHEET_POPUP, CheckoutDialog, chooseWithArrowKeys, useBackToClose } from "./checkout-dialog";
import {
  ErrorState,
  GENDER_LABEL,
  HelpCard,
  METHOD_LABEL,
  PersonAvatar,
  RELATION_LABEL,
  SectionTitle,
  DateLeaf,
  Surface,
  Unbroken,
  bookAgainHref,
  bookingTitle,
  serviceIcon,
  useCatalog,
} from "./shared";
import { VitalsSection } from "./vitals-section";

/** Before the nurse is at the door the journey is the news; after that it is a record, kept in the details. */
const JOURNEY_UP_FRONT: BookingStatus[] = ["pending_payment", "confirmed", "assigned", "en_route"];
/** Statuses where something on this page changes by itself, so a lost connection matters. */
const LIVE_STATUSES: BookingStatus[] = ["assigned", "en_route", "arrived", "testing", "consult", "reporting"];
/** Statuses where the patient may reschedule their visit slot. */
const RESCHEDULABLE_STATUSES: BookingStatus[] = ["confirmed", "assigned"];
/** A nurse position older than this is shown as the last known place, not as live. */
const STALE_LOCATION_MS = 2 * 60_000;

interface ShareLinkPayload {
  token: string;
  sharePath: string;
  shareUrl: string;
  whatsappUrl: string | null;
  copyMessage: string;
  expiresAt: string;
  verificationHint: string;
}

/** Downloads an authenticated `/api/files/[id]` PDF using a freshly refreshed Supabase Bearer token. */
async function downloadSignedPdf(fileId: string, filename: string) {
  let token = tokenStore.get();
  try {
    const { data } = await getSupabase().auth.getSession();
    if (data.session?.access_token) token = data.session.access_token;
  } catch {
    // Fall back to cached tokenStore value if session lookup fails
  }
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) {
    throw new Error("Couldn't download the signed PDF right now.");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Current time, re-rendered every `intervalMs`, for labels such as "updated 2 minutes ago". */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** True once the live connection has been down for a few seconds (a blip is not worth a word). */
function useConnectionLost(): boolean {
  const connected = useSocketConnected();
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (connected) return;
    const id = window.setTimeout(() => setLost(true), 5000);
    return () => {
      window.clearTimeout(id);
      setLost(false);
    };
  }, [connected]);
  return lost && !connected;
}

/** Phones drop live connections in the background: fetch the visit again when it is looked at or back online. */
function useCatchUp(reload: () => void) {
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", reload);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", reload);
    };
  }, [reload]);
}

/** "today", "tomorrow" or "on Mon, 16 Nov", to end a sentence about the visit's day. */
function dayInSentence(date: string): string {
  const today = todayISO();
  if (date === today) return "today";
  if (date === addDays(today, 1)) return "tomorrow";
  return `on ${formatDate(date)}`;
}

/** "Today, 9:00 - 10:00 AM" or "Today, Earliest available". */
function whenLabel(booking: Booking): string {
  return `${dayLabel(booking.scheduledDate)}, ${booking.slot === EXPRESS_SLOT ? EARLIEST_VISIT.label : slotLabel(booking.slot)}`;
}

function isPayAtVisit(booking: Booking): boolean {
  return booking.paymentMode === "pay_at_visit" || booking.payment?.mode === "pay_at_visit";
}

const PAYMENT_WORD: Record<PaymentStatus, string> = {
  paid: "Paid",
  pending: "Not paid yet",
  refunded: "Refunded",
};

// Text sizes for this page: facts and instructions at 15px, meta at 14px, nothing smaller.
const BODY = "text-small leading-relaxed text-foreground-2";
const META = "text-sm text-muted-foreground";
const MAIN_ACTION = "h-11 w-full rounded-full text-small font-semibold";

const PATIENT_SCROLL_TRIGGER_STATUSES: BookingStatus[] = [
  "en_route",
  "arrived",
  "testing",
  "consult",
  "reporting",
  "completed",
];

const PATIENT_STAGE_JUMP_LABELS: Partial<Record<BookingStatus, string>> = {
  en_route: "Nurse is on the way — jump to live map",
  arrived: "Your nurse has arrived — view update",
  testing: "Tests started — jump to live readings",
  consult: "Doctor video call is live — jump to join",
  reporting: "Doctor is preparing your report",
  completed: "Your medical report is ready — view now",
};

/** Formats "avg of 3: 138/88, 134/84, 132/82" -> "Avg of 3 readings (138/88 · 134/84 · 132/82)". */
function formatReadingsPill(count: number, rawBreakdown: string): string {
  const colonIdx = rawBreakdown.indexOf(":");
  const valuesPart = colonIdx >= 0 ? rawBreakdown.slice(colonIdx + 1).trim() : rawBreakdown;
  const dotted = valuesPart.split(/\s*,\s*/).join(" · ");
  return `Avg of ${count} readings (${dotted})`;
}

/** Shows averaged BP & multi-reading provenance pills whenever 2-3 bedside readings were averaged. */
function AveragedVitalsProvenance({ vitals }: { vitals?: Vitals | null }) {
  if (!vitals) return null;

  const bpCount = getActiveReadingCount(vitals, "bp");
  const bpBreakdown = bpCount > 1 ? formatBpReadingsBreakdown(vitals) : null;

  const scalarPills: { key: string; label: string; value: string; pill: string }[] = [];
  const scalarDefs: {
    key: "heartRate" | "spo2" | "sugar" | "temperatureF" | "respiratoryRate";
    label: string;
    unit: string;
    decimals?: 0 | 1;
  }[] = [
    { key: "heartRate", label: "Heart rate", unit: " bpm" },
    { key: "spo2", label: "SpO2", unit: "%" },
    { key: "sugar", label: "Blood sugar", unit: " mg/dL" },
    { key: "temperatureF", label: "Temperature", unit: " °F", decimals: 1 },
    { key: "respiratoryRate", label: "Resp. rate", unit: " /min" },
  ];

  for (const d of scalarDefs) {
    const count = getActiveReadingCount(vitals, d.key);
    if (count <= 1) continue;
    const raw = formatScalarReadingsBreakdown(vitals.readings?.[d.key], { decimals: d.decimals });
    const avgVal = vitals[d.key];
    if (!raw || avgVal == null) continue;
    scalarPills.push({
      key: d.key,
      label: d.label,
      value: `${d.decimals === 1 ? avgVal.toFixed(1) : Math.round(avgVal)}${d.unit}`,
      pill: formatReadingsPill(count, raw),
    });
  }

  if (!bpBreakdown && scalarPills.length === 0) return null;

  return (
    <Surface className="border-primary/25 bg-accent/35 p-3.5 sm:p-4">
      <div className="flex flex-col gap-2">
        {bpBreakdown && vitals.bpSystolic != null && vitals.bpDiastolic != null && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-small font-semibold text-foreground">
              <Gauge className="size-4 shrink-0 text-primary" aria-hidden />
              <span>
                BP{" "}
                <span className="tabular font-bold">
                  {vitals.bpSystolic}/{vitals.bpDiastolic} mmHg
                </span>
              </span>
            </span>
            <span className="tabular inline-flex items-center rounded-full bg-card px-3 py-1 text-xs font-semibold text-primary ring-1 ring-primary/25 ring-inset">
              {formatReadingsPill(bpCount, bpBreakdown)}
            </span>
          </div>
        )}

        {scalarPills.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {scalarPills.map((item) => (
              <span
                key={item.key}
                className="tabular inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1 text-xs font-medium text-foreground ring-1 ring-border ring-inset"
              >
                <span className="font-semibold">
                  {item.label} {item.value}
                </span>
                <span className="text-muted-foreground">· {item.pill}</span>
              </span>
            ))}
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Multiple bedside readings were automatically averaged per clinical guidelines for accuracy.
        </p>
      </div>
    </Surface>
  );
}

export function BookingDetail({ id }: { id: string }) {
  const { booking, setBooking, loading, error, errorStatus, reload } = useBooking(id);
  const { catalog } = useCatalog();
  const lost = useConnectionLost();
  const [highlightStage, setHighlightStage] = useState<BookingStatus | null>(null);
  const [consultOffScreen, setConsultOffScreen] = useState(false);
  const highlightTimer = useRef<number | null>(null);
  useCatchUp(reload);

  useEffect(
    () => () => {
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    },
    [],
  );

  const resolvePatientStageTarget = useCallback((next: BookingStatus): HTMLElement | string | null => {
    if (next === "consult") return document.querySelector<HTMLElement>("#stage-consult") ?? "#status-stage-anchor";
    if (next === "en_route") return document.querySelector<HTMLElement>("#stage-en-route") ?? "#status-stage-anchor";
    if (next === "testing") {
      const vitalsEl = document.querySelector<HTMLElement>("#stage-vitals");
      if (vitalsEl && vitalsEl.offsetHeight > 0) return vitalsEl;
      return "#status-stage-anchor";
    }
    if (next === "completed") return document.querySelector<HTMLElement>("#stage-report") ?? "#status-stage-anchor";
    if (next === "reporting") return document.querySelector<HTMLElement>("#stage-reporting") ?? "#status-stage-anchor";
    return "#status-stage-anchor";
  }, []);

  const flashStageHighlight = useCallback((next: BookingStatus) => {
    setHighlightStage(next);
    if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlightStage(null), 1600);
  }, []);

  const { jumpPrompt, scrollToTarget, dismissPrompt } = useStatusAutoScroll(booking?.status, {
    triggerStatuses: PATIENT_SCROLL_TRIGGER_STATUSES,
    resolveTarget: resolvePatientStageTarget,
    onBeforeScroll: flashStageHighlight,
    block: "start",
    guardTyping: true,
    labels: PATIENT_STAGE_JUMP_LABELS,
  });

  // Watch #stage-consult during active video consult so seniors/families scrolled down always have a 1-tap jump pill.
  const activeStatus = booking?.status;
  useEffect(() => {
    if (activeStatus !== "consult" || typeof IntersectionObserver === "undefined") return;
    const el = document.querySelector<HTMLElement>("#stage-consult");
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setConsultOffScreen(!entry.isIntersecting);
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeStatus]);

  const scrollToConsultCard = useCallback(() => {
    const el = document.querySelector<HTMLElement>("#stage-consult");
    if (!el) return;
    const reduce =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, []);

  if (loading) return <DetailSkeleton />;
  if (!booking) {
    const gone = errorStatus === 404 || errorStatus === 403;
    return (
      <div className="pt-2">
        <BackLink />
        <ErrorState
          className="mt-4"
          title={errorStatus === 404 ? "Booking not found" : errorStatus === 403 ? "This booking isn't yours" : "Couldn't load this booking"}
          message={gone ? "Check the link, or open it from My bookings." : error}
          onRetry={gone ? undefined : reload}
        />
        {gone && (
          <Link href="/app/bookings" className={cn(buttonVariants({ variant: "outline" }), "mt-4 h-11 w-full rounded-full text-small font-semibold")}>
            Go to My bookings
          </Link>
        )}
      </div>
    );
  }

  const nurse = populated(booking.nurse);
  const doctor = populated(booking.doctor);
  const status = booking.status;
  const showVitals = ["arrived", "testing", "consult", "reporting", "completed"].includes(status);
  const showTeamStrip = Boolean(nurse || doctor) && !["assigned", "en_route", "cancelled"].includes(status);
  const journeyUpFront = JOURNEY_UP_FRONT.includes(status);
  const past = status === "completed" || status === "cancelled";
  const payAtVisit = isPayAtVisit(booking);
  const canReschedule = RESCHEDULABLE_STATUSES.includes(status);
  const showConsultFloatingPill = status === "consult" && consultOffScreen && !jumpPrompt;

  return (
    <div className="space-y-5 pb-4">
      {/* Floating jump pill if status changed while typing/focused OR patient scrolled away from active video consult */}
      {jumpPrompt ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-18 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-fade-up items-center gap-2 rounded-full bg-primary py-1.5 pr-2 pl-4 text-sm font-semibold text-white"
        >
          <span className="live-dot size-2 shrink-0 text-trace" aria-hidden />
          <button
            type="button"
            onClick={scrollToTarget}
            className="inline-flex min-w-0 items-center gap-1.5 text-left text-white outline-none focus-ring"
          >
            <span className="truncate">{jumpPrompt.label}</span>
            <ArrowUp className="size-4 shrink-0" aria-hidden />
          </button>
          <button
            type="button"
            onClick={dismissPrompt}
            aria-label="Dismiss jump banner"
            className="grid size-8 shrink-0 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white outline-none focus-ring"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : showConsultFloatingPill ? (
        <div className="fixed top-18 left-1/2 z-40 -translate-x-1/2 animate-fade-up">
          <button
            type="button"
            onClick={scrollToConsultCard}
            className="inline-flex h-11 max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover outline-none focus-ring"
          >
            <span className="live-dot size-2 shrink-0 text-trace" aria-hidden />
            <Video className="size-4 shrink-0" aria-hidden />
            <span className="truncate">Video consult is live · Jump to call</span>
            <ArrowUp className="size-4 shrink-0" aria-hidden />
          </button>
        </div>
      ) : null}

      <div>
        <BackLink past={past} />
        <header className="mt-3 flex items-start gap-3.5">
          <DateLeaf date={booking.scheduledDate} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <span className="tabular shrink-0 font-mono text-sm font-semibold tracking-wider whitespace-nowrap text-muted-foreground">{booking.code}</span>
              <span className="flex flex-wrap items-center justify-end gap-2">
                {lost && LIVE_STATUSES.includes(status) && (
                  <span role="status" className="inline-flex h-7 items-center gap-1.5 rounded-full bg-warning-bg px-2.5 text-sm font-medium text-warning-ink">
                    <WifiOff className="size-3.5" aria-hidden /> Reconnecting…
                  </span>
                )}
                {payAtVisit && status !== "cancelled" && (
                  <span
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-caption font-semibold ring-1 ring-inset",
                      booking.payment.status === "paid"
                        ? "bg-success-bg text-success ring-success/25"
                        : "bg-warning-bg text-warning-ink ring-warning/25",
                    )}
                  >
                    <Banknote className="size-3.5 shrink-0" aria-hidden />
                    {booking.payment.status === "paid" ? "Pay at Visit · Paid" : "Pay at Visit · Pending"}
                  </span>
                )}
                <StatusBadge status={status} audience="patient" className="h-7 px-3 text-sm" />
              </span>
            </div>
            <h1 className="mt-1.5 font-display text-xl leading-tight md:text-3xl">
              <Unbroken>{bookingTitle(booking, catalog)}</Unbroken>
            </h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-foreground-2">
              <span className="tabular inline-flex items-center gap-1.5">
                {booking.slot === EXPRESS_SLOT ? (
                  <Clock className="size-4 shrink-0" aria-hidden />
                ) : (
                  <CalendarDays className="size-4 shrink-0" aria-hidden />
                )}
                {whenLabel(booking)}
              </span>
              {booking.patient.relation !== "self" && (
                <span className="inline-flex items-center gap-1.5">
                  <UserRound className="size-4 shrink-0" aria-hidden />
                  For {booking.patient.name}
                </span>
              )}
            </p>
          </div>
        </header>
      </div>

      <div
        id="status-stage-anchor"
        className={cn(
          "scroll-mt-20 rounded-2xl transition-shadow duration-300",
          highlightStage &&
            highlightStage !== "testing" &&
            "ring-2 ring-primary/40 ring-offset-2 ring-offset-background",
        )}
      >
        <StatusPanel booking={booking} setBooking={setBooking} reload={reload} />
      </div>

      {showVitals && (
        <div
          id="stage-vitals"
          className={cn(
            "scroll-mt-20 space-y-2.5 rounded-2xl transition-shadow duration-300",
            highlightStage === "testing" && "ring-2 ring-primary/40 ring-offset-4 ring-offset-background",
          )}
        >
          <VitalsSection booking={booking} />
          <AveragedVitalsProvenance vitals={booking.vitals} />
        </div>
      )}

      {showTeamStrip && <TeamStrip nurse={nurse} doctor={doctor} />}

      {journeyUpFront && (
        <Surface className="p-4 sm:p-5">
          <SectionTitle>Visit journey</SectionTitle>
          <BookingStepper booking={booking} orientation="vertical" audience="patient" />
        </Surface>
      )}

      <DetailsAccordion booking={booking} withTimeline={!journeyUpFront} />

      {(canReschedule || CANCELLABLE_STATUSES.includes(status)) && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {canReschedule && <RescheduleBooking booking={booking} setBooking={setBooking} />}
          {CANCELLABLE_STATUSES.includes(status) && <CancelBooking booking={booking} setBooking={setBooking} />}
        </div>
      )}

      <section aria-labelledby="visit-help" className="pt-2">
        <SectionTitle id="visit-help">Need help with this visit?</SectionTitle>
        <HelpCard about={`my booking ${booking.code}`} />
      </section>
    </div>
  );
}

function BackLink({ past = false }: { past?: boolean }) {
  return (
    <Link
      href={past ? "/app/bookings?tab=past" : "/app/bookings"}
      className="-ml-2 inline-flex h-11 items-center gap-1 rounded-full pr-3 pl-2 text-small font-medium text-foreground-2 transition-colors outline-none hover:bg-muted hover:text-foreground focus-ring"
    >
      <ChevronLeft className="size-4" aria-hidden /> My bookings
    </Link>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <Skeleton className="h-6 w-28 rounded-full" />
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
      <Skeleton className="h-52 rounded-2xl" />
      <Skeleton className="h-72 rounded-2xl" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// One panel for the status: what is happening now, who, and the one thing to do
// ---------------------------------------------------------------------------

function StatusPanel({
  booking,
  setBooking,
  reload,
}: {
  booking: Booking;
  setBooking: (b: Booking) => void;
  reload: () => void;
}) {
  const nurse = populated(booking.nurse);
  const doctor = populated(booking.doctor);
  const nurseName = firstName(nurse?.name) || "Your nurse";
  switch (booking.status) {
    case "pending_payment":
      return <PendingPaymentPanel booking={booking} setBooking={setBooking} reload={reload} />;
    case "confirmed":
      return <ConfirmedPanel booking={booking} />;
    case "assigned":
      return <AssignedPanel booking={booking} nurse={nurse} doctor={doctor} />;
    case "en_route":
      return <EnRoutePanel booking={booking} nurse={nurse} />;
    case "arrived":
      return (
        <HeroCard
          icon={House}
          title={`${nurseName} has arrived`}
          body={`${nurseName} is setting up. Your readings will appear below as they are taken.`}
        />
      );
    case "testing":
      return (
        <HeroCard
          icon={STATUS_META.testing.icon}
          tone="primary"
          live
          title="Tests in progress"
          body={`${nurseName} is taking your readings. ${doctor ? `${doctor.name} can see them as they come in.` : "Your doctor will review them."}`}
        />
      );
    case "consult":
      return <ConsultPanel booking={booking} doctor={doctor} />;
    case "reporting":
      return <ReportingPanel doctor={doctor} />;
    case "completed":
      return <CompletedPanel booking={booking} setBooking={setBooking} doctor={doctor} />;
    case "cancelled":
      return <CancelledPanel booking={booking} />;
  }
}

const TONES = {
  primary: "bg-primary text-primary-foreground",
  outline: "border border-border bg-card text-foreground",
} as const;

function HeroCard({
  icon: Icon,
  title,
  body,
  tone = "outline",
  live,
  children,
  className,
}: {
  icon: typeof House;
  title: string;
  body?: React.ReactNode;
  tone?: keyof typeof TONES;
  live?: boolean;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <Surface className={cn("animate-fade-up overflow-hidden p-4 sm:p-5", className)}>
      <div className="flex items-start gap-3.5">
        <span className={cn("relative grid size-11 shrink-0 place-items-center rounded-2xl", TONES[tone])}>
          {live && <LiveDot />}
          <Icon className="relative size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base leading-snug font-semibold">{title}</p>
          {body && <p className={cn("mt-1", BODY)}>{body}</p>}
        </div>
      </div>
      {children}
    </Surface>
  );
}

function LiveDot() {
  return (
    <span aria-hidden className="absolute -top-0.5 -right-0.5 z-10 flex rounded-full ring-2 ring-card">
      <span className="live-dot size-2.5 text-signal" />
    </span>
  );
}

function PendingPaymentPanel({
  booking,
  setBooking,
  reload,
}: {
  booking: Booking;
  setBooking: (b: Booking) => void;
  reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const now = useNow(15_000);
  const expired = Boolean(booking.paymentExpiresAt && Date.parse(booking.paymentExpiresAt) < now);
  return (
    <Surface className="animate-fade-up overflow-hidden p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground">
          <CreditCard className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">
            {expired ? "Slot hold expired" : "Complete payment to confirm"}
          </p>
          <p className={cn("mt-1", BODY)}>
            {expired
              ? "Your 15-minute checkout hold has ended. Book a fresh slot to confirm a nurse visit."
              : "Your slot is held for 15 minutes. Complete payment now and we will assign a nurse and doctor right away."}
          </p>
        </div>
      </div>
      {expired ? (
        <Link href="/book" className={cn(buttonVariants(), "mt-4", MAIN_ACTION)}>
          Pick a new slot
        </Link>
      ) : (
        <Button onClick={() => setOpen(true)} className={cn("mt-4", MAIN_ACTION)}>
          Complete payment <span className="tabular">{formatINR(booking.amount)}</span>
        </Button>
      )}
      <CheckoutDialog
        booking={booking}
        open={open}
        onOpenChange={setOpen}
        phone={user?.phone}
        onExpired={() => reload()}
        onPaid={(next) => {
          setBooking(next);
          setOpen(false);
          toast.success("Payment successful", { description: `${next.code} is confirmed.` });
        }}
      />
    </Surface>
  );
}

function ConfirmedPanel({ booking }: { booking: Booking }) {
  const express = booking.slot === EXPRESS_SLOT;
  const today = booking.scheduledDate === todayISO();
  const payAtVisit = isPayAtVisit(booking);
  const paid = booking.payment.status === "paid";

  return (
    <Surface className="animate-fade-up overflow-hidden">
      <div className="relative flex flex-col items-center px-5 pt-7 pb-6 text-center">
        <div className="relative flex items-center" aria-hidden>
          <span className="relative z-10 grid size-14 place-items-center rounded-full border border-border bg-card ring-4 ring-card">
            {today && <span className="absolute inset-0 rounded-full bg-primary/10 animate-pulse-ring" />}
            <UserRound className="size-6 text-foreground" />
          </span>
          <span className="relative -ml-3 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground ring-4 ring-card">
            {today ? <LoaderCircle className="size-6 animate-spin [animation-duration:1.6s]" /> : <CalendarCheck className="size-6" />}
          </span>
          <span className="relative z-10 -ml-3 grid size-14 place-items-center rounded-full border border-border bg-card ring-4 ring-card">
            {today && <span className="absolute inset-0 rounded-full bg-primary/10 animate-pulse-ring [animation-delay:0.6s]" />}
            <ShieldCheck className="size-6 text-foreground" />
          </span>
        </div>
        <p className="relative mt-4 text-base font-semibold">Booking confirmed. We are assigning your nurse and doctor.</p>
        <p className={cn("relative mt-1 max-w-sm", BODY)}>
          {express
            ? `${EARLIEST_VISIT.title}: you get the next available nurse. You will see who is coming here.`
            : "You will see your nurse's and doctor's names here once they are assigned. You do not need to keep this page open."}
        </p>
        {payAtVisit && !paid ? (
          <span className="relative mt-4 inline-flex min-h-8 items-center gap-2 rounded-2xl bg-warning-bg px-3.5 py-1 text-left text-sm font-semibold text-balance text-warning-ink ring-1 ring-warning/25 ring-inset">
            <Banknote className="size-4 shrink-0" aria-hidden />
            {/* One text run: as separate flex items the three parts each wrapped on their own on a phone. */}
            <span>
              Pay at Visit · <span className="tabular">{formatINR(booking.amount)}</span> due on arrival (UPI QR / Cash)
            </span>
          </span>
        ) : (
          <span className="relative mt-4 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-background px-3 py-1 text-sm font-medium text-foreground ring-1 ring-border ring-inset">
            <BadgeCheck className="size-4 text-success" aria-hidden />
            <span className="tabular">{formatINR(booking.amount)}</span> paid via {METHOD_LABEL[booking.payment.method ?? "upi"]}
          </span>
        )}
      </div>
    </Surface>
  );
}

/** A labelled call button, 44px tall: a phone icon alone is easy to miss and hard to hit. */
function CallButton({ phone, name, primary = false }: { phone: string; name: string; primary?: boolean }) {
  return (
    <a
      href={`tel:+91${phone}`}
      aria-label={`Call ${name}`}
      className={cn(
        buttonVariants({ variant: primary ? "default" : "outline" }),
        "h-11 shrink-0 rounded-full px-4 text-small font-semibold",
      )}
    >
      <Phone aria-hidden /> Call
    </a>
  );
}

function StaffCard({ person, kind }: { person: UserSummary; kind: "nurse" | "doctor" }) {
  const years = person.yearsExperience ? `${person.yearsExperience} years' experience` : null;
  const meta = kind === "doctor" ? [person.specialization, years] : [years];
  return (
    <div className="flex items-start gap-3.5 rounded-2xl border border-border bg-background p-3.5">
      <PersonAvatar name={person.name} tone={kind === "nurse" ? "ink" : "outline"} size="md" />
      <div className="min-w-0 flex-1">
        <p className={META}>{kind === "nurse" ? "Your nurse" : "Your doctor"}</p>
        <p className="mt-0.5 text-base leading-snug font-semibold break-words">{person.name}</p>
        {person.qualifications && <p className={BODY}>{person.qualifications}</p>}
        {meta.some(Boolean) && <p className={cn("mt-0.5", META)}>{meta.filter(Boolean).join(" · ")}</p>}
        {kind === "doctor" && person.registrationNo && (
          <p className={cn("tabular mt-0.5", META)}>
            Reg. No. {person.registrationNo}
            {person.councilName ? ` · ${person.councilName}` : ""}
          </p>
        )}
      </div>
      {kind === "nurse" && person.phone && <CallButton phone={person.phone} name={person.name} />}
    </div>
  );
}

function AssignedPanel({
  booking,
  nurse,
  doctor,
}: {
  booking: Booking;
  nurse: UserSummary | null;
  doctor: UserSummary | null;
}) {
  const express = booking.slot === EXPRESS_SLOT;
  const first = firstName(nurse?.name);
  const who = first || "Your nurse";
  const whoLater = first || "your nurse";
  return (
    <Surface className="animate-fade-up p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-border bg-card text-foreground">
          <BadgeCheck className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">Your care team is ready</p>
          <p className={cn("mt-1", BODY)}>
            {express
              ? `${who} is your nurse for the visit today.`
              : `${who} will come to your home for the ${slotLabel(booking.slot)} visit ${dayInSentence(booking.scheduledDate)}.`}{" "}
            You can follow the trip here once {whoLater} is on the way.
          </p>
        </div>
      </div>
      <div className="mt-4 grid gap-2.5">
        {nurse && <StaffCard person={nurse} kind="nurse" />}
        {doctor && <StaffCard person={doctor} kind="doctor" />}
      </div>
    </Surface>
  );
}

function EnRoutePanel({ booking, nurse }: { booking: Booking; nurse: UserSummary | null }) {
  const live = useNurseLocation(booking.id, booking.nurseLocation);
  const now = useNow(30_000);
  const home = { lat: booking.address.lat, lng: booking.address.lng, label: booking.address.label || "Home" };
  const km = live ? haversineKm(live, home) : null;
  const first = firstName(nurse?.name);
  const name = first || "Your nurse";
  const near = km !== null && km < 0.08;
  const at = live?.at ? Date.parse(live.at) : NaN;
  const stale = Number.isFinite(at) && now - at > STALE_LOCATION_MS;
  const staleMinutes = Math.max(1, Math.round((now - at) / 60_000));

  let title: string;
  let line: React.ReactNode;
  if (km === null) {
    title = `${name} is on the way`;
    line = `Getting ${first ? `${first}'s` : "your nurse's"} location…`;
  } else if (stale) {
    title = `${name} is on the way`;
    line = (
      <span className="inline-flex items-start gap-1.5 text-warning-ink">
        <CircleAlert className="mt-1 size-4 shrink-0" aria-hidden />
        <span>
          Last location {staleMinutes} min ago. It will update when the nurse&apos;s phone is back online.
        </span>
      </span>
    );
  } else if (near) {
    title = `${name} is at your door`;
    line = "Please open the door.";
  } else {
    title = `Arriving in about ${etaMinutes(km)} min`;
    line = `${name} is ${formatDistance(km)} away${live?.at ? ` · updated ${relative(live.at)}` : ""}`;
  }

  return (
    <div id="stage-en-route" className="scroll-mt-20">
      <Surface className="animate-fade-up overflow-hidden">
        <div className="flex items-center gap-3 px-4 pt-4 pb-3 sm:px-5">
          <span className="relative grid size-11 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground">
            {!stale && <LiveDot />}
            <STATUS_META.en_route.icon className="relative size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1" aria-live="polite">
            <p className="tabular text-base font-semibold">{title}</p>
            <p className={cn("tabular", BODY)}>{line}</p>
          </div>
        </div>
        <LiveMap
          home={home}
          nurse={live}
          nurseName={nurse?.name}
          height={280}
          showEta={false}
          touchScrollsPage
          className="mx-0 rounded-none border-x-0"
        />
        {nurse && (
          <div className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
            <PersonAvatar name={nurse.name} tone="ink" size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-small font-semibold">{nurse.name}</p>
              <p className={cn("truncate", META)}>{nurse.qualifications || "Registered nurse"}</p>
            </div>
            {nurse.phone && <CallButton phone={nurse.phone} name={nurse.name} primary />}
          </div>
        )}
      </Surface>
    </div>
  );
}

function ConsultPanel({ booking, doctor }: { booking: Booking; doctor: UserSummary | null }) {
  const [inCall, setInCall] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const signalling = useSignalling();
  const { user } = useAuth();
  const docName = doctor?.name ?? "Your doctor";
  const overlayRef = useRef<HTMLDivElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  const joinRef = useRef<HTMLButtonElement>(null);

  const showCall = inCall && booking.status === "consult" && Boolean(signalling);

  const leave = () => {
    setConfirmLeave(false);
    setInCall(false);
    joinRef.current?.focus();
  };

  useBackToClose(showCall, () => {
    setConfirmLeave(true);
    return false;
  });

  useEffect(() => {
    if (!showCall) return;
    overlayRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [showCall]);

  useEffect(() => {
    if (confirmLeave) stayRef.current?.focus();
  }, [confirmLeave]);

  return (
    <>
      <div id="stage-consult" className="relative scroll-mt-20 animate-fade-up overflow-hidden rounded-2xl bg-primary p-5 text-primary-foreground">
        <div className="relative">
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-white/12 px-2.5 text-sm font-medium">
            <span className="live-dot size-1.5 text-trace" aria-hidden /> Doctor is ready
          </span>
          <div className="mt-4 flex items-center gap-3.5">
            <PersonAvatar name={doctor?.name} tone="outline" size="lg" className="border-0 ring-white/20" />
            <div className="min-w-0">
              <p className="font-display text-xl leading-tight font-medium">{docName}</p>
              <p className="text-small text-primary-foreground/80">
                {[doctor?.qualifications, doctor?.specialization].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>
          <p className="mt-3 text-small leading-relaxed text-primary-foreground/85">
            Your readings are with the doctor. Join the video call to discuss them. Your nurse stays with you.
          </p>
          <Button
            ref={joinRef}
            onClick={() => setInCall(true)}
            disabled={!signalling}
            className="mt-5 h-auto min-h-11 w-full rounded-full bg-white px-4 py-2.5 text-small leading-snug font-semibold whitespace-normal text-foreground hover:bg-white/90 sm:min-h-11"
          >
            <Video className="size-5" aria-hidden /> Join video call with {doctor ? `Dr. ${firstName(doctor.name)}` : "your doctor"}
          </Button>
        </div>
      </div>

      {showCall && (
        <div
          ref={overlayRef}
          role="dialog"
          aria-modal="true"
          aria-label={`Video call with ${docName}`}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            setConfirmLeave((open) => !open);
          }}
          className="fixed inset-x-0 top-0 z-[60] flex h-dvh flex-col bg-[#0a0a0a] pb-safe outline-none sm:p-6"
        >
          <div className="mx-auto flex h-full w-full max-w-5xl flex-col">
            <div className="px-4 py-3 text-white sm:px-0 sm:pt-0">
              <p className="truncate text-small font-semibold">{docName}</p>
              <p className="text-sm text-white/70">{booking.code} · Private video call</p>
            </div>
            {confirmLeave && (
              <div role="alertdialog" aria-label="Leave the video call?" className="mx-4 mb-3 flex flex-wrap items-center gap-2.5 rounded-2xl bg-white/10 p-3 text-white sm:mx-0">
                <p className="min-w-0 flex-1 basis-40 text-small font-semibold">Leave the video call?</p>
                <button
                  ref={stayRef}
                  type="button"
                  onClick={() => setConfirmLeave(false)}
                  className="h-11 rounded-full bg-white px-5 text-small font-semibold text-foreground outline-none focus-ring [--ring:var(--ring-on-dark)]"
                >
                  Stay
                </button>
                <button
                  type="button"
                  onClick={leave}
                  className="h-11 rounded-full bg-white/10 px-5 text-small font-semibold text-white outline-none hover:bg-white/15 focus-ring [--ring:var(--ring-on-dark)]"
                >
                  Leave call
                </button>
              </div>
            )}
            <VideoCall
              signalling={signalling!}
              bookingId={booking.id}
              self={{ name: user?.name || booking.patient.name, role: "customer" }}
              onLeave={leave}
              className="h-full min-h-0 flex-1 rounded-none sm:rounded-2xl"
            />
          </div>
        </div>
      )}
    </>
  );
}

function ReportingPanel({ doctor }: { doctor: UserSummary | null }) {
  return (
    <div id="stage-reporting" className="scroll-mt-20">
      <Surface className="animate-fade-up overflow-hidden">
        <div className="flex items-start gap-3.5 p-4 sm:p-5">
          <span className="relative grid size-11 shrink-0 place-items-center rounded-2xl border border-border bg-card text-foreground">
            <LiveDot />
            <FilePenLine className="relative size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold">{doctor?.name ?? "Your doctor"} is writing your report</p>
            <p className={cn("mt-1", BODY)}>
              Your diagnosis, prescription and advice will appear here as soon as the doctor publishes the report.
            </p>
          </div>
        </div>
        <div className="space-y-2 border-t border-border px-4 py-4 sm:px-5" aria-hidden>
          {["w-3/4", "w-full", "w-5/6", "w-2/5"].map((w, i) => (
            <div key={w} className={cn("h-2.5 animate-pulse rounded-full bg-muted", w)} style={{ animationDelay: `${i * 150}ms` }} />
          ))}
        </div>
      </Surface>
    </div>
  );
}

function CompletedPanel({
  booking,
  setBooking,
  doctor,
}: {
  booking: Booking;
  setBooking: (b: Booking) => void;
  doctor: UserSummary | null;
}) {
  const { user } = useAuth();
  const report = booking.report;
  const rxCount = report?.prescription?.length ?? 0;
  const pdfFileId = booking.clinicalReport?.pdfFileId || report?.pdfFileId || null;
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareData, setShareData] = useState<ShareLinkPayload | null>(null);
  const againHref = bookAgainHref(booking, { onDate: true });

  const handleDownloadPdf = async () => {
    if (!pdfFileId || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadSignedPdf(pdfFileId, `Nivar-Report-${booking.code}.pdf`);
    } catch (err) {
      toast.error("Couldn't download PDF", { description: errorMessage(err) });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleGenerateShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const res = await api.post<ShareLinkPayload>(`/bookings/${booking.id}/report/share`, {});
      setShareData(res);
    } catch (err) {
      toast.error("Couldn't create share link", { description: errorMessage(err) });
    } finally {
      setSharing(false);
    }
  };

  return (
    <div id="stage-report" className="scroll-mt-20 space-y-4">
      <Surface className="animate-fade-up overflow-hidden rounded-3xl">
        {/* The one filled block of a finished visit: the report, and the way into it. */}
        <div className="bg-primary px-4 pt-4 pb-4 text-primary-foreground [--ring:#fff] sm:px-5">
          <div className="flex items-start gap-3.5">
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white/15">
              <FileHeart className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold">Your report is ready</p>
              <p className="tabular mt-0.5 text-sm text-primary-foreground/70">
                By {doctor?.name ?? "your doctor"}
                {report?.publishedAt ? ` · ${formatDateTime(report.publishedAt)}` : ""}
              </p>
            </div>
          </div>
          <Link
            href={`/app/bookings/${booking.id}/report`}
            className="mt-4 flex h-11 items-center justify-center gap-2 rounded-full bg-white text-small font-semibold text-foreground transition-transform duration-150 outline-none focus-ring active:scale-[0.97] motion-reduce:transform-none"
          >
            View full report <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
        <div className="space-y-3 px-4 py-4 sm:px-5">
          {report?.diagnosis && (
            <div>
              <p className={META}>Diagnosis</p>
              <p className="mt-0.5 text-base leading-snug font-semibold">{report.diagnosis}</p>
            </div>
          )}
          {report?.summary && <p className={cn("line-clamp-3", BODY)}>{report.summary}</p>}
          <div className="flex flex-wrap gap-2">
            <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-sm font-medium">
              <Pill className="size-4 text-muted-foreground" aria-hidden />
              {rxCount ? `${rxCount} medicine${rxCount === 1 ? "" : "s"} prescribed` : "No medicines prescribed"}
            </span>
            {report?.followUp && (
              <span className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-sm font-medium">
                <CalendarDays className="size-4 text-muted-foreground" aria-hidden /> Follow-up advised
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            {pdfFileId && (
              <Button
                type="button"
                variant="outline"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadPdf()}
                className="h-11 min-w-[8.5rem] flex-1 rounded-full text-small font-semibold"
              >
                {downloadingPdf ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
                Download PDF
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={sharing}
              onClick={() => void handleGenerateShare()}
              className="h-11 min-w-[8.5rem] flex-1 rounded-full text-small font-semibold"
            >
              {sharing ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Share2 className="size-4" aria-hidden />}
              Share report
            </Button>
            {user && (
              <Link
                href={againHref}
                onClick={() => saveDraftFromVisit(booking, user)}
                className={cn(buttonVariants({ variant: "outline" }), "h-11 min-w-[8.5rem] flex-1 rounded-full text-small font-semibold")}
              >
                <RotateCcw aria-hidden /> Book again
              </Link>
            )}
          </div>

          {/* DPDP-safe expiring share drawer */}
          {shareData && (
            <div className="animate-fade-up space-y-2.5 rounded-2xl border border-primary/25 bg-accent/40 p-3.5 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-foreground">30-minute DPDP-safe share link created</p>
                  <p className="text-caption text-foreground-2">
                    Zero medical details in the message. Recipient unlocks with {shareData.verificationHint}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShareData(null)}
                  aria-label="Close share panel"
                  className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
              <p className="truncate rounded-xl border border-border bg-card px-3 py-2 font-mono text-caption text-foreground">
                {shareData.shareUrl}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(shareData.copyMessage);
                    toast.success("Secure share link copied");
                  }}
                  className="h-10 rounded-full px-4 text-sm font-semibold"
                >
                  <Copy className="size-3.5" aria-hidden /> Copy link &amp; message
                </Button>
                {shareData.whatsappUrl && (
                  <a
                    href={shareData.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-whatsapp px-4 text-sm font-semibold text-whatsapp-ink transition-colors hover:bg-whatsapp-hover"
                  >
                    <MessageCircle className="size-3.5" aria-hidden /> Send on WhatsApp
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </Surface>
      <RatingCard booking={booking} setBooking={setBooking} />
    </div>
  );
}

const SUB_RATING_FIELDS: ReadonlyArray<{ key: keyof RatingSubScores; label: string }> = [
  { key: "nurseCare", label: "Nurse Care" },
  { key: "doctorClarity", label: "Doctor Consult" },
  { key: "smartDevice", label: "Smart Devices" },
  { key: "bookingEase", label: "Booking Ease" },
];

const POSITIVE_TAGS = [
  "Punctual nurse",
  "Gentle bedside care",
  "Clear doctor advice",
  "Smooth video call",
  "Easy booking",
] as const;

const IMPROVE_TAGS = [
  "Arrival timing",
  "Video / audio quality",
  "Doctor explanation",
  "Device setup",
  "Booking flow",
] as const;

const NPS_SCORES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

function npsToneClass(n: number, selected: boolean): string {
  if (!selected) return "border-border bg-card text-foreground hover:border-primary/40";
  if (n >= 9) return "border-primary bg-primary text-white";
  if (n >= 7) return "border-foreground bg-foreground text-background";
  return "border-[#D97706] bg-[#D97706] text-white";
}

function RatingCard({ booking, setBooking }: { booking: Booking; setBooking: (b: Booking) => void }) {
  const [score, setScore] = useState(0);
  const [hover, setHover] = useState(0);
  const [subRatings, setSubRatings] = useState<RatingSubScores>({});
  const [showSubRatings, setShowSubRatings] = useState(true);
  const [npsScore, setNpsScore] = useState<number | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const rated = booking.rating?.score;
  const nurse = populated(booking.nurse);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag].slice(0, 8)));
  };

  const setSubScore = (key: keyof RatingSubScores, val: number) => {
    setSubRatings((prev) => ({
      ...prev,
      [key]: prev[key] === val ? undefined : val,
    }));
  };

  const submit = async () => {
    if (!score) return;
    setSaving(true);
    try {
      const cleanedSubs: RatingSubScores = {};
      for (const { key } of SUB_RATING_FIELDS) {
        const v = subRatings[key];
        if (typeof v === "number" && v >= 1 && v <= 5) cleanedSubs[key] = v;
      }
      const { booking: next } = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/rate`, {
        score,
        comment: comment.trim(),
        ...(npsScore !== null ? { npsScore } : {}),
        ...(Object.keys(cleanedSubs).length > 0 ? { subRatings: cleanedSubs } : {}),
        ...(selectedTags.length > 0 ? { tags: selectedTags } : {}),
      });
      const isLowScore = score <= 3 || (npsScore !== null && npsScore <= 6);
      trackEvent(ANALYTICS_EVENTS.FEEDBACK_SUBMITTED, {
        source: "post_visit",
        category: "visit_care",
        overall_rating: score,
        nps_score: npsScore,
        is_low_score: isLowScore,
      });
      setBooking(next);
      toast.success("Thank you for your feedback");
    } catch (err) {
      toast.error("Couldn't save your rating", { description: errorMessage(err), duration: 10_000 });
    } finally {
      setSaving(false);
    }
  };

  if (rated) {
    const savedSubs = SUB_RATING_FIELDS.filter(({ key }) => typeof booking.rating?.subRatings?.[key] === "number");
    const savedNps = booking.rating?.npsScore;
    const savedTags = booking.rating?.tags ?? [];

    return (
      <Surface className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-0.5" role="img" aria-label={`You rated ${rated} out of 5`}>
            {[1, 2, 3, 4, 5].map((i) => (
              <Star key={i} className={cn("size-5", i <= rated ? "fill-foreground text-foreground" : "text-border")} aria-hidden />
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-small font-semibold">Thanks for rating your visit</p>
          </div>
          {typeof savedNps === "number" && (
            <span className="tabular inline-flex h-7 items-center rounded-full bg-accent px-2.5 text-xs font-semibold text-primary">
              NPS {savedNps}/10
            </span>
          )}
        </div>

        {savedSubs.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {savedSubs.map(({ key, label }) => (
              <span
                key={key}
                className="tabular inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground-2"
              >
                {label}: <strong className="text-foreground">{booking.rating?.subRatings?.[key]}★</strong>
              </span>
            ))}
          </div>
        )}

        {savedTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {savedTags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-muted-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {booking.rating?.comment && (
          <p className={cn("text-sm italic", META)}>&ldquo;{booking.rating.comment}&rdquo;</p>
        )}
      </Surface>
    );
  }

  const shown = hover || score;
  const LABELS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];
  const tagChoices = score >= 4 ? POSITIVE_TAGS : IMPROVE_TAGS;
  const subRatedCount = SUB_RATING_FIELDS.filter(({ key }) => typeof subRatings[key] === "number").length;

  return (
    <Surface className="p-4 sm:p-5">
      <p className="text-small font-semibold">How was your visit{nurse ? ` with ${firstName(nurse.name)}` : ""}?</p>
      <p className={META}>Your feedback helps our nurses and doctors deliver better care.</p>

      {/* Fast 1-tap 5-star overall rating */}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <div role="radiogroup" aria-label="Overall rating" className="flex gap-0.5" onMouseLeave={() => setHover(0)} onKeyDown={chooseWithArrowKeys}>
          {[1, 2, 3, 4, 5].map((i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={score === i}
              aria-label={`${i} star${i === 1 ? "" : "s"}, ${LABELS[i]}`}
              onClick={() => {
                const prevTier = score >= 4 ? "high" : "low";
                const nextTier = i >= 4 ? "high" : "low";
                if (score > 0 && prevTier !== nextTier) setSelectedTags([]);
                setScore(i);
              }}
              onMouseEnter={() => setHover(i)}
              className="grid size-11 place-items-center rounded-full outline-none focus-ring"
            >
              <Star
                className={cn("size-7 transition-colors", i <= shown ? "fill-foreground text-foreground" : "text-input")}
                strokeWidth={1.75}
                aria-hidden
              />
            </button>
          ))}
        </div>
        <span className="text-small font-medium text-foreground-2" aria-hidden>
          {LABELS[shown]}
        </span>
      </div>

      {score > 0 && (
        <div className="mt-4 animate-fade-up space-y-4">
          {/* Quick 1-tap tags */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">
              {score >= 4 ? "What went well? (optional)" : "What could we improve? (optional)"}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {tagChoices.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      "h-8 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-ring",
                      active
                        ? "border-primary bg-primary text-white"
                        : "border-border bg-background text-foreground-2 hover:border-primary/40",
                    )}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expandable / compact Sub-Ratings (Nurse Care, Doctor Consult, Smart Devices, Booking Ease) */}
          <div className="rounded-xl border border-border bg-background/60 p-3">
            <button
              type="button"
              onClick={() => setShowSubRatings((v) => !v)}
              aria-expanded={showSubRatings}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-foreground outline-none focus-ring"
            >
              <span>
                Rate each part of your care{" "}
                <span className="font-normal text-muted-foreground">
                  ({subRatedCount > 0 ? `${subRatedCount}/4 rated` : "optional"})
                </span>
              </span>
              <ChevronDown
                className={cn("size-4 shrink-0 text-muted-foreground transition-transform", showSubRatings && "rotate-180")}
                aria-hidden
              />
            </button>

            {showSubRatings && (
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                {SUB_RATING_FIELDS.map(({ key, label }) => {
                  const val = subRatings[key] ?? 0;
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-2"
                    >
                      <span className="text-xs font-medium text-foreground">{label}</span>
                      <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            type="button"
                            role="radio"
                            aria-checked={val === n}
                            aria-label={`${label}: ${n} out of 5`}
                            onClick={() => setSubScore(key, n)}
                            className="grid size-7 place-items-center rounded-full outline-none hover:bg-muted focus-ring"
                          >
                            <Star
                              className={cn(
                                "size-4 transition-colors",
                                n <= val ? "fill-primary text-primary" : "text-input",
                              )}
                              strokeWidth={1.75}
                              aria-hidden
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 0-10 NPS Selector */}
          <div className="space-y-2 rounded-xl border border-border bg-background/60 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-semibold text-foreground">
                How likely are you to recommend Nivar Health to family or friends?
              </p>
              <span className="shrink-0 text-[11px] text-muted-foreground">Optional</span>
            </div>
            <div role="radiogroup" aria-label="Recommendation score from 0 to 10" className="grid grid-cols-11 gap-1">
              {NPS_SCORES.map((n) => {
                const selected = npsScore === n;
                return (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`${n} out of 10`}
                    onClick={() => setNpsScore((prev) => (prev === n ? null : n))}
                    className={cn(
                      "tabular flex h-9 items-center justify-center rounded-lg border text-xs font-semibold transition-colors outline-none focus-ring",
                      npsToneClass(n, selected),
                    )}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>0 · Not likely</span>
              <span>10 · Very likely</span>
            </div>
          </div>

          <Textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Anything you'd like to share? (optional)"
            aria-label="Anything you'd like to share? (optional)"
            rows={2}
            maxLength={1000}
            className="rounded-xl bg-card px-3.5 py-2.5 text-base md:text-base"
          />

          <Button onClick={submit} disabled={saving} className="h-11 w-full rounded-full text-small font-semibold">
            {saving && <LoaderCircle className="animate-spin" aria-hidden />} Submit feedback
          </Button>
        </div>
      )}
    </Surface>
  );
}

function CancelledPanel({ booking }: { booking: Booking }) {
  const entry = [...(booking.timeline ?? [])].reverse().find((t) => t.status === "cancelled");
  const refunded = booking.payment.status === "refunded" || booking.payment.status === "paid";
  return (
    <Surface className="animate-fade-up p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-border bg-card text-danger">
          <CircleX className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">This booking was cancelled</p>
          <p className={cn("mt-1", BODY)}>
            {entry?.note || "No visit will take place."}
            {entry?.at ? ` · ${formatDateTime(entry.at)}` : ""}
          </p>
          {booking.payment.method && refunded && (
            <p className={cn("mt-2", BODY)}>Any amount paid is refunded to your original payment method in 3 to 5 working days.</p>
          )}
        </div>
      </div>
      <Link href="/book" className={cn(buttonVariants({ variant: "outline" }), "mt-4 h-11 w-full rounded-full text-small font-semibold")}>
        Book a new check-up
      </Link>
    </Surface>
  );
}

// ---------------------------------------------------------------------------
// Care team strip, details, reschedule, cancel
// ---------------------------------------------------------------------------

function TeamStrip({ nurse, doctor }: { nurse: UserSummary | null; doctor: UserSummary | null }) {
  return (
    <Surface className="grid grid-cols-2 divide-x divide-border">
      {[
        { p: nurse, role: "Nurse", tone: "ink" as const },
        { p: doctor, role: "Doctor", tone: "outline" as const },
      ].map(({ p, role, tone }) =>
        p ? (
          <div key={role} className="flex min-w-0 items-center gap-2.5 p-3.5">
            <PersonAvatar name={p.name} tone={tone} size="sm" />
            <div className="min-w-0">
              <p className={META}>{role}</p>
              <p className="text-small leading-snug font-semibold break-words">{p.name}</p>
            </div>
          </div>
        ) : (
          <div key={role} />
        ),
      )}
    </Surface>
  );
}

const TRIGGER = "py-4 text-base font-semibold hover:no-underline";
const DETAILS_GRID = "grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 pb-2 text-small";

function DetailsAccordion({ booking, withTimeline }: { booking: Booking; withTimeline: boolean }) {
  const a = booking.address;
  const p = booking.patient;
  const payAtVisit = isPayAtVisit(booking);
  return (
    <Surface className="px-4 sm:px-5">
      <Accordion multiple>
        <AccordionItem value="tests">
          <AccordionTrigger className={TRIGGER}>What&apos;s included ({checksLabel(booking.serviceCodes)})</AccordionTrigger>
          <AccordionContent>
            <ul className="space-y-2.5 pb-2">
              {booking.serviceCodes.map((c) => {
                const Icon = serviceIcon(c);
                return (
                  <li key={c} className="flex items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-card text-foreground">
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="text-small">{testName(c)}</span>
                  </li>
                );
              })}
            </ul>
          </AccordionContent>
        </AccordionItem>
        {withTimeline && (
          <AccordionItem value="timeline">
            <AccordionTrigger className={TRIGGER}>Visit timeline</AccordionTrigger>
            <AccordionContent>
              <div className="pt-1 pb-2">
                <BookingStepper booking={booking} orientation="vertical" audience="patient" />
              </div>
            </AccordionContent>
          </AccordionItem>
        )}
        <AccordionItem value="patient">
          <AccordionTrigger className={TRIGGER}>Patient</AccordionTrigger>
          <AccordionContent>
            <dl className={DETAILS_GRID}>
              <dt className="text-muted-foreground">Name</dt>
              <dd className="font-medium">{p.name}</dd>
              <dt className="text-muted-foreground">Age, gender</dt>
              <dd>
                {p.age} years, {GENDER_LABEL[p.gender] ?? p.gender}
              </dd>
              <dt className="text-muted-foreground">Relation</dt>
              <dd>{RELATION_LABEL[p.relation] ?? p.relation}</dd>
              {booking.notes && (
                <>
                  <dt className="text-muted-foreground">Notes</dt>
                  <dd className="leading-relaxed">{booking.notes}</dd>
                </>
              )}
            </dl>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="address">
          <AccordionTrigger className={TRIGGER}>Address</AccordionTrigger>
          <AccordionContent>
            <div className="flex items-start gap-3 pb-2">
              <MapPin className="mt-1 size-4 shrink-0 text-primary" aria-hidden />
              <p className="text-small leading-relaxed">
                <span className="font-medium">{a.label}</span>
                <br />
                {a.line1}
                {a.landmark ? (
                  <>
                    <br />
                    <span className="text-foreground-2">{a.landmark}</span>
                  </>
                ) : null}
                <br />
                {[a.area, a.city, a.pincode].filter(Boolean).join(", ")}
              </p>
            </div>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="payment">
          <AccordionTrigger className={TRIGGER}>Payment</AccordionTrigger>
          <AccordionContent>
            <dl className={DETAILS_GRID}>
              <dt className="text-muted-foreground">Amount</dt>
              <dd className="tabular font-semibold">{formatINR(booking.amount)}</dd>
              <dt className="text-muted-foreground">Mode</dt>
              <dd>{payAtVisit ? "Pay at Visit (UPI QR / Cash)" : "Prepaid online"}</dd>
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                {payAtVisit && booking.payment.status === "pending"
                  ? "Pending — pay nurse at visit"
                  : (PAYMENT_WORD[booking.payment.status] ?? booking.payment.status)}
              </dd>
              {booking.payment.method && booking.payment.status === "paid" && (
                <>
                  <dt className="text-muted-foreground">Method</dt>
                  <dd>{METHOD_LABEL[booking.payment.method]}</dd>
                </>
              )}
              {booking.payment.txnId && (
                <>
                  <dt className="text-muted-foreground">Transaction</dt>
                  <dd className="tabular font-mono text-sm leading-6 break-all">{booking.payment.txnId}</dd>
                </>
              )}
              {booking.payment.paidAt && (
                <>
                  <dt className="text-muted-foreground">Paid on</dt>
                  <dd className="tabular">{formatDateTime(booking.payment.paidAt)}</dd>
                </>
              )}
            </dl>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Surface>
  );
}

function RescheduleBooking({ booking, setBooking }: { booking: Booking; setBooking: (b: Booking) => void }) {
  const [open, setOpen] = useState(false);
  const days = useMemo(() => {
    const today = todayISO();
    return Array.from({ length: 7 }, (_, i) => {
      const iso = addDays(today, i);
      const parts = formatDayParts(iso);
      return { iso, top: i === 0 ? "Today" : i === 1 ? "Tomorrow" : parts.weekday, bottom: parts.day };
    });
  }, []);
  const [date, setDate] = useState(booking.scheduledDate);
  const [slot, setSlot] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [slotState, setSlotState] = useState<{ date: string; slots: Slot[] | null; error: string | null }>({
    date: "",
    slots: null,
    error: null,
  });
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api
      .get<SlotsResponse>(`/slots?date=${date}`, { signal: controller.signal, anonymous: true })
      .then((res) => setSlotState({ date, slots: res.slots, error: null }))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setSlotState({ date, slots: null, error: errorMessage(err, "Couldn't load slots.") });
        }
      });
    return () => controller.abort();
  }, [open, date]);

  const loadingSlots = open && slotState.date !== date;
  const slots = slotState.date === date ? slotState.slots : null;
  const error = submitError ?? (slotState.date === date ? slotState.error : null);

  useBackToClose(open, () => {
    if (saving) return false;
    setOpen(false);
  });

  const submit = async () => {
    if (!slot || saving) return;
    setSaving(true);
    setSubmitError(null);
    try {
      const { booking: next } = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/reschedule`, {
        scheduledDate: date,
        slot,
        reason: reason.trim() || undefined,
      });
      setBooking(next);
      setOpen(false);
      toast.success("Visit rescheduled", { description: `${next.code} moved to ${whenLabel(next)}.` });
    } catch (err) {
      setSubmitError(errorMessage(err, "Couldn't reschedule to that slot. Please try another."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setDate(booking.scheduledDate >= todayISO() ? booking.scheduledDate : todayISO());
          setSlot(null);
          setReason("");
          setSubmitError(null);
          setOpen(true);
        }}
        className="h-11 rounded-full px-5 text-small font-semibold"
      >
        <CalendarClock className="size-4" aria-hidden /> Reschedule visit
      </Button>

      <DialogPrimitive.Root open={open} onOpenChange={(next) => !saving && setOpen(next)} disablePointerDismissal={saving}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className={SHEET_BACKDROP} />
          <DialogPrimitive.Popup className={cn(SHEET_POPUP, "sm:w-[30rem]")}>
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div>
                <DialogPrimitive.Title className="text-base font-semibold">Reschedule visit</DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-sm text-muted-foreground">
                  Currently {whenLabel(booking)}
                </DialogPrimitive.Description>
              </div>
              {!saving && (
                <DialogPrimitive.Close
                  aria-label="Close reschedule"
                  className="grid size-10 place-items-center rounded-full text-muted-foreground hover:bg-muted"
                >
                  <X className="size-5" aria-hidden />
                </DialogPrimitive.Close>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="-mx-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
                <div className="flex gap-2" role="radiogroup" aria-label="New date">
                  {days.map((d) => (
                    <button
                      key={d.iso}
                      type="button"
                      role="radio"
                      aria-checked={d.iso === date}
                      onClick={() => {
                        setDate(d.iso);
                        setSlot(null);
                      }}
                      className={cn(
                        "flex h-14 w-[4.75rem] shrink-0 flex-col items-center justify-center rounded-xl border text-center outline-none focus-ring",
                        d.iso === date ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/40",
                      )}
                    >
                      <span className={cn("text-caption", d.iso === date ? "text-primary-foreground/85" : "text-muted-foreground")}>
                        {d.top}
                      </span>
                      <span className="tabular text-sm font-semibold">{d.bottom}</span>
                    </button>
                  ))}
                </div>
              </div>

              {loadingSlots ? (
                <div className="grid grid-cols-2 gap-2">
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-11 rounded-xl" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {(slots ?? []).map((s) => {
                    const isCurrent = date === booking.scheduledDate && s.slot === booking.slot;
                    const disabled = !s.available || isCurrent;
                    return (
                      <button
                        key={s.slot}
                        type="button"
                        disabled={disabled}
                        onClick={() => setSlot(s.slot)}
                        className={cn(
                          "tabular h-11 rounded-xl border px-2 text-sm font-medium outline-none focus-ring",
                          slot === s.slot
                            ? "border-primary bg-primary text-primary-foreground"
                            : disabled
                              ? "cursor-not-allowed border-transparent bg-muted/60 text-muted-foreground"
                              : "border-border bg-card hover:border-primary/50",
                        )}
                      >
                        {s.slot === EXPRESS_SLOT ? "Earliest today" : slotLabel(s.slot)}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="reschedule-reason" className="block text-sm font-medium text-foreground">
                  Reason <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <Input
                  id="reschedule-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={250}
                  placeholder="E.g. parent prefers afternoon slot"
                  className="h-11 rounded-xl bg-card px-3 text-base"
                />
              </div>

              {error && (
                <p role="alert" className="rounded-xl border border-destructive/30 bg-danger-bg px-3 py-2 text-sm font-medium text-destructive">
                  {error}
                </p>
              )}
            </div>

            <div className="border-t border-border bg-card px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              <Button onClick={() => void submit()} disabled={!slot || saving} className="h-11 w-full rounded-full text-small font-semibold">
                {saving && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                Confirm new time
              </Button>
            </div>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

const CANCEL_REASONS = ["Change of plans", "Booked by mistake", "Found another time", "Other"] as const;

function CancelBooking({ booking, setBooking }: { booking: Booking; setBooking: (b: Booking) => void }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<(typeof CANCEL_REASONS)[number] | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);

  const close = (next: boolean) => {
    if (busy) return;
    setOpen(next);
  };
  useBackToClose(open, () => {
    if (busy) return false;
    setOpen(false);
  });

  const cancel = async () => {
    setBusy(true);
    const reason = choice === "Other" ? other.trim() : (choice ?? "");
    try {
      const { booking: next } = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/cancel`, {
        reason: reason || undefined,
      });
      setBooking(next);
      setOpen(false);
      toast("Booking cancelled", { description: `${next.code} has been cancelled.` });
    } catch (err) {
      toast.error("Couldn't cancel this booking", { description: errorMessage(err), duration: 10_000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)} className="h-11 rounded-full px-5 text-small text-foreground-2 hover:text-destructive">
        Cancel booking
      </Button>
      <DialogPrimitive.Root open={open} onOpenChange={close} disablePointerDismissal={busy}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className={SHEET_BACKDROP} />
          <DialogPrimitive.Popup className={SHEET_POPUP} initialFocus={keepRef}>
            <div className="overflow-y-auto px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pt-6">
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />
              <DialogPrimitive.Title className="text-base font-semibold">Cancel this booking?</DialogPrimitive.Title>
              <DialogPrimitive.Description className={cn("mt-1.5", BODY)}>
                {booking.code} · {whenLabel(booking)}.{" "}
                {booking.payment.status === "paid"
                  ? `${formatINR(booking.amount)} will be refunded to your ${METHOD_LABEL[booking.payment.method ?? "upi"]} in 3 to 5 working days.`
                  : `${SITE.cancellation}. No payment has been taken.`}
              </DialogPrimitive.Description>

              <p id="cancel-why" className="mt-5 text-small font-medium text-foreground">
                Tell us why <span className="font-normal text-muted-foreground">(optional)</span>
              </p>
              <div role="radiogroup" aria-labelledby="cancel-why" onKeyDown={chooseWithArrowKeys} className="mt-2 flex flex-wrap gap-2">
                {CANCEL_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={choice === r}
                    onClick={() => setChoice(choice === r ? null : r)}
                    className={cn(
                      "h-11 rounded-full border px-4 text-small font-medium transition-colors outline-none focus-ring",
                      choice === r ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/40",
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
              {choice === "Other" && (
                <Textarea
                  value={other}
                  onChange={(e) => setOther(e.target.value)}
                  aria-label="Tell us why (optional)"
                  rows={2}
                  maxLength={500}
                  className="mt-3 rounded-xl px-3.5 py-2.5 text-base md:text-base"
                />
              )}

              <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                <Button
                  onClick={cancel}
                  disabled={busy}
                  className="h-11 w-full rounded-full bg-destructive text-small font-semibold text-white hover:bg-destructive/90 sm:order-2"
                >
                  {busy && <LoaderCircle className="animate-spin" aria-hidden />} Yes, cancel
                </Button>
                <Button
                  ref={keepRef}
                  variant="outline"
                  onClick={() => setOpen(false)}
                  disabled={busy}
                  className="h-11 w-full rounded-full text-small font-semibold sm:order-1"
                >
                  Keep booking
                </Button>
              </div>
            </div>
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
