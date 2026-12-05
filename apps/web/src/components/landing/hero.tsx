import type { CSSProperties } from "react";
import {
  ArrowRight,
  BadgeCheck,
  CalendarCheck2,
  FileText,
  HeartPulse,
  IndianRupee,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Video,
} from "lucide-react";
import Link from "next/link";
import { EcgLine } from "@/components/brand/ecg-line";
import { campPilotMode } from "@/lib/features";
import { ArtPicture } from "./art-picture";
import { HeroSpotlight } from "./hero-spotlight";
import { Container, buttonClass } from "./primitives";
import "./hero.css";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * Editorial, decluttered Nivar Teal daylight Hero:
 * - Society Health Camp pill (CampPill): dark jade, links to /camp/salarpuria-sanctity
 * - Sharp H1, no lede
 * - Focused 2-action CTA bar (Book Free Visit + Upload prescription)
 * - 3-point trust card (same card at every width)
 * - Serene arched portrait with a single calm glass verification card (no search box, no chip wall, no ripple clutter)
 */
export function Hero() {
  const trust = [
    { Icon: BadgeCheck, label: "Qualified Nurses" },
    { Icon: Sparkles, label: "Hygiene First" },
    { Icon: IndianRupee, label: "No Hidden Charges" },
  ];

  return (
    <section id="top" aria-labelledby="hero-title" className="relative isolate scroll-mt-24 overflow-x-clip">
      <div aria-hidden className="hero-sky absolute inset-0 -z-20" />
      {/* Desktop only (hero.css): faint ECG paper behind the photo and one slow monitor trace across
          the lower hero, so the wide layout reads as one composed scene rather than two floating blocks. */}
      <div aria-hidden className="nv-hero-paper bg-ecg-grid" />
      <div aria-hidden className="nv-hero-trace">
        <EcgLine beats={9} className="h-full" strokeClassName="stroke-primary" glowClassName="stroke-signal" thin />
      </div>
      <HeroSpotlight />
      <div
        aria-hidden
        className="hero-orb motion-loop -top-44 -left-32 -z-10 hidden size-[500px] bg-[radial-gradient(closest-side,rgb(142_211_224/0.38),transparent)] lg:block"
      />

      <Container className="nv-hero-pad pt-[calc(5.25rem+env(safe-area-inset-top))] pb-10 sm:pt-28 sm:pb-14 md:pt-32 md:pb-16 lg:pt-36 lg:pb-20">
        <div className="nv-hero-grid grid grid-cols-1 items-center gap-x-10 gap-y-8 md:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-x-16">
          {/* Left / Copy & Action Column */}
          <div className="@container flex flex-col items-start">
            <CampPill />

            {/* Focusable by script only: Take a minute returns focus here when its opener is gone. */}
            <h1 id="hero-title" tabIndex={-1} className="nv-hero-title mt-6 text-ink focus:outline-none md:mt-8">
              <span className="nv-hero-line block" style={delay(40)}>
                A registered nurse,
              </span>{" "}
              <span className="nv-hero-line block" style={delay(110)}>
                at your door.
              </span>
            </h1>

            {/* Focused Primary Action Row (shared chrome-signals observer target) */}
            <div
              data-nv-hero-cta
              className="nv-hero-line nv-hero-actions mt-7 flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center md:mt-10"
              style={delay(240)}
            >
              <Link
                href="/book"
                className={buttonClass(
                  "accent",
                  "nv-hero-cta-btn h-13 w-full px-7 text-[1rem] shadow-[0_14px_30px_-14px_rgb(1_76_94/0.45)] active:scale-[0.98] sm:w-auto",
                  "lg",
                )}
              >
                <CalendarCheck2 aria-hidden className="size-5!" strokeWidth={2} />
                <span>{campPilotMode ? "Book Free Visit" : "Book a home visit"}</span>
              </Link>

              {/* In camp pilot mode /book ignores ?mode=rx and opens the same hub as the button above,
                  so this second button would only repeat it. It returns with general booking. */}
              {!campPilotMode && (
                <Link
                  href="/book?mode=rx"
                  className={buttonClass(
                    "secondary",
                    "nv-hero-rx h-12 w-full px-6 sm:h-13 text-[0.9375rem] active:scale-[0.98] sm:w-auto",
                    "lg",
                  )}
                >
                  <FileText aria-hidden className="size-4.5 text-primary" strokeWidth={2} />
                  <span>Upload prescription</span>
                </Link>
              )}
              {/* From 1024px only (narrower columns cannot fit it beside the button), while the button
                  above stands alone: a quiet second path so the row does not end on one button. */}
              {campPilotMode && (
                <a
                  href="#services"
                  className="group hidden h-13 items-center gap-1.5 rounded-full px-4 text-[0.9375rem] font-semibold whitespace-nowrap text-primary transition-colors duration-200 hover:bg-white/70 focus-ring lg:inline-flex"
                >
                  See our services
                  <ArrowRight
                    aria-hidden
                    className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                    strokeWidth={2.25}
                  />
                </a>
              )}
            </div>

            {/* Trust strip: one compact 3-up card at every width. */}
            <ul
              role="list"
              aria-label="Nivar clinical guarantees"
              className="nv-hero-trust mt-5 grid w-full grid-cols-3 divide-x divide-ink/8 rounded-2xl bg-white/80 py-3.5 shadow-[0_12px_30px_-20px_rgb(1_43_54/0.35)] ring-1 ring-ink/[0.06] backdrop-blur-sm md:mt-10 md:max-w-[31rem] md:py-4"
            >
              {trust.map(({ Icon, label }, i) => (
                <li
                  key={label}
                  className="hero-in flex flex-col items-center gap-1.5 px-1.5 text-center md:gap-2"
                  style={delay(300 + i * 80)}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-aqua text-primary md:size-9">
                    <Icon aria-hidden className="size-4" strokeWidth={2.1} />
                  </span>
                  <span className="text-[0.8125rem] leading-tight font-semibold text-ink md:text-[0.875rem]">
                    {label}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Right / Visual Column */}
          <HeroPhoto />
        </div>
      </Container>
    </section>
  );
}

/** Society Health Camp pill: the hero's attention point, above the H1. */
function CampPill() {
  return (
    <Link href="/camp/salarpuria-sanctity" className="nv-camp-pill group focus-ring">
      <span aria-hidden className="nv-camp-sheen" />
      <span aria-hidden className="nv-camp-icon">
        <Stethoscope className="size-[1.125rem]" strokeWidth={2.2} />
      </span>
      <span className="nv-camp-copy">
        <span className="nv-camp-title">
          <span className="truncate">Salarpuria Sanctity</span>
        </span>
        <span className="nv-camp-sub">
          <span aria-hidden className="nv-camp-live" />
          Free Health Camp
        </span>
      </span>
      <span aria-hidden className="nv-camp-go">
        <ArrowRight strokeWidth={2.4} />
      </span>
    </Link>
  );
}

/**
 * Single eager LCP nurse-at-home portrait:
 * Clean, uncluttered editorial framing with one subtle glass proof badge so the warm photography leads.
 */
function HeroPhoto() {
  return (
    <figure className="@container relative mx-auto w-full max-w-[460px] md:max-w-[440px] lg:max-w-[480px]">
      <div className="relative">
        {/* Soft warm daylight glow behind the arch */}
        <div
          aria-hidden
          className="absolute -top-10 -right-10 -z-10 size-52 rounded-full bg-[radial-gradient(closest-side,rgb(255_236_204/0.8),rgb(142_211_224/0.28)_55%,transparent)] md:-top-14 md:-right-14 md:size-72"
        />

        <div className="nv-hero-photo hero-settle relative aspect-[16/11] w-full overflow-hidden rounded-[1.75rem] bg-aqua shadow-[0_24px_54px_-28px_rgb(1_43_54/0.42)] ring-[6px] ring-white md:aspect-[4/5] md:rounded-t-[50cqw] md:rounded-b-[2.5rem] md:shadow-[0_44px_86px_-38px_rgb(1_43_54/0.44)] md:ring-[10px]">
          <ArtPicture
            alt="A Nivar nurse in teal scrubs kneels beside an older woman on her sofa and fits a blood pressure cuff on her arm"
            sources={HERO_PHONE}
            fallback={{ src: "/img/nurse-bp-home.jpg", sizes: "(min-width: 1024px) 480px, 440px" }}
            eager
            imgClassName="object-cover object-[50%_34%] md:object-[50%_28%]"
          />
          <div
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-pond/45 via-pond/10 to-transparent"
          />

          {/* Mobile single subtle clinical proof badge */}
          <div
            aria-hidden
            className="hero-pop absolute right-3 bottom-3 left-3 z-10 flex items-center justify-between gap-2 rounded-2xl bg-white/94 px-3.5 py-2.5 text-ink shadow-[0_12px_28px_-12px_rgb(1_43_54/0.5)] backdrop-blur-md md:hidden"
            style={delay(220)}
          >
            <span className="flex items-center gap-2 text-[0.8125rem] font-semibold">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-white">
                <Video className="size-3.5" strokeWidth={2.1} />
              </span>
              <span>KSNC Nurse + Nivar Doctor</span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-aqua px-2.5 py-0.5 text-[0.75rem] font-semibold text-primary">
              <ShieldCheck className="size-3.5" strokeWidth={2.2} />
              ₹0 travel
            </span>
          </div>
        </div>

        {/* Desktop: a reading chip top right, balancing the proof card bottom left (matches the photo's BP check). */}
        <div
          aria-hidden
          className="hero-pop absolute top-[14%] right-3 z-10 hidden lg:block xl:-right-9"
          style={delay(520)}
        >
          <div className="flex items-center gap-3 rounded-2xl bg-white/95 py-2.5 pr-3.5 pl-2.5 shadow-[0_22px_44px_-22px_rgb(1_43_54/0.42)] ring-1 ring-ink/6 backdrop-blur-md">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#FDEDEC] text-[#C8473F]">
              <HeartPulse className="nv-hero-beat size-5" strokeWidth={2} />
            </span>
            <span className="leading-tight">
              <span className="block text-[0.75rem] font-medium text-ink-3">Blood pressure</span>
              <span className="mt-0.5 block text-[1rem] font-semibold text-ink tabular-nums">
                128/82 <span className="text-[0.75rem] font-medium text-ink-3">mmHg</span>
              </span>
            </span>
            <span className="ml-1 rounded-full bg-success-bg px-2.5 py-1 text-[0.75rem] font-semibold text-success">
              Normal
            </span>
          </div>
        </div>

        {/* Desktop single refined floating proof card (bottom-left, serene & uncluttered) */}
        <div
          aria-hidden
          className="hero-pop absolute bottom-[6%] -left-5 z-10 hidden md:block lg:-left-8"
          style={delay(360)}
        >
          <div className="nv-hero-float motion-loop flex items-center gap-3.5 rounded-2xl bg-white/95 py-3 pr-5 pl-3.5 shadow-[0_22px_44px_-22px_rgb(1_43_54/0.42)] ring-1 ring-ink/6 backdrop-blur-md">
            <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-white">
              <Video className="size-[1.125rem]" strokeWidth={2} />
              <span className="absolute -right-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full bg-white">
                <span className="live-dot size-2! text-signal" />
              </span>
            </span>
            <span className="leading-snug">
              <span className="block text-[0.9375rem] font-semibold whitespace-nowrap text-ink">
                Live Smart ECG &amp; Doctor Video
              </span>
              <span className="block text-note whitespace-nowrap text-ink-3">
                KMC-registered Nivar doctor on call
              </span>
            </span>
          </div>
        </div>
      </div>

      <figcaption className="sr-only">
        Illustrative photograph of a Nivar registered nurse conducting a blood pressure check at home.
      </figcaption>
    </figure>
  );
}

/* Mobile (< 768px) gets the 3:2 landscape crop so LCP carries only what shows. */
const HERO_PHONE = [{ media: "(width < 48rem)", src: "/img/nurse-bp-home-3x2.jpg", sizes: "calc(100vw - 40px)" }] as const;
