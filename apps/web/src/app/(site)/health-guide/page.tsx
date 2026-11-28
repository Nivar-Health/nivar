import { ArrowLeft, CalendarCheck2 } from "lucide-react";
import Link from "next/link";
import { HealthTips } from "@/components/landing/health-tips";
import { Container, buttonClass } from "@/components/landing/primitives";
import { pageMetadata } from "@/components/landing/seo";

export const metadata = pageMetadata({
  title: "Home Health Guide & Visit Prep Checklist",
  description:
    "Evidence-backed daily habits, blood pressure and sugar facts, and what to keep ready before your Nivar home nurse visit in Bengaluru.",
  path: "/health-guide",
});

/**
 * Dedicated SEO route housing the full Nivar HealthTips editorial library,
 * public-health facts, visit preparation checklist, fasting warning, and 15 clinical sources.
 */
export default function HealthGuidePage() {
  return (
    <>
      <div className="bg-wash pt-[calc(5.25rem+env(safe-area-inset-top))] sm:pt-28 lg:pt-32">
        <Container className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-small font-semibold text-primary shadow-xs ring-1 ring-border transition-colors hover:bg-aqua/60 focus-ring"
          >
            <ArrowLeft aria-hidden className="size-4" strokeWidth={2.25} />
            Back to Nivar Health
          </Link>
          <Link href="/book" className={buttonClass("accent", "h-11 px-5 text-small", "md")}>
            <CalendarCheck2 aria-hidden className="size-4" strokeWidth={2.1} />
            Book a home visit
          </Link>
        </Container>
      </div>

      <HealthTips />

      <section aria-labelledby="guide-cta-title" className="bg-white py-10 sm:py-16">
        <Container>
          <div className="flex flex-col gap-4 rounded-3xl border border-border bg-aqua/60 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
            <div className="min-w-0">
              <h2 id="guide-cta-title" className="text-h3 text-ink">
                Need a nurse at home today?
              </h2>
              <p className="mt-1 text-small text-ink-2 sm:text-body">
                Full-time KSNC nurses in HSR Layout, Bengaluru · Smart ECG &amp; doctor on video.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 sm:shrink-0">
              <Link href="/book" className={buttonClass("accent", "max-sm:w-full", "lg")}>
                <CalendarCheck2 aria-hidden className="size-4.5" strokeWidth={2} />
                Book a home visit
              </Link>
              <Link href="/#callback" className={buttonClass("secondary", "max-sm:w-full", "lg")}>
                Request a callback
              </Link>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
