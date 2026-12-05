import type { CSSProperties } from "react";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  CalendarCheck2,
  FileText,
  MapPin,
  ShieldCheck,
  Video,
} from "lucide-react";
import Link from "next/link";
import { campPilotMode } from "@/lib/features";
import { SITE } from "@/lib/site-facts";
import type { Catalog } from "@/lib/types";
import { ArtPicture } from "./art-picture";
import { CALLBACK_HREF, Container, buttonClass, inr } from "./primitives";
import { WhatsAppIcon, WhatsAppLink, whatsappHref } from "./whatsapp";
import "./hero.css";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * Editorial, decluttered Nivar Teal daylight Hero:
 * - Clean top Society Health Camp pill (non-cluttered, direct link to /camp/salarpuria-sanctity)
 * - Sharp H1 + concise clinical lede
 * - Focused 2-action CTA bar (Primary visit/early-access CTA + Upload prescription)
 * - Quiet 3-metric clinical trust strip
 * - Serene arched portrait with a single calm glass verification card (no search box, no chip wall, no ripple clutter)
 */
export function Hero({ catalog }: { catalog: Pick<Catalog, "packages" | "services"> }) {
  const wa = whatsappHref();
  const minPkg = catalog.packages.length ? Math.min(...catalog.packages.map((p) => p.price)) : null;

  return (
    <section id="top" aria-labelledby="hero-title" className="relative isolate scroll-mt-24 overflow-x-clip">
      <div aria-hidden className="hero-sky absolute inset-0 -z-20" />
      <div
        aria-hidden
        className="hero-orb motion-loop -top-44 -left-32 -z-10 hidden size-[500px] bg-[radial-gradient(closest-side,rgb(142_211_224/0.38),transparent)] lg:block"
      />

      <Container className="nv-hero-pad pt-[calc(5.25rem+env(safe-area-inset-top))] pb-10 sm:pt-28 sm:pb-16 md:pt-32 md:pb-20 lg:pt-36 lg:pb-24">
        <div className="nv-hero-grid grid grid-cols-1 items-center gap-x-10 gap-y-8 md:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-x-16">
          {/* Left / Copy & Action Column */}
          <div className="@container flex flex-col items-start">
            {/* Clean, non-cluttered Health Camp announcement pill */}
            <div className="hero-in max-w-full" style={delay(0)}>
              <Link
                href="/camp/salarpuria-sanctity"
                className="nv-camp-pill group inline-flex max-w-full items-center gap-2.5 rounded-full border border-primary/15 bg-white/90 py-1.5 pr-3.5 pl-2.5 text-[0.8125rem] font-medium text-ink shadow-[0_8px_24px_-14px_rgb(1_43_54/0.3)] backdrop-blur-sm transition-[border-color,background-color,box-shadow] duration-200 hover:border-primary/35 hover:bg-white hover:shadow-[0_10px_28px_-14px_rgb(1_43_54/0.38)] focus-ring"
              >
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-aqua px-2.5 py-0.5 text-[0.75rem] font-semibold text-primary">
                  <span className="live-dot size-1.5! text-signal" aria-hidden />
                  Health Camp
                </span>
                <span className="truncate text-ink-2">
                  <span className="font-semibold text-ink">Salarpuria Sanctity</span>
                  <span className="hidden sm:inline"> · Free Vitals, CBC &amp; ECG</span>
                </span>
                <ArrowRight
                  aria-hidden
                  className="size-3.5 shrink-0 text-primary transition-transform duration-200 group-hover:translate-x-0.5"
                  strokeWidth={2.25}
                />
              </Link>
            </div>

            {/* Focusable by script only: Take a minute returns focus here when its opener is gone. */}
            <h1 id="hero-title" tabIndex={-1} className="nv-hero-title mt-5 text-ink focus:outline-none md:mt-6">
              <span className="block">A registered nurse,</span>{" "}
              <span className="block">at your door.</span>
            </h1>

            <p className="nv-hero-lede mt-4 max-w-[44ch] text-[1rem] leading-[1.6] text-pretty text-ink-2 md:mt-5 md:text-lede">
              Full-time KSNC registered nurses with live Smart ECG, digital stethoscope, and KMC-registered Nivar
              doctors on video.{" "}
              <span className="font-semibold text-ink">
                {minPkg !== null ? `Check-ups from ${inr(minPkg)} · ₹0 travel.` : "Upfront pricing · ₹0 travel."}
              </span>
            </p>

            {/* Focused Primary Action Row (shared chrome-signals observer target) */}
            <div
              data-nv-hero-cta
              className="nv-hero-actions mt-6 flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center md:mt-8"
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
                <span>{campPilotMode ? "Home-Visit Early Access" : "Book a home visit"}</span>
              </Link>

              <Link
                href="/book?mode=rx"
                className={buttonClass(
                  "secondary",
                  "nv-hero-rx h-13 w-full px-6 text-[0.9375rem] active:scale-[0.98] sm:w-auto",
                  "lg",
                )}
              >
                <FileText aria-hidden className="size-4.5 text-primary" strokeWidth={2} />
                <span>Upload prescription</span>
              </Link>
            </div>

            {/* Quiet single-line secondary contact link */}
            <div className="mt-3.5 flex items-center gap-4">
              {wa ? (
                <WhatsAppLink href={wa} className="nv-hero-link text-[0.875rem]!">
                  <WhatsAppIcon className="size-4 text-whatsapp-ink" />
                  Prefer WhatsApp? Chat with our care desk
                </WhatsAppLink>
              ) : (
                <a href={CALLBACK_HREF} className="nv-hero-link text-[0.875rem]!">
                  Unsure what to book? Request a callback
                </a>
              )}
            </div>

            {/* Clean, airy 3-metric clinical trust strip */}
            <ul
              role="list"
              aria-label="Nivar clinical guarantees"
              className="hero-in mt-7 flex w-full flex-wrap items-center gap-x-6 gap-y-2.5 border-t border-ink/10 pt-5 text-[0.8125rem] font-medium text-ink-2 md:mt-9 md:pt-6 md:text-note"
              style={delay(200)}
            >
              <li className="flex items-center gap-2">
                <BadgeCheck aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={2.1} />
                <span>Full-time KSNC RNs</span>
              </li>
              <li className="flex items-center gap-2">
                <Activity aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={2.1} />
                <span>Live Smart ECG &amp; Doctor Video</span>
              </li>
              <li className="flex items-center gap-2">
                <MapPin aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={2.1} />
                <span>
                  {SITE.area} · {campPilotMode ? "Launching Soon" : SITE.hours.short}
                </span>
              </li>
            </ul>
          </div>

          {/* Right / Visual Column */}
          <HeroPhoto />
        </div>
      </Container>
    </section>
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
