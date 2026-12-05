import { ArrowRight, Building2, CalendarCheck2, CheckCircle2, MapPin, ShieldCheck, Stethoscope } from "lucide-react";
import Link from "next/link";
import { FreeVitalsImportance } from "@/components/camp/free-vitals-importance";
import { LiveDoctorConsultShowcase } from "@/components/camp/live-doctor-consult-showcase";
import { getCatalog } from "@/components/landing/catalog";
import { CheckUps } from "@/components/landing/check-ups";
import { Callback } from "@/components/landing/closing";
import { Comparison } from "@/components/landing/comparison";
import { FaqSection, buildFaqPlainEntries } from "@/components/landing/faq-section";
import { HealthGuideStrip } from "@/components/landing/health-tips";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Container, buttonClass } from "@/components/landing/primitives";
import { pageMetadata } from "@/components/landing/seo";
import { Services } from "@/components/landing/services";
import { YourNurse } from "@/components/landing/your-nurse";
import { campPilotMode } from "@/lib/features";
import { SITE } from "@/lib/site-facts";
import type { Package, Service } from "@/lib/types";

export const metadata = pageMetadata({
  title: "Nurse at home in HSR Layout, Bengaluru | Nivar Health",
  absoluteTitle: true,
  description:
    "Full-time registered nurses at your home in HSR Layout, Bengaluru, for Smart ECG, injections, IV drips, dressings, blood tests and check-ups.",
  path: "/",
});

function buildStructuredData(
  packages: Package[],
  services: Service[],
  fromPrice: number | null,
  completePrice: number | null,
) {
  const origin = (process.env.NEXT_PUBLIC_SITE_URL || SITE.url).replace(/\/+$/, "");
  const faqEntries = buildFaqPlainEntries(fromPrice, completePrice);

  const packageOffers = packages.map((pkg) => ({
    "@type": "Offer",
    name: pkg.name,
    description: pkg.tagline || pkg.description,
    price: pkg.price,
    priceCurrency: "INR",
    availability: "https://schema.org/InStock",
    url: `${origin}/book?package=${encodeURIComponent(pkg.slug)}`,
  }));

  const serviceOffers = services.map((svc) => {
    const isQuote = svc.pricingMode === "quote_required" || svc.price <= 0;
    return {
      "@type": "Offer",
      name: svc.name,
      description: svc.description,
      ...(isQuote ? {} : { price: svc.price, priceCurrency: "INR" }),
      availability: "https://schema.org/InStock",
      url: isQuote
        ? `${origin}/book?mode=rx`
        : `${origin}/book?service=${encodeURIComponent(svc.code)}`,
    };
  });

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": ["MedicalBusiness", "LocalBusiness"],
        "@id": `${origin}/#business`,
        name: SITE.legalName,
        url: `${origin}/`,
        image: `${origin}/img/og-home.jpg`,
        description:
          "At-home nursing by full-time KSNC registered nurses in HSR Layout, Bengaluru, with live Smart ECG, digital stethoscope, and KMC-registered Nivar doctors on video.",
        medicalSpecialty: "Nursing",
        priceRange: fromPrice !== null ? `₹${fromPrice}+` : "₹",
        address: {
          "@type": "PostalAddress",
          addressLocality: "HSR Layout, Bengaluru",
          addressRegion: "Karnataka",
          addressCountry: "IN",
        },
        areaServed: {
          "@type": "Place",
          name: `${SITE.area}, ${SITE.city}, Karnataka, India`,
        },
        openingHoursSpecification: [
          {
            "@type": "OpeningHoursSpecification",
            dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
            opens: "07:00",
            closes: "20:00",
          },
        ],
        hasOfferCatalog: {
          "@type": "OfferCatalog",
          name: "Nivar Health Home Nursing & Check-up Catalog",
          itemListElement: [...packageOffers, ...serviceOffers],
        },
      },
      {
        "@type": "FAQPage",
        "@id": `${origin}/#faq-schema`,
        mainEntity: faqEntries.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };
}

/**
 * One cohesive, high-scannability landing page:
 * Hero -> Services -> How It Works -> Your Nurse -> Comparison -> Check-Ups + LivePanel -> FAQ -> Callback -> HealthGuideStrip.
 */
export default async function HomePage() {
  const catalog = await getCatalog();
  const { packages, services } = catalog;
  const fromPrice = packages.length ? Math.min(...packages.map((p) => p.price)) : null;
  const completePrice = packages.find((p) => p.slug === "complete-home-checkup")?.price ?? null;
  const structuredData = buildStructuredData(packages, services, fromPrice, completePrice);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
        }}
      />
      <Hero catalog={catalog} />
      {campPilotMode && (
        <section
          id="community-camp"
          aria-labelledby="community-camp-heading"
          className="scroll-mt-24 border-y border-border/80 bg-[linear-gradient(180deg,var(--aqua)_0%,color-mix(in_srgb,var(--background)_92%,var(--aqua))_100%)] py-10 sm:py-14 lg:py-16"
        >
          <Container className="space-y-8 sm:space-y-10">
            {/* Audience-aware Community Proof & Dual-Path Header */}
            <div className="space-y-6">
              <div className="max-w-3xl space-y-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/15 bg-white/90 px-3 py-1 text-caption font-semibold text-primary shadow-xs">
                  <MapPin aria-hidden className="size-3.5" strokeWidth={2.2} />
                  Nivar in Action · Bengaluru Communities
                </span>
                <h2
                  id="community-camp-heading"
                  className="font-display text-2xl leading-tight font-semibold tracking-tight text-ink sm:text-3xl"
                >
                  Experience Nivar&apos;s clinical care firsthand — right in your neighbourhood
                </h2>
                <p className="text-small leading-relaxed text-ink-2 sm:text-base">
                  While our full at-home nursing visits prepare to open across Bengaluru, our full-time KSNC nurses and
                  KMC-registered doctors are actively hosting preventive Society Health Camps — starting with{" "}
                  <strong className="font-semibold text-ink">Salarpuria Sanctity</strong>.
                </p>
              </div>

              {/* Dual-Audience Zero-Dead-End Path Cards */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Audience 1: Salarpuria Sanctity Residents */}
                <div className="theme-pine flex min-w-0 flex-col justify-between gap-5 rounded-[1.5rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_62%,#012B36_100%)] p-5 text-white shadow-[0_20px_42px_-24px_rgb(1_43_54/0.52)] ring-1 ring-white/15 sm:p-6">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/14 px-2.5 py-1 text-caption font-semibold text-mint-glow ring-1 ring-white/15">
                        <span className="live-dot size-1.5! text-trace" aria-hidden />
                        Sun, 6 Dec · Salarpuria Sanctity Residents
                      </span>
                      <span className="rounded-full bg-white/10 px-2.5 py-1 text-caption font-semibold text-white">
                        7 AM – 5 PM IST · ₹0 Online
                      </span>
                    </div>
                    <h3 className="font-display text-xl leading-snug font-semibold text-white sm:text-2xl">
                      Salarpuria Sanctity Society Health Camp
                    </h3>
                    <p className="text-xs font-semibold text-mint-glow">
                      Sunday, 6 Dec 2026 · 7:00 AM – 5:00 PM IST
                    </p>
                    <p className="text-small leading-relaxed text-on-pine">
                      Free 5-parameter vitals screening, Free ECG (worth ₹399), 100 complimentary CBC blood tests
                      (first-come, first-served), free live online Nivar doctor consult, and subsidized NABL packages
                      starting at <strong className="font-semibold text-white">₹399</strong> (individual tests from{" "}
                      <strong className="font-semibold text-white">₹79</strong>).
                    </p>
                    <ul className="space-y-1.5 pt-1 text-xs text-white/90 sm:text-sm">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-trace" />
                        <span>
                          Even with zero blood tests, walk in for your Free 5-Parameter Vitals, Free ECG (worth ₹399)
                          &amp; doctor review.
                        </span>
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-trace" />
                        <span>Pay at the camp desk (UPI / Cash) only if you opt for subsidized add-on tests.</span>
                      </li>
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <Link
                      href="/camp/salarpuria-sanctity#register"
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-marigold px-5 text-small font-semibold text-ink shadow-xs transition-colors hover:bg-marigold-hover focus-ring sm:w-auto"
                    >
                      Pre-register free slot
                      <ArrowRight aria-hidden className="size-4 shrink-0" strokeWidth={2.25} />
                    </Link>
                    <Link
                      href="/camp/salarpuria-sanctity"
                      className="inline-flex h-11 w-full items-center justify-center rounded-full border border-white/25 bg-white/10 px-4 text-small font-semibold text-white transition-colors hover:bg-white/18 focus-ring sm:w-auto"
                    >
                      View camp details
                    </Link>
                  </div>
                </div>

                {/* Audience 2: Visitors Outside Salarpuria Sanctity / Zero Camp Context */}
                <div className="flex min-w-0 flex-col justify-between gap-5 rounded-[1.5rem] border border-primary/15 bg-white/95 p-5 shadow-[0_14px_34px_-22px_rgb(1_43_54/0.25)] sm:p-6">
                  <div className="space-y-3">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-aqua px-2.5 py-1 text-caption font-semibold text-primary">
                      <Building2 aria-hidden className="size-3.5" strokeWidth={2.1} />
                      Live Elsewhere in Bengaluru?
                    </span>
                    <h3 className="font-display text-xl leading-snug font-semibold text-ink sm:text-2xl">
                      Priority Home Visits or a Free Camp for Your Society
                    </h3>
                    <p className="text-small leading-relaxed text-ink-2">
                      You don&apos;t need to live at Salarpuria Sanctity to get started with Nivar. Reserve priority
                      early access for nurse-at-home visits in your locality, or invite our clinical team to host a
                      zero-cost preventive health camp for your apartment RWA.
                    </p>
                    <ul className="space-y-1.5 pt-1 text-xs text-ink-2 sm:text-sm">
                      <li className="flex items-start gap-2">
                        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>Same full-time KSNC nurses, live Smart ECG, digital stethoscope &amp; Nivar doctors.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Stethoscope aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>Zero setup cost to your RWA — we bring nurses, calibrated monitors &amp; NABL lab care.</span>
                      </li>
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <Link
                      href="/book"
                      className={buttonClass(
                        "primary",
                        "h-auto min-h-11 w-full whitespace-normal! px-4 py-2.5 text-center text-small sm:w-auto sm:px-5",
                        "md",
                      )}
                    >
                      <CalendarCheck2 aria-hidden className="size-4 shrink-0" strokeWidth={2.1} />
                      <span>Join Priority Home-Visit Early Access</span>
                    </Link>
                    <Link
                      href="/camp#host-camp"
                      className={buttonClass(
                        "secondary",
                        "h-auto min-h-11 w-full whitespace-normal! px-4 py-2.5 text-center text-small sm:w-auto",
                        "md",
                      )}
                    >
                      <Building2 aria-hidden className="size-4 shrink-0 text-primary" strokeWidth={2.1} />
                      <span>Bring a Free Camp to Your Society</span>
                    </Link>
                  </div>
                </div>
              </div>
            </div>

            {/* 5 Free Basic Vitals Showcase (BP, SpO2, Instant Blood Sugar + Sterile Safety, Weight, Height + BMI) */}
            <FreeVitalsImportance
              ctaHref="/camp/salarpuria-sanctity#register"
              ctaLabel="Reserve your free vitals slot"
            />

            {/* 60fps Interactive Showcase for Live Free Online Nivar Doctor Consultation */}
            <LiveDoctorConsultShowcase
              ctaHref="/camp/salarpuria-sanctity#register"
              ctaLabel="Pre-book your free doctor slot"
              secondaryHref="/camp#host-camp"
              secondaryLabel="Bring a free camp to your society"
            />
          </Container>
        </section>
      )}
      <Services catalog={catalog} />
      <HowItWorks />
      <YourNurse />
      <Comparison />
      <CheckUps packages={packages} services={services} />
      <FaqSection fromPrice={fromPrice} completePrice={completePrice} />
      <Callback />
      <HealthGuideStrip />
    </>
  );
}
