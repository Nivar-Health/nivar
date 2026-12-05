import type { CSSProperties } from "react";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  Building2,
  CalendarCheck2,
  ChevronRight,
  FileText,
  Gauge,
  MapPin,
  ShieldCheck,
  Stethoscope,
  TestTubeDiagonal,
  Video,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { campPilotMode } from "@/lib/features";
import { SITE } from "@/lib/site-facts";
import type { Catalog } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ArtPicture } from "./art-picture";
import { CALLBACK_HREF, Container, buttonClass, inr } from "./primitives";
import { QuickBookChips, QuickBookProvider, ServiceSearch } from "./quick-book";
import { WhatsAppIcon, WhatsAppLink, whatsappHref } from "./whatsapp";
import "./hero.css";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * Nivar Teal daylight Hero:
 * - Mobile (< 768px): Warm framed nurse-at-home visual (single eager LCP image) with compact floating
 *   clinical proof pills (Live Smart ECG & BP 118/76 + Nivar Doctor on video), crisp H1 & moat lede,
 *   primary /book CTA, ServiceSearch, slim "Got a prescription? Upload Rx →" bar, and lightweight icon+price
 *   Quick-Book chips (zero dark scrim banner, zero Zap icons, zero duplicate 6-photo grid).
 * - Desktop (>= 768px): Restored editorial 2-column Nivar daylight hero (.hero-sky + .hero-orb) with
 *   arched 4:5 portrait, morning glow, finite heartbeat ripples, floating BpCard & StatusCard, paired
 *   with embedded ServiceSearch, /book CTA, Upload Rx shortcut, QuickBook chips, and 3-metric trust strip.
 */
export function Hero({ catalog }: { catalog: Pick<Catalog, "packages" | "services"> }) {
  const wa = whatsappHref();
  const minPkg = catalog.packages.length ? Math.min(...catalog.packages.map((p) => p.price)) : null;

  return (
    <section id="top" aria-labelledby="hero-title" className="relative isolate scroll-mt-24 overflow-x-clip">
      <div aria-hidden className="hero-sky absolute inset-0 -z-20" />
      <div
        aria-hidden
        className="hero-orb motion-loop -top-40 -left-32 -z-10 hidden size-[520px] bg-[radial-gradient(closest-side,rgb(142_211_224/0.45),transparent)] lg:block"
      />

      <Container className="nv-hero-pad pt-[calc(4.75rem+env(safe-area-inset-top))] pb-8 sm:pt-28 sm:pb-14 md:pt-30 md:pb-16 lg:pt-32 lg:pb-20">
        {campPilotMode && <SalarpuriaCampSpotlight />}

        <QuickBookProvider catalog={catalog}>
          <div className="nv-hero-grid grid grid-cols-1 items-center gap-x-8 gap-y-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] md:gap-y-10 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-x-12">
            {/* Left / Copy & Action Column */}
            <div className="@container flex flex-col">
              {/* Desktop area & hours pill (mobile header already carries the crisp HSR Layout badge) */}
              <div className="hero-in hidden items-center gap-3 md:inline-flex" style={delay(0)}>
                <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-white bg-white/85 py-1.5 pr-4 pl-2 text-note font-medium text-ink-2 shadow-[0_6px_18px_-12px_rgb(1_43_54/0.35)]">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-aqua text-primary">
                    <MapPin aria-hidden className="size-3.5" strokeWidth={2.25} />
                  </span>
                  <span>
                    {campPilotMode
                      ? `Home Visits · Launching Soon · ${SITE.area}`
                      : `${SITE.area} · ${SITE.hours.range}`}
                  </span>
                </p>
                <HeroEcgAccent className="hidden h-4 w-20 text-teal/55 xl:block" />
              </div>

              {/* Focusable by script only: Take a minute returns focus here when its opener is gone. */}
              <h1 id="hero-title" tabIndex={-1} className="nv-hero-title text-ink focus:outline-none md:mt-5">
                <span className="block">A registered nurse,</span>{" "}
                <span className="block">at your door.</span>
              </h1>

              <p className="nv-hero-lede mt-2.5 max-w-[48ch] text-[0.9375rem] leading-[1.55] text-pretty text-ink-2 md:mt-4 md:text-lede">
                Full-time KSNC nurses with live Smart ECG, digital stethoscope and a Nivar doctor on video.{" "}
                <span className="font-semibold text-ink">
                  {minPkg !== null ? `Check-ups from ${inr(minPkg)} · ₹0 travel.` : "Upfront pricing · ₹0 travel."}
                </span>
              </p>

              {/* Primary CTA row (shared chrome-signals observer target) */}
              <div
                data-nv-hero-cta
                className="nv-hero-actions mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center md:mt-6"
              >
                {campPilotMode ? (
                  <>
                    <Link
                      href="/book"
                      className={buttonClass(
                        "accent",
                        "nv-hero-cta-btn h-auto min-h-13 w-full whitespace-normal px-5 py-2.5 text-center text-[1rem] active:scale-[0.98] sm:w-auto sm:px-6",
                        "lg",
                      )}
                    >
                      <CalendarCheck2 aria-hidden className="size-5!" strokeWidth={2} />
                      <span>Join Home-Visit Early Access</span>
                    </Link>

                    <Link
                      href="/camp/salarpuria-sanctity#register"
                      className={buttonClass(
                        "secondary",
                        "nv-hero-rx h-auto min-h-13 w-full whitespace-normal px-5 py-2.5 text-center text-[0.9375rem] active:scale-[0.98] sm:w-auto",
                        "lg",
                      )}
                    >
                      <Stethoscope aria-hidden className="size-4.5 text-primary" strokeWidth={2} />
                      <span>Salarpuria Sanctity Camp</span>
                      <ChevronRight aria-hidden className="size-4 text-primary" strokeWidth={2.25} />
                    </Link>
                  </>
                ) : (
                  <>
                    <Link
                      href="/book"
                      className={buttonClass(
                        "accent",
                        "nv-hero-cta-btn h-13 w-full px-7 text-[1.0625rem] active:scale-[0.98] sm:w-auto",
                        "lg",
                      )}
                    >
                      <CalendarCheck2 aria-hidden className="size-5!" strokeWidth={2} />
                      Book a home visit
                    </Link>

                    {/* Desktop Upload Rx pill */}
                    <Link
                      href="/book?mode=rx"
                      className={buttonClass(
                        "secondary",
                        "nv-hero-rx hidden h-13 px-5 text-[0.9375rem] active:scale-[0.98] md:inline-flex",
                        "lg",
                      )}
                    >
                      <FileText aria-hidden className="size-4.5 text-primary" strokeWidth={2} />
                      Upload prescription
                      <ChevronRight aria-hidden className="size-4 text-primary" strokeWidth={2.25} />
                    </Link>
                  </>
                )}

                {/* Secondary quick actions: Host a society camp + WhatsApp/Callback */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 md:basis-full md:pt-0.5">
                  {campPilotMode && (
                    <Link
                      href="/camp#host-camp"
                      className="nv-hero-link inline-flex items-center gap-1.5 text-[0.875rem]! font-semibold text-primary"
                    >
                      <Building2 aria-hidden className="size-4 shrink-0" strokeWidth={2} />
                      Bring a free health camp to your society
                    </Link>
                  )}
                  {wa ? (
                    <WhatsAppLink href={wa} className="nv-hero-link text-[0.875rem]!">
                      <WhatsAppIcon className="size-4 text-whatsapp-ink" />
                      Prefer WhatsApp?
                    </WhatsAppLink>
                  ) : (
                    <a href={CALLBACK_HREF} className="nv-hero-link text-[0.875rem]!">
                      Unsure what to book? Request a callback
                    </a>
                  )}
                </div>
              </div>

              {/* Embedded compact ServiceSearch */}
              <ServiceSearch className="mt-3 max-w-[31rem] md:mt-5" />

              {/* Mobile slim "Got a prescription?" bar */}
              <Link
                href="/book?mode=rx"
                className="nv-hero-rx mt-3 flex min-h-12 items-center gap-3 rounded-2xl border border-border/90 bg-white/95 px-3.5 py-2.5 shadow-[0_2px_10px_-6px_rgb(1_43_54/0.14)] transition-[border-color,background-color,scale] duration-180 hover:border-primary/35 active:scale-[0.985] motion-reduce:active:scale-100 focus-ring md:hidden"
              >
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-aqua text-primary">
                  <FileText className="size-4.5" strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1 text-[0.875rem] leading-snug">
                  <span className="font-semibold text-ink">Got a prescription?</span>{" "}
                  <span className="text-ink-2">Upload Rx</span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={2.25} />
              </Link>

              {/* Lightweight icon + price Quick-Book chips (zero duplicate photo cards) */}
              <QuickBookChips className="mt-3 md:mt-4" />

              {/* Desktop single 3-metric clinical trust strip */}
              <ul
                role="list"
                aria-label="Nivar clinical guarantees"
                className="hero-in mt-6 hidden flex-wrap items-center gap-x-5 gap-y-2 border-t border-ink/10 pt-5 text-note font-medium text-ink-2 md:flex"
                style={delay(260)}
              >
                <li className="flex items-center gap-2">
                  <BadgeCheck aria-hidden className="size-4 text-primary" strokeWidth={2.1} />
                  Full-time KSNC RNs
                </li>
                <li className="flex items-center gap-2">
                  <Activity aria-hidden className="size-4 text-primary" strokeWidth={2.1} />
                  Live Smart ECG &amp; Doctor Video
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck aria-hidden className="size-4 text-primary" strokeWidth={2.1} />
                  ₹0 Travel Fee
                </li>
              </ul>
            </div>

            {/* Right / Visual Column (first on mobile) */}
            <HeroPhoto />
          </div>
        </QuickBookProvider>
      </Container>
    </section>
  );
}

/**
 * Compact, audience-aware live community camp announcement ribbon rendered during
 * Camp-First Pilot Mode (`campPilotMode === true`). Keeps Nivar's core home-nursing hero
 * prominently visible above the fold for zero-context visitors, gives Salarpuria Sanctity
 * residents a 1-tap pre-registration shortcut, and points visitors from other societies
 * directly to hosting a free camp at their own society.
 */
function SalarpuriaCampSpotlight() {
  return (
    <div
      role="region"
      aria-label="Live Bengaluru Society Health Camp — Salarpuria Sanctity"
      className="theme-pine mb-5 overflow-hidden rounded-[1.35rem] bg-[linear-gradient(135deg,#014C5E_0%,#0B6E75_58%,#012B36_100%)] px-4 py-3.5 text-white shadow-[0_18px_38px_-22px_rgb(1_43_54/0.52)] ring-1 ring-white/15 sm:mb-7 sm:rounded-[1.5rem] sm:px-5 sm:py-4 lg:px-6"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-5">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/14 px-2.5 py-0.5 text-[0.72rem] leading-tight font-semibold text-mint-glow ring-1 ring-white/15">
              <span className="live-dot size-1.5! text-trace" aria-hidden />
              Sun, 6 Dec · Live Society Camp · Bengaluru
            </span>
            <span className="inline-flex max-w-full items-center gap-1 rounded-2xl bg-white/10 px-2.5 py-0.5 text-[0.72rem] leading-tight font-semibold text-white ring-1 ring-white/15">
              <TestTubeDiagonal className="size-3 shrink-0 text-trace" aria-hidden />
              <span>5 Free Vitals · Free ECG (₹399) · 100 Free CBC · Free Doctor</span>
            </span>
          </div>

          <p className="text-[0.9375rem] leading-snug font-semibold text-white sm:text-base">
            Salarpuria Sanctity resident?{" "}
            <span className="font-normal text-on-pine">
              Reserve your free 30-min slot — subsidized packages from ₹399, tests from ₹79, ₹0 online.
            </span>
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            href="/camp/salarpuria-sanctity#register"
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-marigold px-4 text-[0.875rem] font-semibold text-ink shadow-xs transition-colors hover:bg-marigold-hover focus-ring sm:w-auto"
          >
            Pre-register free slot
            <ArrowRight aria-hidden className="size-4 shrink-0" strokeWidth={2.25} />
          </Link>
          <Link
            href="/camp#host-camp"
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 text-[0.8125rem] font-semibold text-white transition-colors hover:bg-white/18 focus-ring sm:w-auto"
          >
            Different society? Host a camp
          </Link>
        </div>
      </div>
    </div>
  );
}

/** Subtle one-shot Nivar ECG hairline accent (pauses cleanly under reduced motion & data-motion="paused"). */
function HeroEcgAccent({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 120 24" fill="none" className={className}>
      <path
        d="M1 13h30l6-5 6 5h12l4-10 6 19 5-9h49"
        pathLength={1}
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="nv-ecg-hairline"
      />
    </svg>
  );
}

/**
 * Single eager LCP nurse-at-home visual:
 * - Mobile (< 768px): Warm 16:10 daylight frame with compact floating Live Smart ECG & BP (118/76)
 *   and Nivar Doctor on video proof pills tucked cleanly at the bottom corners.
 * - Desktop (>= 768px): Restored 4:5 arched portrait inside morning sun glow & 3 finite heartbeat
 *   ripples, with floating BpCard and StatusCard.
 */
function HeroPhoto() {
  return (
    <figure className="@container relative mx-auto w-full max-md:order-first md:max-w-[430px] lg:max-w-[480px]">
      <div className="relative">
        {/* Morning light behind the portrait */}
        <div
          aria-hidden
          className="absolute -top-10 -right-8 -z-10 size-44 rounded-full bg-[radial-gradient(closest-side,rgb(255_236_204/0.85),rgb(142_211_224/0.35)_55%,transparent)] md:-top-16 md:-right-14 md:size-64 lg:-top-20 lg:-right-20 lg:size-80"
        />
        {/* Desktop finite heartbeat ripples behind arch */}
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 hidden items-center justify-center md:flex">
          {RIPPLES.map(({ start, rest }) => (
            <span
              key={start}
              className="nv-hero-ripple motion-loop absolute aspect-square w-[118%] rounded-full border border-primary/25 bg-primary/[0.03]"
              style={{ "--d": start, "--rest": rest } as CSSProperties}
            />
          ))}
        </div>

        <div className="nv-hero-photo hero-settle relative aspect-[16/10] max-h-[34svh] w-full overflow-hidden rounded-[1.5rem] bg-aqua shadow-[0_20px_42px_-26px_rgb(1_43_54/0.48)] ring-4 ring-white md:aspect-[4/5] md:max-h-none md:rounded-t-[50cqw] md:rounded-b-[2.5rem] md:shadow-[0_48px_90px_-40px_rgb(1_43_54/0.5)] md:ring-[10px]">
          <ArtPicture
            alt="A Nivar nurse in teal scrubs kneels beside an older woman on her sofa and fits a blood pressure cuff on her arm"
            sources={HERO_PHONE}
            fallback={{ src: "/img/nurse-bp-home.jpg", sizes: "(min-width: 1024px) 480px, 430px" }}
            eager
            imgClassName="object-cover object-[50%_36%] md:object-[50%_30%]"
          />
          <div aria-hidden className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-pond/40 via-pond/10 to-transparent" />

          {/* Mobile compact floating clinical proof pills (Smart ECG & BP + Nivar Doctor on video) */}
          <div aria-hidden className="absolute inset-x-2.5 bottom-2.5 z-10 flex items-end justify-between gap-2 md:hidden">
            <div className="hero-pop rounded-xl bg-white/95 px-2.5 py-1.5 text-ink shadow-[0_10px_24px_-12px_rgb(1_43_54/0.55)]" style={delay(220)}>
              <span className="flex items-center gap-1 text-[0.75rem] leading-tight font-semibold whitespace-nowrap tabular-nums">
                <Activity className="size-3.5 shrink-0 text-primary" strokeWidth={2.25} />
                ECG &amp; BP 118/76
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-[0.6875rem] leading-tight font-semibold text-signal-ink">
                <span className="size-1.5 rounded-full bg-signal" />
                Live · Normal
              </span>
            </div>

            <div
              className="hero-pop flex items-center gap-1.5 rounded-xl bg-pond/92 px-2.5 py-1.5 text-white shadow-[0_10px_24px_-12px_rgb(1_43_54/0.6)] ring-1 ring-white/15"
              style={delay(340)}
            >
              <span className="live-dot text-trace" />
              <span className="leading-tight">
                <span className="block text-[0.75rem] font-semibold whitespace-nowrap">Nivar doctor</span>
                <span className="block text-[0.6875rem] whitespace-nowrap text-on-pine-2">On video</span>
              </span>
            </div>
          </div>
        </div>

        {/* Desktop floating BpCard & StatusCard */}
        <FloatCard
          position="top-[54%] -right-[8%] hidden w-[244px] lg:block lg:-right-[2%] xl:-right-[10%]"
          className="px-4 py-3"
          enter={450}
          float="7.5s"
          floatDelay="-3s"
        >
          <BpCard />
        </FloatCard>
        <FloatCard
          position="bottom-[5%] -left-4 hidden md:block lg:-left-10"
          enter={650}
          float="9s"
          floatDelay="-5s"
        >
          <StatusCard icon={Video} title="Your Nivar doctor" sub="On video when you need one" online />
        </FloatCard>
      </div>

      <figcaption className="mt-2 text-right text-caption text-ink-3 md:mt-5 md:text-center md:text-note md:text-ink-2">
        <span className="md:hidden">Photo and sample readings are illustrative.</span>
        <span className="hidden lg:inline">Photo and readings are illustrative.</span>
        <span className="hidden md:inline lg:hidden">Photo is illustrative.</span>
      </figcaption>
    </figure>
  );
}

/* Mobile (< 768px) gets the 3:2 landscape crop so LCP carries only what shows. */
const HERO_PHONE = [{ media: "(width < 48rem)", src: "/img/nurse-bp-home-3x2.jpg", sizes: "calc(100vw - 40px)" }] as const;

/* Three rings, a third of a cycle apart. At rest (after six beats, or with motion off) they are three still circles. */
const RIPPLES = [
  { start: "0s", rest: 0.96 },
  { start: "1.8s", rest: 1.08 },
  { start: "3.6s", rest: 1.2 },
];

const CARD = "rounded-2xl bg-white/95 shadow-[0_20px_40px_-24px_rgb(1_43_54/0.45)] ring-1 ring-ink/5";

function FloatCard({
  position,
  className,
  enter,
  float,
  floatDelay,
  children,
}: {
  position: string;
  className?: string;
  enter: number;
  float: string;
  floatDelay: string;
  children: React.ReactNode;
}) {
  return (
    <div aria-hidden className={cn("hero-pop absolute z-10", position)} style={delay(enter)}>
      <div className={cn("nv-hero-float motion-loop", CARD, className)} style={{ "--t": float, "--fd": floatDelay } as CSSProperties}>
        {children}
      </div>
    </div>
  );
}

function StatusCard({ icon: Icon, title, sub, online = false }: { icon: LucideIcon; title: string; sub: string; online?: boolean }) {
  return (
    <div className="flex items-center gap-3 py-3 pr-5 pl-3">
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-white">
        <Icon className="size-[1.125rem]" strokeWidth={2} />
        {online && (
          <span className="absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full bg-white">
            <span className="live-dot size-2! text-signal" />
          </span>
        )}
      </span>
      <span className="leading-snug">
        <span className="block text-[0.9375rem] font-semibold whitespace-nowrap text-ink">{title}</span>
        <span className="block text-note whitespace-nowrap text-ink-3">{sub}</span>
      </span>
    </div>
  );
}

/** The reading in the photo, as the nurse's monitor would show it. Sample values. */
function BpCard() {
  return (
    <>
      <div className="flex items-center justify-between gap-2 text-note">
        <span className="flex items-center gap-1.5 font-semibold whitespace-nowrap text-ink">
          <Gauge className="size-4 text-rose" strokeWidth={2.25} />
          Blood pressure
        </span>
        <span className="text-note whitespace-nowrap text-ink-3">Just now</span>
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span className="flex items-baseline gap-1">
          <span className="text-xl font-semibold tracking-tight text-ink tabular-nums">118/76</span>
          <span className="text-note font-medium text-ink-3">mmHg</span>
        </span>
        <span className="rounded-full bg-aqua px-2 py-0.5 text-note font-semibold text-primary">Normal</span>
      </div>
      <BpScale />
    </>
  );
}

function BpScale() {
  return (
    <span className="relative mt-3 block h-3.5">
      <span className="nv-hero-bp-bands absolute inset-x-0 top-1/2 flex h-1.5 -translate-y-1/2 gap-0.5 overflow-hidden rounded-full">
        <span className="basis-[43%] bg-signal" />
        <span className="basis-[14%] bg-glyph-amber/45" />
        <span className="flex-1 bg-rose/55" />
      </span>
      <span className="nv-hero-bp-slide absolute inset-0">
        <span className="absolute top-0 left-[40%] size-3.5 -translate-x-1/2 rounded-full bg-white shadow-[0_2px_6px_rgb(1_43_54/0.35)] ring-2 ring-primary" />
      </span>
    </span>
  );
}
