import type { Package, Service } from "@/lib/types";
import { LivePanel } from "./live-panel";
import { Container, Section, SectionTitle } from "./primitives";
import { Programmes } from "./programmes";
import { SingleChecks } from "./single-checks";
import "./check-ups.css";

/**
 * Check-ups section: upfront package pricing, single-check table, and the live ECG/stethoscope demo.
 */
export function CheckUps({ packages, services }: { packages: Package[]; services: Service[] }) {
  return (
    <Section id="check-ups" tone="white" titleId="check-ups-title">
      <Container>
        <div className="lg:grid lg:grid-cols-12 lg:items-end lg:gap-x-8">
          <SectionTitle
            id="check-ups-title"
            className="lg:col-span-7"
            title={"Check-ups at\u00a0home, reviewed by a doctor."}
            lede={
              <>
                Vitals, sugar, SpO2, Smart ECG and a signed doctor&apos;s report — home visit included.
              </>
            }
          />
          <p className="mt-2.5 max-w-[42ch] text-small font-medium text-pretty text-ink-2 sm:mt-4 lg:col-span-5 lg:mt-0 lg:justify-self-end lg:pb-[3px] lg:text-right">
            <span className="font-semibold text-ink">Upfront pricing · ₹0 travel</span> · No hidden doctor&apos;s fee.
          </p>
        </div>

        <Programmes packages={packages} after={<SingleChecks services={services} />} />
        <LivePanel className="mt-6 sm:mt-14 lg:mt-16" />
      </Container>
    </Section>
  );
}
