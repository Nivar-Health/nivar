import { BadgeCheck, ChevronRight, Clock, FileText, ShieldCheck, Zap } from "lucide-react";
import { SITE } from "@/lib/site-facts";
import type { Catalog } from "@/lib/types";
import { ArtPicture } from "./art-picture";
import { CALLBACK_HREF, Container, inr } from "./primitives";
import { QuickBookGrid, QuickBookProvider, ServiceSearch } from "./quick-book";
import { WhatsAppIcon, WhatsAppLink, whatsappHref } from "./whatsapp";
import "./hero.css";

const HERO_PHONE = [{ media: "(width < 40rem)", src: "/img/nurse-bp-home-3x2.jpg", sizes: "calc(100vw - 32px)" }] as const;
const RX_MESSAGE = "Hi Nivar, I have a prescription. Can you help?";
const RX_NEED = { "data-need": "I have a prescription. Please call me about it.", "data-need-label": "A prescription" };

function RxBody({ hasWa }: { hasWa: boolean }) {
  return (
    <>
      <span
        aria-hidden
        className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-aqua text-primary"
      >
        <FileText className="size-5" strokeWidth={2} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] leading-snug font-semibold text-ink">Got a prescription?</span>
        <span className="mt-0.5 block text-[0.8125rem] leading-snug text-ink-2">
          {hasWa ? "Send a photo — we'll share price & next slot" : "Share it — we'll find what you need"}
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4.5 shrink-0 text-primary" strokeWidth={2.25} />
    </>
  );
}

/**
 * Mobile-first, app-native Hero inspired by Immidit & Tez Health:
 * 1. Interactive service search bar
 * 2. Full-bleed rounded photo Hero Card with live area pill, crisp headline, prominent Book Now CTA & upfront trust footer
 * 3. 3-column Trust Metrics Card (~30 min callback · 100% RN · ₹0 Travel)
 * 4. "Got a prescription?" quick-action row card
 * 5. Minimalist Quick Book category grid (only the 6 essential categories, including ECG) with tap-to-book bottom sheet
 */
export function Hero({ catalog }: { catalog: Pick<Catalog, "packages" | "services"> }) {
  const wa = whatsappHref();
  const rxWa = whatsappHref(RX_MESSAGE);
  const minPkg = catalog.packages.length ? Math.min(...catalog.packages.map((p) => p.price)) : null;

  return (
    <section
      id="top"
      aria-labelledby="hero-title"
      className="nv-hero-surface relative isolate scroll-mt-24 overflow-x-clip"
    >
      <Container className="pt-[calc(4.75rem+env(safe-area-inset-top))] pb-7 sm:pt-24 sm:pb-10 lg:pt-24 lg:pb-12">
        <QuickBookProvider catalog={catalog}>
          <div className="flex flex-col gap-3.5 sm:gap-4">
            {/* 1. App-style service search pill */}
            <ServiceSearch />

            {/* 2. Immidit-inspired Hero Banner Card */}
            <div className="nv-hero-banner relative isolate overflow-hidden rounded-[1.5rem] bg-pond text-white shadow-[0_20px_44px_-24px_rgb(1_43_54/0.55)] [--ring:var(--mint-glow)] sm:rounded-[1.75rem]">
              {/* Real home-care photo as atmospheric card background (LCP eager) */}
              <div aria-hidden className="absolute inset-0 -z-20">
                <ArtPicture
                  alt=""
                  sources={HERO_PHONE}
                  fallback={{ src: "/img/nurse-bp-home-3x2.jpg", sizes: "(min-width: 1024px) 1200px, 100vw" }}
                  eager
                  imgClassName="object-cover object-[76%_24%] sm:object-[72%_28%]"
                />
              </div>
              {/* Rich directional pine-teal gradient scrim: razor-sharp white copy on left, warm human scene visible on right */}
              <div aria-hidden className="nv-hero-scrim absolute inset-0 -z-10" />

              <div className="relative flex min-h-[268px] flex-col justify-between px-5 pt-5 pb-5 sm:min-h-[268px] sm:max-w-[36rem] sm:px-8 sm:py-6 lg:min-h-[282px] lg:max-w-[39rem] lg:px-10 lg:py-7">
                <div>
                  {/* Live area & hours pill (Immidit green badge reference, harmonized with Nivar Teal) */}
                  <p className="inline-flex items-center gap-2 rounded-full bg-signal-ink/92 px-3 py-1 text-[0.75rem] leading-tight font-semibold text-white ring-1 ring-white/15 sm:text-[0.8125rem]">
                    <span aria-hidden className="size-1.5 rounded-full bg-trace" />
                    <span>HSR Layout · {SITE.hours.range}</span>
                  </p>

                  {/* Focusable by script only: Take a minute returns focus here when its opener is gone. */}
                  <h1
                    id="hero-title"
                    tabIndex={-1}
                    className="nv-hero-title mt-3.5 text-white focus:outline-none sm:mt-3.5"
                  >
                    <span className="block">A registered nurse</span>
                    <span className="block">at your door.</span>
                  </h1>
                </div>

                {/* Full-width prominent CTA on phones, generous pill on desktop */}
                <div className="mt-5 sm:mt-5 lg:mt-6" data-nv-hero-cta>
                  {wa ? (
                    <WhatsAppLink
                      href={wa}
                      className="nv-hero-cta-btn inline-flex h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-whatsapp px-6 text-[1.0625rem] font-semibold text-whatsapp-ink shadow-[0_12px_28px_-10px_rgb(7_59_40/0.6)] transition-[background-color,scale] duration-180 hover:bg-whatsapp-hover active:scale-[0.98] motion-reduce:active:scale-100 focus-ring sm:h-13 sm:w-auto sm:min-w-[14.5rem]"
                    >
                      <WhatsAppIcon className="size-5!" />
                      Book on WhatsApp
                    </WhatsAppLink>
                  ) : (
                    <a
                      href={CALLBACK_HREF}
                      className="nv-hero-cta-btn inline-flex h-[3.25rem] w-full items-center justify-center gap-2 rounded-2xl bg-marigold px-6 text-[1.0625rem] font-semibold text-ink shadow-[0_12px_28px_-10px_rgb(176_104_10/0.65)] transition-[background-color,scale] duration-180 hover:bg-marigold-hover active:scale-[0.98] motion-reduce:active:scale-100 focus-ring sm:h-13 sm:w-auto sm:min-w-[14.5rem]"
                    >
                      <Zap aria-hidden className="size-4.5 fill-current" />
                      Book Now
                    </a>
                  )}
                </div>

                {/* Transparent pricing & clinical reassurance footer */}
                <div className="mt-4 space-y-0.5 text-[0.8125rem] leading-snug sm:mt-4 sm:text-[0.875rem]">
                  <p className="font-medium text-white/96">
                    {minPkg !== null ? `From ${inr(minPkg)} · No hidden fees` : "Price told upfront · No hidden fees"}
                  </p>
                  <p className="text-white/90">Registered nurses · Doctor on video · Sealed kits</p>
                </div>
              </div>
            </div>

            {/* 3. Trust Metrics + Got a prescription? strip */}
            <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-12 lg:gap-4">
              {/* 3-Column Trust Metrics Card (Immidit reference, 100% real Nivar facts) */}
              <ul
                role="list"
                aria-label="Nivar service guarantees"
                className="grid h-full grid-cols-3 items-center divide-x divide-border rounded-2xl border border-border/90 bg-white py-3 text-center shadow-[0_2px_10px_-6px_rgb(1_43_54/0.12)] sm:py-3.5 lg:col-span-7"
              >
                <li className="flex flex-col items-center px-1.5 sm:px-2">
                  <Clock aria-hidden className="size-4 text-teal" strokeWidth={2.1} />
                  <span className="mt-1 text-[0.9375rem] leading-tight font-semibold whitespace-nowrap text-ink tabular-nums sm:mt-1.5 sm:text-base">
                    ~{SITE.callbackWithinMinutes} min
                  </span>
                  <span className="mt-0.5 text-[0.6875rem] leading-tight whitespace-nowrap text-ink-3 min-[360px]:text-[0.75rem] sm:text-[0.8125rem]">
                    Callback time
                  </span>
                </li>
                <li className="flex flex-col items-center px-1.5 sm:px-2">
                  <BadgeCheck aria-hidden className="size-4 text-teal" strokeWidth={2.1} />
                  <span className="mt-1 text-[0.9375rem] leading-tight font-semibold whitespace-nowrap text-ink sm:mt-1.5 sm:text-base">
                    100% RN
                  </span>
                  <span className="mt-0.5 text-[0.6875rem] leading-tight whitespace-nowrap text-ink-3 min-[360px]:text-[0.75rem] sm:text-[0.8125rem]">
                    Verified nurses
                  </span>
                </li>
                <li className="flex flex-col items-center px-1.5 sm:px-2">
                  <ShieldCheck aria-hidden className="size-4 text-teal" strokeWidth={2.1} />
                  <span className="mt-1 text-[0.9375rem] leading-tight font-semibold whitespace-nowrap text-ink tabular-nums sm:mt-1.5 sm:text-base">
                    ₹0 Extra
                  </span>
                  <span className="mt-0.5 text-[0.6875rem] leading-tight whitespace-nowrap text-ink-3 min-[360px]:text-[0.75rem] sm:text-[0.8125rem]">
                    No travel fee
                  </span>
                </li>
              </ul>

              {/* "Got a prescription?" Quick Action Card (Immidit reference) */}
              {rxWa ? (
                <WhatsAppLink
                  href={rxWa}
                  className="nv-hero-rx flex h-full items-center gap-3.5 rounded-2xl border border-border/90 bg-white px-4 py-3 shadow-[0_2px_10px_-6px_rgb(1_43_54/0.12)] transition-[border-color,scale,background-color] duration-180 hover:border-border-strong active:scale-[0.985] active:bg-mist motion-reduce:active:scale-100 focus-ring lg:col-span-5"
                >
                  <RxBody hasWa />
                </WhatsAppLink>
              ) : (
                <a
                  href={CALLBACK_HREF}
                  {...RX_NEED}
                  className="nv-hero-rx flex h-full items-center gap-3.5 rounded-2xl border border-border/90 bg-white px-4 py-3 shadow-[0_2px_10px_-6px_rgb(1_43_54/0.12)] transition-[border-color,scale,background-color] duration-180 hover:border-border-strong active:scale-[0.985] active:bg-mist motion-reduce:active:scale-100 focus-ring lg:col-span-5"
                >
                  <RxBody hasWa={false} />
                </a>
              )}
            </div>

            {/* 4. Minimalist Essential Categories — Tez Health & Immidit Quick Book */}
            <QuickBookGrid />
          </div>
        </QuickBookProvider>
      </Container>
    </section>
  );
}
