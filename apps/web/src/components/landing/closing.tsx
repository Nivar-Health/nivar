import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Phone, PhoneCall, Stethoscope, type LucideIcon } from "lucide-react";
import { EcgLine } from "@/components/brand/ecg-line";
import { FeedbackTrigger } from "@/components/feedback/feedback-modal";
import { bookingEnabled } from "@/lib/features";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { CallbackForm, CallbackPromiseText, EmergencyText } from "./callback-form";
import { Disclosure } from "./disclosure";
import { STAY_HEALTHY } from "./l10n";
import { MotionToggle } from "./motion-toggle";
import { CALLBACK_HREF, Container, revealProps } from "./primitives";
import { Pearl } from "./take-a-minute/pearl";
import { WhatsAppIcon, WhatsAppLink, whatsappHref } from "./whatsapp";
import "./closing.css";

const CALLBACK_POINTS: { key: string; icon: LucideIcon; text: ReactNode }[] = [
  {
    key: "call",
    icon: Phone,
    text: (
      <span>
        <CallbackPromiseText />
      </span>
    ),
  },
  { key: "help", icon: Stethoscope, text: "Upfront price confirmed before booking." },
];

const INLINE_LINK =
  "relative rounded-sm font-semibold underline underline-offset-2 focus-ring before:absolute before:-inset-x-3 before:-inset-y-3.5";
const POINT_ICON =
  "flex size-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-mint-glow ring-1 ring-white/15";

/* ------------------------------------------------------------------------- */
/* Callback                                                                  */
/* ------------------------------------------------------------------------- */

export function Callback() {
  const wa = whatsappHref();
  return (
    <section
      id="callback"
      aria-labelledby="callback-title"
      className="scroll-mt-[calc(2.5rem+env(safe-area-inset-top,0px))] py-10 sm:scroll-mt-4 sm:py-20 lg:scroll-mt-0 lg:py-24"
    >
      <Container>
        <div className="theme-pine relative isolate overflow-clip rounded-[1.5rem] bg-[linear-gradient(150deg,var(--jade)_0%,var(--pond-2)_50%,var(--pond)_100%)] px-3.5 pt-7 pb-6 sm:rounded-[2rem] sm:p-10 lg:p-14">
          <div
            aria-hidden
            className="absolute -top-40 -left-40 -z-10 size-[520px] rounded-full bg-[radial-gradient(closest-side,rgb(142_211_224/0.22),transparent)]"
          />
          <div
            aria-hidden
            className="absolute -right-32 -bottom-48 -z-10 size-[480px] rounded-full bg-[radial-gradient(closest-side,rgb(142_211_224/0.12),transparent)]"
          />
          <div className="grid gap-5 sm:gap-8 lg:grid-cols-12 lg:grid-rows-[auto_1fr_auto] lg:gap-x-12 lg:gap-y-8">
            <div className="px-1 sm:px-0 lg:col-span-5 lg:pt-4">
              <h2 id="callback-title" className="text-h2 text-balance text-white">
                <span className="nv-cb-ask">Want us to call you?</span>
                <span className="nv-cb-sent">We will call you.</span>
              </h2>
              <p className="mt-3 max-w-[44ch] text-lede text-pretty text-on-pine sm:mt-4">
                Unsure what to book, outside HSR Layout, or arranging care from abroad? Leave your details.
              </p>
            </div>
            <div
              className={cn(
                "relative hidden aspect-[4/3] h-full max-w-full min-h-36 justify-self-start overflow-hidden rounded-3xl bg-white/8 ring-1 ring-white/10 lg:col-span-5 lg:row-start-2",
                wa ? "xl:block" : "lg:block",
              )}
            >
              <Image
                src="/img/care-coordinator.jpg"
                alt="A care coordinator wearing a headset takes notes at a desk"
                fill
                sizes="(min-width: 1024px) 400px, 0px"
                className="object-cover"
              />
            </div>
            <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-7 lg:col-start-6 lg:row-span-3 lg:row-start-1">
              <div className="theme-light rounded-[1.25rem] bg-white p-4 text-ink shadow-[0_40px_80px_-40px_rgb(0_0_0/0.55)] sm:rounded-3xl sm:p-8">
                <CallbackForm />
              </div>
              <p className="nv-cb-emergency px-1 text-small text-pretty text-on-pine sm:px-0">
                <EmergencyText tone="dark" />
              </p>
            </div>
            <ul
              className={cn(
                "flex flex-col gap-4 px-1 sm:px-0 lg:col-span-5 lg:row-start-3",
                !wa && !SITE.phone && "max-sm:hidden",
              )}
            >
              {CALLBACK_POINTS.map(({ key, icon: Icon, text }) => (
                <li key={key} className="flex items-center gap-3.5 text-body text-pretty text-white max-sm:hidden">
                  <span className={POINT_ICON}>
                    <Icon aria-hidden className="size-[1.125rem]" />
                  </span>
                  {text}
                </li>
              ))}
              {wa && (
                <li className="flex items-center gap-3.5 text-body text-pretty text-white">
                  <span className={POINT_ICON}>
                    <WhatsAppIcon className="size-[1.125rem]" />
                  </span>
                  <span>
                    Prefer WhatsApp?{" "}
                    <WhatsAppLink href={wa} className={`${INLINE_LINK} text-mint-glow`}>
                      Chat with us
                    </WhatsAppLink>
                  </span>
                </li>
              )}
              {SITE.phone && (
                <li className="flex items-center gap-3.5 text-body text-pretty text-white">
                  <span className={POINT_ICON}>
                    <PhoneCall aria-hidden className="size-[1.125rem]" />
                  </span>
                  <span>
                    Prefer to call?{" "}
                    <a href={`tel:${SITE.phone.tel}`} className={`${INLINE_LINK} text-mint-glow tabular-nums`}>
                      {SITE.phone.display}
                    </a>
                  </span>
                </li>
              )}
            </ul>
          </div>
        </div>
      </Container>
    </section>
  );
}

/* ------------------------------------------------------------------------- */
/* Footer                                                                    */
/* ------------------------------------------------------------------------- */

const FOOTER_WHATSAPP_MESSAGE = "Hi Nivar, I have a question about home health visits in Bengaluru.";

type FooterItem =
  | { label: string; href: `/#${string}` }
  | { label: string; route: string }
  | { label: string; whatsapp: string }
  | { label: string; minute: true };

function getFooterColumns(): { id: `foot-${string}`; heading: string; items: FooterItem[] }[] {
  const wa = whatsappHref(FOOTER_WHATSAPP_MESSAGE);
  return [
    {
      id: "foot-explore",
      heading: "Explore",
      items: [
        { label: "Services", href: "/#services" },
        { label: "How it works", href: "/#how-it-works" },
        { label: "Your nurse", href: "/#nurses" },
        { label: "Check-ups", href: "/#check-ups" },
        { label: "Health guide", route: "/health-guide" },
        { label: "Take a minute", minute: true },
      ],
    },
    {
      id: "foot-care",
      heading: "Care at home",
      items: [
        { label: "Smart ECG", route: "/book?service=ECG" },
        { label: "Injections & vaccines", route: "/book?mode=rx&category=injections" },
        { label: "IV drips", route: "/book?mode=rx&category=iv-drips" },
        { label: "Wound care", route: "/book?mode=rx&category=wound-care" },
        { label: "Blood tests", route: "/book?mode=rx&category=blood-tests" },
      ],
    },
    {
      id: "foot-help",
      heading: "Get help",
      items: [
        { label: "Book a visit", route: "/book" },
        { label: "Questions", href: "/#faq" },
        { label: "For parents", href: "/#for-parents" },
        { label: "Request a callback", href: `/${CALLBACK_HREF}` },
        ...(wa ? [{ label: "WhatsApp us", whatsapp: wa }] : []),
        ...(bookingEnabled ? [{ label: "Log in", route: "/login" }] : []),
      ],
    },
  ];
}

const FOOTER_LINK =
  "nv-foot-link -mx-2.5 inline-flex min-h-11 items-center gap-2 rounded-xl px-2.5 text-left text-small focus-ring";

function FooterLink({ item }: { item: FooterItem }) {
  if ("minute" in item) {
    return (
      <button
        type="button"
        data-minute-open=""
        data-minute-scope=""
        aria-haspopup="dialog"
        className={cn(FOOTER_LINK, "cursor-pointer")}
      >
        {item.label}
        <Pearl size={12} data-minute-origin="" />
      </button>
    );
  }
  if ("whatsapp" in item) {
    return (
      <WhatsAppLink
        href={item.whatsapp}
        className={cn(FOOTER_LINK, "font-medium text-on-pine hover:text-white active:text-white")}
      >
        <WhatsAppIcon className="size-4 text-whatsapp" />
        {item.label}
      </WhatsAppLink>
    );
  }
  if ("route" in item) {
    return (
      <Link href={item.route} className={FOOTER_LINK}>
        {item.label}
      </Link>
    );
  }
  return (
    <Link href={item.href} className={FOOTER_LINK}>
      {item.label}
    </Link>
  );
}

export function SiteFooter() {
  const footerColumns = getFooterColumns();
  return (
    <footer className="theme-pine band-pond relative isolate overflow-hidden max-sm:pb-[calc(5.25rem+env(safe-area-inset-bottom))]">
      <h2 className="sr-only">Site footer</h2>
      <Container className="pt-10 pb-6 sm:pt-16 sm:pb-8 lg:pt-24">
        <div className="grid gap-8 sm:gap-12 lg:grid-cols-12 lg:gap-x-12">
          <div className="lg:col-span-5">
            <p className="text-cta max-w-[15ch] text-balance text-white">Nursing care at home.</p>
            <p className="mt-3 max-w-[34ch] text-body text-pretty text-on-pine-2 sm:mt-4">
              Full-time KSNC nurses in HSR&nbsp;Layout, {SITE.city}.
            </p>
            <p className="nv-foot-hello mt-3.5 text-body font-medium text-mint-glow sm:mt-5">
              {STAY_HEALTHY.map((p) => (
                <span key={p.lang} lang={p.lang}>
                  {p.text}
                </span>
              ))}
            </p>
          </div>
          <nav aria-label="Footer" className="lg:col-span-7 lg:pt-2">
            <ul role="list" className="nv-disc-group--dark nv-foot-groups sm:grid sm:grid-cols-3 sm:gap-x-4">
              {footerColumns.map((col) => (
                <li key={col.id}>
                  <Disclosure
                    id={col.id}
                    collapse="phone"
                    variant="dark"
                    title={col.heading}
                    head={<h3 className="text-sm font-semibold text-white">{col.heading}</h3>}
                  >
                    <ul className="grid gap-1.5 max-sm:pt-2 sm:mt-2.5">
                      {col.items.map((item) => (
                        <li key={item.label} className="flex">
                          <FooterLink item={item} />
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div {...revealProps(0)} className="mt-8 sm:mt-14">
          <EcgLine draw beats={3} thin className="h-9 sm:hidden" strokeClassName="stroke-mint-glow/50" />
          <EcgLine draw beats={6} thin className="hidden h-12 sm:block" strokeClassName="stroke-mint-glow/50" />
        </div>

        <div className="mt-6 flex flex-col gap-4 sm:mt-8 sm:gap-5">
          <p className="flex w-fit items-start gap-2.5 rounded-2xl bg-white/8 px-4 py-3 text-small text-pretty text-white ring-1 ring-white/12">
            <Phone aria-hidden className="mt-0.5 size-4 shrink-0 text-mint-glow" />
            <span>
              <EmergencyText text={SITE.emergency.full} tone="dark" />
            </span>
          </p>
          <div className="flex flex-col gap-2 text-sm text-on-pine-3 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
            <p className="text-pretty">
              General guidance, not a diagnosis. Illustrative photos.
            </p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 lg:shrink-0">
              <Link
                href="/terms"
                className="nv-foot-link -mx-2 inline-flex min-h-11 items-center rounded-xl px-2 text-sm focus-ring"
              >
                Terms &amp; Conditions
              </Link>
              <Link
                href="/privacy"
                className="nv-foot-link -mx-2 inline-flex min-h-11 items-center rounded-xl px-2 text-sm focus-ring"
              >
                Privacy Policy
              </Link>
              <FeedbackTrigger
                variant="compact"
                tone="dark"
                source="landing_footer"
                label="Share feedback"
              />
              <p className="whitespace-nowrap">
                {SITE.legalName}, {SITE.city}
              </p>
              <MotionToggle className="nv-foot-link -mx-2.5 shrink-0 cursor-pointer rounded-xl px-2.5 [&_svg]:size-3.5" />
            </div>
          </div>
        </div>
      </Container>

      <div
        aria-hidden
        className="pointer-events-none relative -mt-6 flex flex-col justify-end overflow-hidden select-none sm:-mt-10"
      >
        <p className="mx-auto max-w-[1600px] translate-y-[16%] bg-[linear-gradient(180deg,rgb(255_255_255/0.22)_0%,rgb(255_255_255/0.07)_50%,rgb(255_255_255/0)_82%)] bg-clip-text px-2 text-center text-[clamp(7rem,37vw,42rem)] leading-[0.85] font-semibold tracking-[-0.07em] text-transparent">
          nivar
          <span className="bg-[linear-gradient(180deg,rgb(142_211_224/0.55)_0%,rgb(142_211_224/0.12)_60%,rgb(142_211_224/0)_90%)] bg-clip-text">.</span>
        </p>
      </div>
    </footer>
  );
}
