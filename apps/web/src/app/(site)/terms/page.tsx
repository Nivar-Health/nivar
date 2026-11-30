import Link from "next/link";
import { AlertTriangle, ArrowLeft, CalendarCheck2, FileCheck2, Scale, ShieldCheck } from "lucide-react";
import { Container, buttonClass } from "@/components/landing/primitives";
import { pageMetadata } from "@/components/landing/seo";
import { SITE } from "@/lib/site-facts";

export const metadata = pageMetadata({
  title: "Terms & Conditions",
  description:
    "Terms of service for Nivar Health at-home nursing, diagnostic telemetry, and KMC doctor video consultations in Bengaluru, Karnataka.",
  path: "/terms",
});

const SECTIONS = [
  { id: "about", title: "1. About Nivar Health & Acceptance" },
  { id: "scope", title: "2. Scope of Clinical & Home Nursing Services" },
  { id: "emergency", title: "3. Non-Emergency Care Disclaimer (112 / 108)" },
  { id: "telemedicine", title: "4. Telemedicine Practice Guidelines 2020 (§4.3)" },
  { id: "prescriptions", title: "5. Prescription Authenticity & Nursing Procedures" },
  { id: "pricing", title: "6. Pricing, Pay-at-Visit, Cancellation & Refunds" },
  { id: "responsibilities", title: "7. Patient, Family & Guardian Responsibilities" },
  { id: "account", title: "8. Account Security & Acceptable Use" },
  { id: "liability", title: "9. Limitation of Liability & Force Majeure" },
  { id: "jurisdiction", title: "10. Governing Law, Jurisdiction & Grievance Redressal" },
] as const;

export default function TermsPage() {
  return (
    <>
      <section className="bg-wash pt-[calc(5.25rem+env(safe-area-inset-top))] pb-10 sm:pt-28 sm:pb-12 lg:pt-32">
        <Container>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-small font-semibold text-primary shadow-xs ring-1 ring-border transition-colors hover:bg-aqua/60 focus-ring"
            >
              <ArrowLeft aria-hidden className="size-4" strokeWidth={2.25} />
              Back to Nivar Health
            </Link>
            <Link
              href="/privacy"
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-small font-semibold text-ink shadow-xs ring-1 ring-border transition-colors hover:bg-muted focus-ring"
            >
              <ShieldCheck aria-hidden className="size-4 text-primary" />
              Read Privacy Policy
            </Link>
          </div>

          <div className="mt-8 max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-aqua/70 px-3 py-1 text-caption font-semibold text-primary">
              <Scale className="size-3.5" aria-hidden />
              Version 2026-11 · Effective 29 November 2026
            </span>
            <h1 className="mt-4 font-display text-[2rem] leading-tight font-semibold tracking-tight text-ink sm:text-4xl">
              Terms &amp; Conditions
            </h1>
            <p className="mt-3 text-body leading-relaxed text-ink-2">
              These Terms &amp; Conditions govern your access to Nivar Health&apos;s website ({SITE.url}), patient
              portal, and at-home clinical nursing and teleconsultation services in Bengaluru, Karnataka.
            </p>
          </div>
        </Container>
      </section>

      <section className="bg-white py-10 sm:py-14">
        <Container>
          <div className="grid gap-10 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start">
            {/* Quick Table of Contents */}
            <aside className="rounded-2xl border border-border bg-wash/70 p-4 lg:sticky lg:top-24">
              <p className="text-caption font-semibold tracking-wide text-ink-3 uppercase">On this page</p>
              <nav aria-label="Terms sections" className="mt-3 flex flex-col gap-1">
                {SECTIONS.map((sec) => (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    className="rounded-lg px-2.5 py-1.5 text-sm text-ink-2 transition-colors hover:bg-white hover:text-primary focus-ring"
                  >
                    {sec.title}
                  </a>
                ))}
              </nav>
            </aside>

            {/* Editorial Legal Copy */}
            <article className="min-w-0 max-w-3xl space-y-10 text-body leading-relaxed text-ink-2">
              {/* Prominent Non-Emergency Callout */}
              <div
                role="alert"
                className="rounded-2xl border-2 border-danger/50 bg-danger-bg/65 p-5 text-ink"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
                  <div>
                    <p className="text-small font-semibold text-danger">Not an Emergency or Ambulance Service</p>
                    <p className="mt-1 text-small leading-relaxed text-ink-2">
                      Nivar Health is designed for scheduled and same-day non-emergency home healthcare. If you or a
                      family member experience chest pain, severe breathlessness, sudden weakness or slurred speech,
                      unconsciousness, uncontrolled bleeding, or acute trauma,{" "}
                      <strong className="text-ink">call 112 (National Emergency) or 108 (Ambulance) immediately</strong>{" "}
                      or proceed to the nearest hospital emergency department.
                    </p>
                  </div>
                </div>
              </div>

              <section id="about" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">1. About Nivar Health &amp; Acceptance</h2>
                <p>
                  Nivar Health (&ldquo;Nivar&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;) operates an at-home clinical
                  nursing, diagnostic telemetry, and doctor teleconsultation service in Bengaluru, Karnataka, India.
                </p>
                <p>
                  By creating an account, signing in via Mobile OTP or Google, uploading a prescription, booking a home
                  visit, or using our portal on behalf of yourself or a family member, you confirm that you are at least
                  18 years old (or acting as the lawful parent/guardian of a minor or authorized proxy for an adult
                  patient) and agree to be bound by these Terms &amp; Conditions and our{" "}
                  <Link href="/privacy" className="font-semibold text-primary underline underline-offset-4">
                    Privacy Policy
                  </Link>
                  .
                </p>
              </section>

              <section id="scope" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  2. Scope of Clinical &amp; Home Nursing Services
                </h2>
                <p>Nivar Health coordinates and delivers the following non-emergency healthcare services at home:</p>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    <strong className="text-ink">Full-time Registered Nurses (KSNC):</strong> Vitals measurement (blood
                    pressure, pulse, SpO2, blood glucose, temperature, respiratory rate), Smart 12-lead/single-lead ECG
                    capture, digital stethoscope auscultation, injections, IV drips, wound dressings, and home blood
                    sample collection.
                  </li>
                  <li>
                    <strong className="text-ink">Registered Medical Practitioners (KMC / NMC):</strong> Live video
                    teleconsultations reviewing nurse-captured readings and issuing digitally signed visit summaries
                    and electronic prescriptions.
                  </li>
                  <li>
                    <strong className="text-ink">Partner Diagnostic Laboratories:</strong> Blood and clinical samples
                    collected at home are processed by NABL-accredited partner laboratories in Bengaluru.
                  </li>
                </ul>
                <p>
                  Services are currently available exclusively within active Bengaluru service zones ({SITE.area})
                  during operating hours ({SITE.hours.short} IST), subject to clinical staff availability and zone
                  verification.
                </p>
              </section>

              <section id="emergency" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  3. Non-Emergency Care Disclaimer (112 / 108)
                </h2>
                <p>
                  Home visits and video consultations cannot substitute for emergency room triage, inpatient
                  monitoring, ICU care, or surgical intervention. If during a visit our nurse or consulting doctor
                  observes critical vital-sign instability (including high NEWS2 early-warning alerts or acute cardiac
                  changes), they may halt routine testing and advise immediate hospital referral or emergency ambulance
                  dispatch via 112 / 108.
                </p>
              </section>

              <section id="telemedicine" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  4. Telemedicine Practice Guidelines 2020 (§4.3 RN-Assisted Care)
                </h2>
                <p>
                  All doctor video consultations on Nivar Health are conducted in compliance with the{" "}
                  <strong className="text-ink">
                    Telemedicine Practice Guidelines (2020), Appendix 5 of the Indian Medical Council (Professional
                    Conduct, Etiquette and Ethics) Regulations
                  </strong>
                  , specifically Health Worker / Registered Nurse-assisted teleconsultation (§4.3):
                </p>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    <strong className="text-ink">Informed Consent:</strong> Explicit patient or guardian/proxy consent
                    is recorded before every live teleconsultation, alongside the identity and council registration
                    number of the attending Registered Medical Practitioner (RMP).
                  </li>
                  <li>
                    <strong className="text-ink">Independent Clinical Judgment:</strong> Consulting doctors exercise
                    full independent medical judgment and may recommend an in-person physical examination or specialist
                    hospital review whenever teleconsultation is clinically insufficient.
                  </li>
                  <li>
                    <strong className="text-ink">Formulary Compliance:</strong> Prescriptions adhere strictly to TPG
                    2020 List O (OTC), List A (first consult video), and List B (follow-up) categories. Schedule X
                    controlled narcotics, habit-forming psychotropics, and prohibited drugs are never prescribed via
                    telemedicine.
                  </li>
                </ul>
              </section>

              <section id="prescriptions" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  5. Prescription Authenticity &amp; Nursing Procedures
                </h2>
                <p>
                  Prescription-mandatory nursing procedures — including intramuscular/intravenous/subcutaneous
                  injections, IV infusions and cannulation, vaccines, and specialized wound regimens — are performed{" "}
                  <strong className="text-ink">
                    strictly against a valid, legible, dated prescription issued by a Registered Medical Practitioner
                  </strong>
                  .
                </p>
                <p>
                  You represent that any prescription photo or PDF uploaded to Nivar Health is genuine, unaltered, and
                  issued for the named patient. For patient safety, our nurses and medical supervisors reserve the right
                  to verify prescriptions with the issuing clinic or decline administration if a prescription is
                  expired, incomplete, tampered with, contraindicated by patient allergies, or clinically unsafe in a
                  home setting.
                </p>
              </section>

              <section id="pricing" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  6. Pricing, Pay-at-Visit, Cancellation &amp; Refunds
                </h2>
                <div className="rounded-2xl border border-border bg-wash/60 p-4 text-small">
                  <ul className="space-y-2">
                    <li className="flex items-start gap-2">
                      <FileCheck2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>
                        <strong className="text-ink">Upfront Pricing &amp; ₹0 Travel Fee:</strong> All fixed check-up
                        prices are displayed before confirmation with zero travel surcharge. Prescription-based nursing
                        quotes are shared transparently before dispatch.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <FileCheck2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>
                        <strong className="text-ink">Pay at Visit (Standard Payment Method):</strong>{" "}
                        <em>Pay at Visit (UPI QR or Cash when the nurse arrives)</em> is our standard payment method,
                        with ₹0 advance required and instant slot confirmation (capped at 2 concurrent active unpaid
                        bookings per account). Online prepayment applies only where explicitly offered at checkout
                        (subject to a 15-minute slot hold while completing checkout).
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <FileCheck2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>
                        <strong className="text-ink">Cancellation &amp; Rescheduling:</strong> {SITE.cancellation} (
                        <code className="rounded bg-white px-1 py-px text-xs">en_route</code>). Once the nurse has
                        started travelling to your address, a nominal visit dispatch fee may apply unless waived for
                        clinical or operational reasons.
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <FileCheck2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                      <span>
                        <strong className="text-ink">Refunds:</strong> For Pay-at-Visit bookings cancelled before
                        dispatch, no amount is charged. Where online prepayment is offered and paid at checkout — or if
                        Nivar Health is unable to fulfill a confirmed visit after payment has been collected — a 100%
                        refund is initiated to your original payment method and typically reflects within 3–5 business
                        days.
                      </span>
                    </li>
                  </ul>
                </div>
              </section>

              <section id="responsibilities" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  7. Patient, Family &amp; Guardian Responsibilities
                </h2>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    Provide accurate patient demographics, medical history, current medications, and known drug or
                    latex allergies.
                  </li>
                  <li>
                    Ensure timely apartment gate access (e.g., MyGate / security pass) and a safe, well-lit, respectful
                    home environment for visiting nursing staff. Nivar Health enforces zero tolerance for harassment or
                    abuse toward clinicians.
                  </li>
                  <li>
                    When booking for elderly parents, relatives, or minors under 18 (including from outside India via
                    our Family / NRI Care Desk), you confirm that you have lawful authority and patient/guardian
                    consent to arrange care and receive visit updates.
                  </li>
                </ul>
              </section>

              <section id="account" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">8. Account Security &amp; Acceptable Use</h2>
                <p>
                  You are responsible for safeguarding access to your mobile OTP, linked Google account, and any
                  temporary 30-minute birth-year-protected report share links you generate. You agree not to reverse
                  engineer, scrape, overload, or misuse Nivar Health&apos;s APIs, clinical records, or staff channels.
                  All Nivar Health brand marks, software, and report templates remain the intellectual property of Nivar
                  Health.
                </p>
              </section>

              <section id="liability" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  9. Limitation of Liability &amp; Force Majeure
                </h2>
                <p>
                  Nivar Health delivers clinical care with qualified KSNC and KMC professionals following evidence-based
                  protocols, but no diagnostic screening or teleconsultation guarantees specific health outcomes. To the
                  fullest extent permitted under Indian law, Nivar Health is not liable for indirect or consequential
                  damages, delays caused by severe Bengaluru traffic, weather, telecom/internet outages, apartment entry
                  restrictions, or inaccurate medical history withheld by the patient. Nothing in these Terms limits
                  liability for proven gross negligence or statutory rights under Indian consumer law.
                </p>
              </section>

              <section id="jurisdiction" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  10. Governing Law, Karnataka Jurisdiction &amp; Grievance Redressal
                </h2>
                <p>
                  These Terms &amp; Conditions are governed by and construed in accordance with the laws of India. Any
                  dispute arising from or relating to these Terms or our services shall be subject to the exclusive
                  jurisdiction of the competent courts in <strong className="text-ink">Bengaluru, Karnataka</strong>.
                </p>
                <div className="rounded-2xl border border-border bg-wash/70 p-4 text-small">
                  <p className="font-semibold text-ink">Grievance &amp; Care Support</p>
                  <p className="mt-1">
                    Email:{" "}
                    <a
                      href="mailto:privacy@nivarhealth.com"
                      className="font-semibold text-primary underline underline-offset-4"
                    >
                      privacy@nivarhealth.com
                    </a>{" "}
                    · Care Desk: HSR Layout, Bengaluru, Karnataka – 560102
                  </p>
                  <p className="mt-1 text-ink-3">
                    We acknowledge written grievances within 48 hours and aim to resolve them within 15 days.
                  </p>
                </div>
              </section>
            </article>
          </div>
        </Container>
      </section>

      <section className="border-t border-border bg-wash/60 py-10">
        <Container>
          <div className="flex flex-col gap-4 rounded-3xl border border-border bg-white p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
            <div>
              <h2 className="text-h3 text-ink">Questions about your privacy or medical data?</h2>
              <p className="mt-1 text-small text-ink-2">
                See how Nivar protects your clinical records under India&apos;s DPDP Act 2023.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 sm:shrink-0">
              <Link href="/privacy" className={buttonClass("secondary", "max-sm:w-full", "md")}>
                Privacy Policy
              </Link>
              <Link href="/book" className={buttonClass("accent", "max-sm:w-full", "md")}>
                <CalendarCheck2 aria-hidden className="size-4" />
                Book a home visit
              </Link>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
