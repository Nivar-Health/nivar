import { SITE } from "@/lib/site-facts";
import { Container, Section, SectionTitle } from "./primitives";
import { VisitJourney, type JourneyStep } from "./visit-journey";

/** Keep each number with its unit ("7 AM", "30 min") while sentences wrap freely. */
const units = (s: string) => s.replace(/(\d) /g, "$1\u00a0");

/**
 * The four concise steps of a Nivar visit.
 * Each description is 1 punchy 8–12 word sentence; shortLabel powers the mobile 4-segment tabs.
 */
export function journeySteps(): JourneyStep[] {
  return [
    {
      shortLabel: "Request",
      title: "Tell us what you need",
      text: "Book online, upload a prescription, or request a callback.",
      time: "2 min",
    },
    {
      shortLabel: "Confirm",
      title: "Upfront quote & slot",
      text: "A care coordinator confirms your upfront price and visit slot.",
      time: `~${SITE.callbackWithinMinutes} min`,
    },
    {
      shortLabel: "Arrive",
      title: "Your nurse arrives",
      text: "A full-time KSNC nurse arrives with sealed kits and Smart ECG.",
      time: units(SITE.hours.range),
    },
    {
      shortLabel: "Report",
      title: "Live review & report",
      text: "Your Nivar doctor reviews readings live and sends a signed report.",
      time: "After visit",
    },
  ];
}

/**
 * How it works: interactive animated 4-step journey on both mobile (<768px story stage + 4-segment
 * tabs + 0-CLS synced caption) and desktop (>=768px 2-column step list + phone stage).
 */
export function HowItWorks() {
  return (
    <Section id="how-it-works" tone="aqua" titleId="how-it-works-title">
      <Container>
        <SectionTitle
          id="how-it-works-title"
          title={
            <>
              One booking. <span className="whitespace-nowrap">Care at home.</span>
            </>
          }
          lede="Book in under a minute. Here is what happens next."
        />

        <div className="mt-5 md:mt-10 lg:mt-14">
          <VisitJourney steps={journeySteps()} />
        </div>
      </Container>
    </Section>
  );
}
