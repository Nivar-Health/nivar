import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { Disclosure } from "./disclosure";
import { EMERGENCY_TEL_LABEL, isEmergencyNumber } from "./emergency-tel";
import { FaqAccordion, type FaqItem } from "./faq";
import { buttonClass, CALLBACK_HREF, Container, inr, revealProps, Section, SectionTitle } from "./primitives";
import { WhatsAppIcon, WhatsAppLink, whatsappHref } from "./whatsapp";

const QUESTION_MESSAGE = "Hi Nivar, I have a question about a home visit.";
const units = (s: string) => s.replace(/(\d) /g, "$1\u00a0");

const TEL_LINK =
  "relative rounded-sm font-semibold whitespace-nowrap text-ink underline underline-offset-[3px] transition-colors duration-180 before:absolute before:-inset-x-2 before:-inset-y-3 focus-ring active:bg-aqua/60 active:duration-90";

function withCallLinks(sentence: string): ReactNode {
  return sentence.split(/\b(112|108)\b/).map((part, i) =>
    isEmergencyNumber(part) ? (
      <a key={i} href={`tel:${part}`} aria-label={EMERGENCY_TEL_LABEL[part]} className={TEL_LINK}>
        {part}
      </a>
    ) : (
      part
    ),
  );
}

function More({ href, children }: { href: string; children: ReactNode }) {
  const isRoute = href.startsWith("/");
  const cls =
    "inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline decoration-primary/35 underline-offset-[3px] transition-colors duration-180 hover:decoration-current focus-ring active:bg-aqua/60 active:duration-90";
  return (
    <p className="mt-1 -mb-2.5">
      {isRoute ? (
        <Link href={href} className={cls}>
          {children}
        </Link>
      ) : (
        <a href={href} className={cls}>
          {children}
        </a>
      )}
    </p>
  );
}

function StillUnsure({ className, phone = false }: { className?: string; phone?: boolean }) {
  const wa = phone ? whatsappHref(QUESTION_MESSAGE) : null;
  if (phone && !wa) return null;
  return (
    <div
      className={cn(
        "flex-wrap items-center gap-4 rounded-2xl bg-card p-4 shadow-[0_0_0_1px_rgb(1_58_72/0.06)]",
        phone && "sm:gap-5 sm:px-6 sm:py-5",
        className,
      )}
    >
      <span className="relative size-16 shrink-0 overflow-hidden rounded-full bg-aqua-2">
        <Image src="/img/care-coordinator-1x1.jpg" alt="" fill sizes="64px" className="object-cover" />
      </span>
      <div className={cn("min-w-[10rem] flex-1", phone && "sm:flex sm:items-center sm:gap-6")}>
        <p className={cn("text-small text-balance text-ink-2 sm:text-body", phone && "sm:flex-1")}>
          <span className="font-semibold text-ink">Still unsure?</span>{" "}
          {wa ? "Ask us on WhatsApp." : "Talk to a care coordinator."}
        </p>
        {wa ? (
          <WhatsAppLink href={wa} className={buttonClass("whatsapp", "mt-3 max-w-full sm:mt-0")}>
            <WhatsAppIcon className="size-4.5!" />
            Ask on WhatsApp
          </WhatsAppLink>
        ) : (
          <a href={CALLBACK_HREF} className={buttonClass("secondary", "mt-3 max-w-full")}>
            Request a callback
          </a>
        )}
      </div>
    </div>
  );
}

function checkupPrices(from: number | null, complete: number | null): string | null {
  const completeIs = complete === null ? null : `Complete Home Check-up is ${inr(complete)}`;
  if (from === null) return completeIs && `The ${completeIs}.`;
  return `Health check-ups start at ${inr(from)}${completeIs ? `, and the ${completeIs}` : ""}.`;
}

export type PlainFaqEntry = { id: string; question: string; answer: string };

/**
 * Plain-text Q&As for all 11 questions — shared with page.tsx to emit 100% consistent FAQPage JSON-LD.
 */
export function buildFaqPlainEntries(fromPrice: number | null, completePrice: number | null): PlainFaqEntry[] {
  const wa = Boolean(SITE.whatsapp);
  const channel = wa ? "on WhatsApp or when we call you" : "before confirming your visit";
  const prices = checkupPrices(fromPrice, completePrice);

  return [
    {
      id: "faq-services",
      question: "What can a Nivar nurse do at home?",
      answer:
        "Smart ECG reviewed live by a Nivar doctor, prescribed injections (IM/IV) and vaccines such as B12 or tetanus, prescribed IV drips, sterile wound dressings and post-surgery care, health check-ups with vitals, blood sugar, SpO2 and digital stethoscope, and home blood sample collection for our partner lab. A Nivar doctor joins on video when needed.",
    },
    {
      id: "faq-cost",
      question: "How much does it cost?",
      answer: `${prices ? `${prices} ` : ""}For injections, drips, dressings and blood tests, we confirm the full price ${channel}. There is no travel charge, no surge pricing, and no hidden doctor's fee.`,
    },
    {
      id: "faq-soon",
      question: "How quickly can a nurse come?",
      answer: `Book online or request a callback. ${SITE.firstCall.whoCapital} confirms within ${SITE.callbackWithin}, ${SITE.hours.inSentence}, and your nurse arrives at your chosen slot.`,
    },
    {
      id: "faq-prescription",
      question: "Do I need a prescription?",
      answer:
        "For injections and IV drips, yes: our nurses administer medicines strictly as prescribed by a doctor. Upload a photo of your prescription when booking; if you do not have one, a Nivar doctor can explain your options.",
    },
    {
      id: "faq-team",
      question: "Who are the nurses and doctors?",
      answer:
        "Our nurses are full-time Nivar employees registered with the Karnataka State Nursing Council (KSNC) and trained on our devices and protocols. Our doctors are MBBS or higher, registered with the Karnataka Medical Council (KMC), and sign every report with their name and registration number.",
    },
    {
      id: "faq-abnormal",
      question: "What happens if a reading is abnormal?",
      answer: `The doctor sees readings live and asks the nurse to repeat measurements if needed. If anything needs urgent attention, the doctor tells you on video and explains the next step, including a hospital referral. ${SITE.emergency.short}`,
    },
    {
      id: "faq-area",
      question: "Where and when do you visit?",
      answer: `Homes in ${SITE.area}, ${SITE.city}, ${SITE.hours.inSentence}. If you live slightly further away, ask us via callback and we will check availability.`,
    },
    {
      id: "faq-pay",
      question: "How do I pay?",
      answer: SITE.payment.faq,
    },
    {
      id: "faq-report",
      question: "When do I get my report?",
      answer: `After the visit, ${SITE.report.channel}. For check-ups it arrives ${SITE.report.checkup}, reviewed and signed by your Nivar doctor, and can also be shared with family members.`,
    },
    {
      id: "faq-data",
      question: "Who can see my health data?",
      answer:
        "You, anyone you ask us to share it with, the nurse and doctor caring for your visit, and our partner lab for blood tests. Data is encrypted in transit and at rest, stored in India, and never sold or shared with insurers or advertisers.",
    },
    {
      id: "faq-cancel",
      question: "Can I cancel or reschedule?",
      answer: `Yes, free of charge until ${SITE.cancellationUntil}. After that, a visit fee applies.`,
    },
  ];
}

export function FaqSection({ fromPrice, completePrice }: { fromPrice: number | null; completePrice: number | null }) {
  const wa = Boolean(SITE.whatsapp);
  const channel = wa ? "on WhatsApp or when we call you" : "before confirming your visit";
  const prices = checkupPrices(fromPrice, completePrice);

  // Top 6 high-intent questions visible immediately; remaining 5 in a native <Disclosure> so all 11 stay in DOM.
  const primaryItems: FaqItem[] = [
    {
      id: "faq-services",
      q: "What can a Nivar nurse do at home?",
      a: (
        <>
          <ul className="list-disc space-y-1.5 pl-5 marker:text-primary/50">
            <li>Smart ECG at home, reviewed live by a Nivar doctor</li>
            <li>Injections (IM/IV) and vaccines such as B12 or tetanus</li>
            <li>Prescribed IV drips and infusions</li>
            <li>Sterile wound dressings and post-surgery care</li>
            <li>Health check-ups with vitals, sugar, SpO2 and digital stethoscope</li>
            <li>Home blood sample collection for our accredited partner lab</li>
          </ul>
          <p className="mt-3">A Nivar doctor joins on video whenever needed.</p>
          <More href="#services">See all services</More>
        </>
      ),
    },
    {
      id: "faq-cost",
      q: "How much does it cost?",
      a: (
        <>
          <p>
            {prices
              ? `${prices} For injections, drips, dressings and blood tests, we confirm the full price ${channel}.`
              : `We confirm the full price ${channel}.`}{" "}
            There is ₹0 travel charge, no surge pricing, and no hidden doctor&apos;s fee.
          </p>
          <More href="#check-ups">See check-up prices</More>
        </>
      ),
    },
    {
      id: "faq-soon",
      q: "How quickly can a nurse come?",
      a: (
        <>
          <p>
            Book online in under a minute or request a callback. {SITE.firstCall.whoCapital} confirms within{" "}
            {units(SITE.callbackWithin)}, {units(SITE.hours.inSentence)}, and your nurse arrives at your chosen slot.
          </p>
          <More href="/book">Book a visit</More>
        </>
      ),
    },
    {
      id: "faq-prescription",
      q: "Do I need a prescription?",
      a: (
        <>
          <p>
            For injections and IV drips, yes: our nurses give medicines strictly as prescribed by a doctor. Upload a
            photo of your prescription when booking — if you do not have one, our doctor can explain options.
          </p>
          <More href="/book?mode=rx">Upload a prescription</More>
        </>
      ),
    },
    {
      id: "faq-team",
      q: "Who are the nurses and doctors?",
      a: (
        <>
          <p>
            Our nurses are full-time employees registered with the Karnataka State Nursing Council (KSNC) and trained
            on our devices and protocols. Our doctors are MBBS or higher, registered with the Karnataka Medical Council
            (KMC), and sign every report with their name and registration number.
          </p>
          <More href="#nurses">Meet your nurse</More>
        </>
      ),
    },
    {
      id: "faq-abnormal",
      q: "What happens if a reading is abnormal?",
      a: (
        <p>
          The doctor sees readings live and asks the nurse to repeat measurements if needed. If something needs urgent
          attention, the doctor tells you on video and explains the next step, including a hospital referral.{" "}
          {withCallLinks(SITE.emergency.short)}
        </p>
      ),
    },
  ];

  const moreItems: FaqItem[] = [
    {
      id: "faq-area",
      q: "Where and when do you visit?",
      a: (
        <p>
          Homes in {SITE.area}, {SITE.city}, {units(SITE.hours.inSentence)}. Slightly further away? Request a callback
          and we will check if our team can reach you.
        </p>
      ),
    },
    {
      id: "faq-pay",
      q: "How do I pay?",
      a: <p>{SITE.payment.faq}</p>,
    },
    {
      id: "faq-report",
      q: "When do I get my report?",
      a: (
        <p>
          After the visit, {SITE.report.channel}. For a check-up it arrives {SITE.report.checkup}: reviewed and signed
          by your Nivar doctor, and shareable with family members too.
        </p>
      ),
    },
    {
      id: "faq-data",
      q: "Who can see my health data?",
      a: (
        <p>
          You, anyone you ask us to share it with, the nurse and doctor caring for your visit, and our partner lab for
          blood tests. Readings are encrypted in transit and at rest, stored in India, and never sold to insurers or
          advertisers.
        </p>
      ),
    },
    {
      id: "faq-cancel",
      q: "Can I cancel or reschedule?",
      a: (
        <>
          <p>
            Yes, free of charge until {SITE.cancellationUntil}. After that, a visit fee applies.
          </p>
          <More href={CALLBACK_HREF}>Request a callback</More>
        </>
      ),
    },
  ];

  return (
    <Section id="faq" tone="aqua" titleId="faq-title">
      <Container>
        <div className="grid gap-5 sm:gap-10 lg:grid-cols-12 lg:gap-x-12">
          <div className="lg:col-span-5">
            <div className="lg:sticky lg:top-28">
              <SectionTitle
                id="faq-title"
                title="Questions, answered plainly."
                lede="Key details before your first visit."
              />
              <StillUnsure className="mt-8 hidden lg:flex" />
            </div>
          </div>
          <div {...revealProps(1)} className="lg:col-span-7">
            <FaqAccordion items={primaryItems} />
            <div className="mt-3">
              <Disclosure
                id="faq-more"
                variant="card"
                title="Show 5 more questions"
                meta="Area, payment, reports, privacy & cancellation"
                bodyClassName="max-w-none! pt-1"
              >
                <FaqAccordion items={moreItems} />
              </Disclosure>
            </div>
            <StillUnsure phone className="mt-5 flex lg:hidden" />
          </div>
        </div>
      </Container>
    </Section>
  );
}
