import { getCatalog } from "@/components/landing/catalog";
import { CheckUps } from "@/components/landing/check-ups";
import { Callback } from "@/components/landing/closing";
import { Comparison } from "@/components/landing/comparison";
import { FaqSection, buildFaqPlainEntries } from "@/components/landing/faq-section";
import { HealthGuideStrip } from "@/components/landing/health-tips";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { pageMetadata } from "@/components/landing/seo";
import { Services } from "@/components/landing/services";
import { YourNurse } from "@/components/landing/your-nurse";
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
