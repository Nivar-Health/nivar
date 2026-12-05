import Image from "next/image";
import {
  Activity,
  Baby,
  Bandage,
  Bell,
  Briefcase,
  Droplet,
  FileText,
  Gauge,
  Globe,
  PackageCheck,
  Stethoscope,
  Wind,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { HealthWords } from "./health-words";
import { Container, Section, SectionTitle, revealProps } from "./primitives";
import { ContactCtas } from "./whatsapp";
import "./your-nurse.css";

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

/**
 * "Who comes to your home": the lede, the nurse's kit beside the languages they speak (HealthWords),
 * then the parents panel and the "Also for" tags.
 */
export function YourNurse() {
  return (
    <Section id="nurses" titleId="nurses-title">
      <span id="team" aria-hidden className="block scroll-mt-24" />
      <Container>
        <SectionTitle
          id="nurses-title"
          title="Who comes to your home."
          lede="Professional nurses under supervision of our doctor."
        />

        <div className="mt-5 grid grid-cols-1 gap-x-12 sm:mt-8 lg:mt-12 lg:grid-cols-12">
          <div className="lg:col-span-7">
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

          <HealthWords className="mt-5 sm:mt-8 sm:border-t sm:border-border sm:pt-7 lg:col-span-5 lg:mt-0 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10" />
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
