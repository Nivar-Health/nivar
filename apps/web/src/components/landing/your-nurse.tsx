import Image from "next/image";
import {
  Activity,
  Baby,
  BadgeCheck,
  Bandage,
  Bell,
  Briefcase,
  Droplet,
  FileText,
  Gauge,
  Globe,
  PackageCheck,
  ShieldPlus,
  Stethoscope,
  UserRound,
  Video,
  Wind,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { Disclosure } from "./disclosure";
import { HealthWords } from "./health-words";
import { Container, Section, SectionTitle, revealProps } from "./primitives";
import { ContactCtas } from "./whatsapp";
import "./your-nurse.css";

/** Scannable 2x2 clinical metric chips visible at a glance. */
const CREDENTIAL_CHIPS: { id: string; icon: LucideIcon; title: string; sub: string }[] = [
  {
    id: "cred-registered",
    icon: BadgeCheck,
    title: "Full-time KSNC RNs",
    sub: "Employed & protocol-trained",
  },
  {
    id: "cred-devices",
    icon: Activity,
    title: "Live Smart ECG & Steth",
    sub: "Streamed live to your doctor",
  },
  {
    id: "cred-doctor",
    icon: Video,
    title: "Doctor-Supervised Video",
    sub: "KMC doctors sign every report",
  },
  {
    id: "cred-kit",
    icon: PackageCheck,
    title: "Sealed Single-Use Kits",
    sub: "Fresh sterile pack every visit",
  },
];

/** Full clinical credentials & safety protocol kept in server-rendered HTML inside <Disclosure> for SEO & deep readers. */
const FULL_CREDENTIALS: { id: string; icon: LucideIcon; term: string; text: string }[] = [
  {
    id: "cred-registered-detail",
    icon: BadgeCheck,
    term: "Registered, full-time Nivar nurses",
    text: "Every Nivar nurse is a full-time employee registered with the Karnataka State Nursing Council (KSNC) and trained on our devices and clinical protocols before their first home visit.",
  },
  {
    id: "cred-doctor-detail",
    icon: Stethoscope,
    term: "KMC-registered doctors on video",
    text: "Our doctors are MBBS or higher and registered with the Karnataka Medical Council (KMC). One is reachable during every visit, joins on video when needed, and puts their name and registration number on your report.",
  },
  {
    id: "cred-kit-detail",
    icon: PackageCheck,
    term: "Sealed kits & prescribed medicines",
    text: "A fresh, sealed single-use kit is opened in front of you at every visit. Medicines and IV fluids are administered strictly as prescribed by a doctor.",
  },
  {
    id: "cred-plan",
    icon: ShieldPlus,
    term: "Emergency escalation & refund promise",
    text: "If a reading needs urgent attention, the doctor explains the next step on the video call, including hospital referral. Nivar is not an emergency service — call 112 or 108 in emergencies. If a nurse does not arrive, we refund you in full.",
  },
];

type Tint = "aqua" | "rose" | "marigold" | "sky";

const TINT: Record<Tint, string> = {
  aqua: "sm:bg-aqua text-primary",
  rose: "sm:bg-rose-tint text-rose-ink",
  marigold: "sm:bg-marigold-tint text-marigold-ink",
  sky: "sm:bg-sky-tint text-sky-ink",
};

const BAG: { icon: LucideIcon; name: string; tint: Tint }[] = [
  { icon: Activity, name: "Smart ECG", tint: "aqua" },
  { icon: Stethoscope, name: "Digital stethoscope", tint: "aqua" },
  { icon: Gauge, name: "BP monitor", tint: "rose" },
  { icon: Droplet, name: "Glucometer", tint: "marigold" },
  { icon: Wind, name: "Pulse oximeter", tint: "sky" },
  { icon: PackageCheck, name: "Sealed kit", tint: "aqua" },
];

const PARENT_POINTS: { icon: LucideIcon; text: string }[] = [
  { icon: Globe, text: "Book online from any city or abroad" },
  { icon: Bell, text: "Live arrival & visit status updates" },
  { icon: FileText, text: "Doctor-signed report shared with you" },
];

const ALSO_FOR: { icon: LucideIcon; text: ReactNode }[] = [
  { icon: Bandage, text: "Post-surgery recovery" },
  {
    icon: Briefcase,
    text: (
      <>
        Before or after work, <span className="whitespace-nowrap">{SITE.hours.range}</span>
      </>
    ),
  },
  { icon: Baby, text: "Child vaccines & checks" },
];

type MedicalLead = NonNullable<(typeof SITE)["medicalLead"]>;

/**
 * "Who comes to your home": scannable 2x2 clinical metric chip grid + native <Disclosure>
 * holding full KSNC/KMC/referral text in DOM for SEO, compact nurse kit badges, multilingual
 * HealthWords, and tightened ParentsPanel.
 */
export function YourNurse() {
  return (
    <Section id="nurses" titleId="nurses-title">
      <span id="team" aria-hidden className="block scroll-mt-24" />
      <Container>
        <div className="grid grid-cols-1 lg:grid-cols-12 lg:gap-x-12">
          <SectionTitle
            id="nurses-title"
            title="Who comes to your home."
            lede="Full-time KSNC nurses, backed live by a Nivar doctor."
            className="lg:col-span-7 lg:col-start-6 lg:row-start-1"
          />

          <div className="mt-5 sm:mt-8 lg:col-span-5 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mt-0">
            <div className="lg:sticky lg:top-28">
              <div className="relative aspect-[16/10] overflow-hidden rounded-[1.5rem] bg-aqua sm:aspect-[2/1] lg:aspect-[4/5] lg:max-h-[calc(100svh-8.5rem)] lg:w-full lg:rounded-[2rem]">
                <Image
                  src="/img/nurse-arrival.jpg"
                  alt="A Nivar nurse with a teal kit bag is welcomed at an apartment door by an older man"
                  fill
                  sizes="(min-width: 1024px) 480px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 40px)"
                  className="object-cover object-[50%_20%] lg:object-[50%_40%]"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 lg:col-start-6 lg:row-start-2">
            {/* Scannable 2x2 clinical credential chip grid */}
            <NurseCredentials lead={SITE.medicalLead} className="mt-5 sm:mt-8 lg:mt-10" />

            {/* Compact kit badges */}
            <div className="mt-5 sm:mt-8 lg:mt-10">
              <h3 id="nurses-bag" className="text-h4 text-ink">
                In the nurse&apos;s kit
              </h3>
              <ul
                role="list"
                aria-labelledby="nurses-bag"
                {...revealProps(0)}
                className="nv-nurse-bag mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5"
              >
                {BAG.map(({ icon: Icon, name, tint }) => (
                  <li key={name} className="nv-nurse-tool">
                    <span aria-hidden className={cn("nv-nurse-tool-icon", TINT[tint])}>
                      <Icon strokeWidth={1.9} />
                    </span>
                    <span className="nv-nurse-tool-name min-w-0 truncate text-[0.8125rem] leading-snug font-semibold text-ink sm:text-small">
                      {name}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <HealthWords className="mt-5 sm:mt-8 sm:border-t sm:border-border sm:pt-7 lg:mt-10" />
          </div>
        </div>

        <div id="for-parents" className="nv-nurse-parents mt-7 sm:mt-14 lg:mt-20">
          <span id="who-its-for" aria-hidden className="block scroll-mt-24" />
          <ParentsPanel />
        </div>

        <dl className="nv-nurse-also mt-4 sm:mt-6 lg:mt-7">
          <dt className="nv-nurse-also-term">Also for:</dt>
          {ALSO_FOR.map(({ icon: Icon, text }, i) => (
            <dd key={i} className="nv-nurse-tag">
              <Icon aria-hidden strokeWidth={2} />
              <span>{text}</span>
            </dd>
          ))}
        </dl>
      </Container>
    </Section>
  );
}

/**
 * 2x2 clinical credential metric grid + native <Disclosure> preserving full KSNC/KMC/referral text in HTML.
 */
export function NurseCredentials({ lead, className }: { lead: MedicalLead | null; className?: string }) {
  return (
    <div {...revealProps(0)} className={className}>
      <ul role="list" aria-label="Clinical standards" className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 sm:gap-3">
        {CREDENTIAL_CHIPS.map(({ id, icon: Icon, title, sub }) => (
          <li
            key={id}
            id={id}
            className="flex items-start gap-3 rounded-2xl border border-border/90 bg-white p-3.5 shadow-[0_4px_16px_-12px_rgb(1_43_54/0.16)] sm:p-4"
          >
            <span
              aria-hidden
              className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-aqua text-primary"
            >
              <Icon className="size-4.5" strokeWidth={2.1} />
            </span>
            <span className="min-w-0">
              <span className="block text-[0.9375rem] leading-snug font-semibold text-ink">{title}</span>
              <span className="mt-0.5 block text-caption leading-snug text-ink-2 sm:text-note">{sub}</span>
            </span>
          </li>
        ))}
      </ul>

      <div className="nv-disc-group mt-4">
        <Disclosure
          id="cred-details"
          title="Full clinical credentials & emergency protocol"
          meta="KSNC, KMC & refund guarantee"
          bodyClassName="flex flex-col gap-3.5 pt-1"
        >
          {lead && (
            <div id="cred-lead" className="flex items-start gap-3 rounded-xl bg-mist p-3">
              {lead.photo ? (
                <span className="relative size-12 shrink-0 overflow-hidden rounded-full bg-aqua">
                  <Image src={lead.photo} alt="" fill sizes="48px" className="object-cover" />
                </span>
              ) : (
                <UserRound aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
              )}
              <div className="min-w-0">
                <p className="font-semibold text-ink">
                  Medical Lead: {lead.name} ({lead.credentials}
                  {lead.registration ? `, ${lead.registration}` : ""})
                </p>
                <p className="mt-1 text-small text-ink-2">{lead.background}</p>
              </div>
            </div>
          )}
          <ul role="list" className="space-y-3">
            {FULL_CREDENTIALS.map(({ id, icon: Icon, term, text }) => (
              <li key={id} id={id} className="flex items-start gap-2.5">
                <Icon aria-hidden className="mt-0.5 size-4.5 shrink-0 text-primary" strokeWidth={2} />
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{term}</p>
                  <p className="mt-0.5 text-small text-ink-2">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </Disclosure>
      </div>
    </div>
  );
}

/** Tightened ParentsPanel: 3 crisp bullets + unified /book CTA and callback fallback. */
function ParentsPanel() {
  return (
    <article
      id="parents"
      aria-labelledby="parents-title"
      {...revealProps(0)}
      className="grid scroll-mt-24 grid-cols-1 overflow-hidden rounded-[1.75rem] bg-aqua p-3 sm:rounded-[2rem] sm:p-6 md:grid-cols-12 md:gap-8 lg:gap-12 lg:p-10"
    >
      <div className="relative aspect-[16/10] overflow-hidden rounded-[1.25rem] bg-aqua-2 md:col-span-6 md:aspect-square md:self-center lg:min-h-[20rem] lg:rounded-[1.5rem] min-[68.75rem]:aspect-auto min-[68.75rem]:self-stretch xl:col-span-7">
        <Image
          src="/img/nurse-family-call.jpg"
          alt="A Nivar nurse takes notes while an older couple on their sofa video-call their son"
          fill
          sizes="(min-width: 1024px) 680px, (min-width: 768px) 46vw, (min-width: 640px) calc(100vw - 96px), calc(100vw - 64px)"
          className="object-cover object-[67%_50%] sm:object-[60%_45%] md:object-[67%_50%]"
        />
      </div>

      <div className="px-2 pt-3.5 pb-1 sm:pt-6 sm:pb-2 md:col-span-6 md:self-center md:p-0 xl:col-span-5">
        <h3
          id="parents-title"
          className="text-[1.375rem] leading-[1.2] font-semibold tracking-[-0.02em] text-balance text-ink sm:text-[1.875rem] sm:leading-[1.15]"
        >
          Booking for parents from another city?
        </h3>
        <ul className="mt-3 flex flex-col gap-2 sm:mt-5 sm:gap-3">
          {PARENT_POINTS.map(({ icon: Icon, text }) => (
            <li
              key={text}
              className="flex items-center gap-3 text-small leading-[1.4] font-medium text-ink sm:text-body"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white text-primary shadow-xs sm:size-9">
                <Icon aria-hidden className="size-4" strokeWidth={2} />
              </span>
              <span className="text-pretty">{text}</span>
            </li>
          ))}
        </ul>
        <ContactCtas
          quiet
          bookHref="/book"
          bookLabel="Book for parents"
          className="mt-4 sm:mt-7"
          buttonClassName="w-full sm:w-auto"
          message="Hi Nivar, I'd like to book a home visit for my parent."
          forWho="A parent"
        />
      </div>
    </article>
  );
}
