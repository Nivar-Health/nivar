import Link from "next/link";
import { ArrowLeft, CalendarCheck2, FileText, Lock, Mail, ShieldCheck } from "lucide-react";
import { Container, buttonClass } from "@/components/landing/primitives";
import { pageMetadata } from "@/components/landing/seo";
import { SITE } from "@/lib/site-facts";

export const metadata = pageMetadata({
  title: "Privacy Policy & DPDP Data Notice",
  description:
    "How Nivar Health collects, safeguards, and limits personal and health data in Bengaluru under India's Digital Personal Data Protection (DPDP) Act 2023.",
  path: "/privacy",
});

const SECTIONS = [
  { id: "fiduciary", title: "1. Data Fiduciary & Core Promise" },
  { id: "data-table", title: "2. Itemized Personal & Health Data Notice (§5)" },
  { id: "zero-phi", title: "3. What We Send on WhatsApp, Email & SMS" },
  { id: "auth", title: "4. Authentication & Optional Google Sign-In" },
  { id: "sharing", title: "5. Need-to-Know Sharing & Processors" },
  { id: "security", title: "6. Technical & Clinical Security Safeguards" },
  { id: "retention", title: "7. 3-Year Clinical Retention vs. Erasure (§12)" },
  { id: "rights", title: "8. Your Rights as a Data Principal (§§11–14)" },
  { id: "minors", title: "9. Children's & Dependent Family Data (§9)" },
  { id: "grievance", title: "10. Grievance Officer Contact" },
] as const;

const DATA_ITEMS = [
  {
    category: "Identity & Contact",
    fields: "Full name, 10-digit Indian mobile (+91), optional email address, optional Google OAuth name/email/avatar",
    purpose: "Account authentication, visit dispatch coordination, receipts, and secure report alerts",
  },
  {
    category: "Visit Location",
    fields: "Home address, apartment/landmark, Bengaluru pincode, optional GPS coordinates",
    purpose: "Zone serviceability verification, accurate nurse arrival navigation, and two-wheeler ETA",
  },
  {
    category: "Clinical & Health Data (PHI)",
    fields:
      "Patient age/DOB, gender, allergies, chronic conditions, vitals (BP, SpO2, HR, sugar, temp), Smart ECG strips, stethoscope audio, uploaded Rx photos/PDFs, doctor SOAP notes, diagnoses, signed reports",
    purpose: "Delivering at-home nursing care, live KMC doctor teleconsultation, and longitudinal care continuity",
  },
  {
    category: "Payment Metadata",
    fields: "Payment mode (Pay at Visit / Prepaid), method label (UPI/Card/Cash), transaction reference",
    purpose: "Payment confirmation, GST-exempt healthcare receipts, and refund reconciliation (never raw card/CVV)",
  },
  {
    category: "Security & Consent Logs",
    fields: "Versioned Terms/Privacy consent timestamps, communication opt-ins, Break-Glass & clinical audit logs",
    purpose: "Preventing unauthorized PHI access and meeting statutory audit-trail duties under DPDP Rules 2025",
  },
] as const;

export default function PrivacyPage() {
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
              href="/terms"
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-small font-semibold text-ink shadow-xs ring-1 ring-border transition-colors hover:bg-muted focus-ring"
            >
              <FileText aria-hidden className="size-4 text-primary" />
              Read Terms &amp; Conditions
            </Link>
          </div>

          <div className="mt-8 max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-aqua/70 px-3 py-1 text-caption font-semibold text-primary">
              <ShieldCheck className="size-3.5" aria-hidden />
              Version 2026-11 · DPDP Act 2023 &amp; DPDP Rules 2025 Notice
            </span>
            <h1 className="mt-4 font-display text-[2rem] leading-tight font-semibold tracking-tight text-ink sm:text-4xl">
              Privacy Policy &amp; DPDP Data Notice
            </h1>
            <p className="mt-3 text-body leading-relaxed text-ink-2">
              Medical trust begins with privacy. This notice explains in plain English what personal and health data
              Nivar Health collects, why we need each item, how we protect it in India, and how you control it.
            </p>
          </div>
        </Container>
      </section>

      <section className="bg-white py-10 sm:py-14">
        <Container>
          <div className="grid gap-10 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start">
            {/* Sticky TOC */}
            <aside className="rounded-2xl border border-border bg-wash/70 p-4 lg:sticky lg:top-24">
              <p className="text-caption font-semibold tracking-wide text-ink-3 uppercase">On this page</p>
              <nav aria-label="Privacy policy sections" className="mt-3 flex flex-col gap-1">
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

            <article className="min-w-0 max-w-3xl space-y-10 text-body leading-relaxed text-ink-2">
              {/* Zero Raw PHI Highlight Box */}
              <div className="rounded-2xl border border-primary/30 bg-aqua/50 p-5 text-ink">
                <div className="flex items-start gap-3">
                  <Lock className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                  <div>
                    <p className="text-small font-semibold text-primary">
                      No Health Details in Message Text, Email, SMS, or Third-Party Analytics
                    </p>
                    <p className="mt-1 text-small leading-relaxed text-ink-2">
                      Nivar Health <strong className="text-ink">never sells your health data</strong> to advertisers,
                      insurers, or data brokers — and <strong className="text-ink">never writes vitals, diagnoses, or
                      medicine names</strong> into WhatsApp messages, SMS, or emails. The one exception is your own
                      report: <strong className="text-ink">health camp lab reports and ECGs are sent as a PDF to the
                      WhatsApp number you registered with</strong>, unless you turn WhatsApp updates off. Emails only
                      ever carry a secure link to your encrypted Nivar portal.
                    </p>
                  </div>
                </div>
              </div>

              <section id="fiduciary" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">1. Data Fiduciary &amp; Core Promise</h2>
                <p>
                  Under India&apos;s <strong className="text-ink">Digital Personal Data Protection Act, 2023</strong>{" "}
                  (&ldquo;DPDP Act&rdquo;) and <strong className="text-ink">DPDP Rules, 2025</strong>, Nivar Health
                  (HSR Layout, Bengaluru, Karnataka – 560102) acts as the <strong className="text-ink">Data Fiduciary</strong>{" "}
                  for personal and clinical data processed through {SITE.url} and our care portals.
                </p>
                <p>
                  We process personal data strictly on a purpose-limited, need-to-know basis to deliver the home
                  healthcare services you request, maintain mandatory clinical documentation, and honor your explicit
                  communication preferences.
                </p>
              </section>

              <section id="data-table" className="scroll-mt-24 space-y-4">
                <h2 className="font-display text-xl font-semibold text-ink">
                  2. Itemized Personal &amp; Health Data Notice (DPDP §5)
                </h2>
                <p>
                  In accordance with Section 5 of the DPDP Act 2023, the table below lists the exact categories of
                  personal data we collect and the specific purpose for each:
                </p>
                <div className="overflow-x-auto rounded-2xl border border-border">
                  <table className="w-full min-w-[540px] border-collapse text-left text-small">
                    <thead className="bg-wash text-ink">
                      <tr className="border-b border-border">
                        <th className="px-4 py-3 font-semibold">Data Category</th>
                        <th className="px-4 py-3 font-semibold">Specific Fields Collected</th>
                        <th className="px-4 py-3 font-semibold">Strict Purpose</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-white">
                      {DATA_ITEMS.map((item) => (
                        <tr key={item.category} className="align-top">
                          <td className="px-4 py-3 font-semibold text-ink">{item.category}</td>
                          <td className="px-4 py-3 text-ink-2">{item.fields}</td>
                          <td className="px-4 py-3 text-ink-2">{item.purpose}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section id="zero-phi" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  3. What We Send on WhatsApp, Email &amp; SMS
                </h2>
                <p>
                  Consumer messaging channels such as standard email and SMS are not clinically controlled vaults.
                  Accordingly, Nivar Health applies a strict <strong className="text-ink">Secure Doorbell Pattern</strong>:
                </p>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    WhatsApp and email updates carry only operational logistics: booking reference code, scheduled slot,
                    nurse/doctor name and council registration, payment receipt amount, and a secure link.
                  </li>
                  <li>
                    <strong className="text-ink">Health camp reports:</strong> your lab report and 12-lead ECG are sent
                    as a PDF on WhatsApp, only to the mobile number you gave when registering. Please make sure that
                    number is yours and correct. You can switch off WhatsApp updates anytime, and emails never carry
                    the report itself, only a secure link.
                  </li>
                  <li>
                    Signed clinical reports and digital prescriptions open only inside your authenticated patient portal
                    (<code className="rounded bg-wash px-1.5 py-0.5 text-xs">/app</code>) or via a patient-initiated{" "}
                    <strong className="text-ink">30-minute expiring share link</strong> locked behind the patient&apos;s
                    4-digit birth year.
                  </li>
                  <li>
                    Product telemetry and error diagnostics pass through deterministic PHI scrubbing before leaving the
                    browser, stripping names, phone numbers, emails, ABHA IDs, vitals, diagnoses, and tokens.
                  </li>
                </ul>
              </section>

              <section id="auth" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  4. Authentication &amp; Optional Google Sign-In
                </h2>
                <p>
                  Nivar Health offers two equal sign-in methods for patients: <strong className="text-ink">Mobile OTP</strong>{" "}
                  and optional <strong className="text-ink">Continue with Google</strong> (OAuth 2.0 with PKCE).
                </p>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    If you choose <em>Continue with Google</em>, we request only minimal identity scopes (
                    <code className="rounded bg-wash px-1.5 py-0.5 text-xs">openid email profile</code>) to verify your
                    sign-in and prefill your name.
                  </li>
                  <li>
                    <strong className="text-ink">Google never receives your medical records</strong>, symptoms, vitals,
                    ECG traces, uploaded prescriptions, visit addresses, or diagnoses.
                  </li>
                  <li>
                    Mobile OTP remains an always-available, first-class option if you prefer not to connect a Google
                    account to a healthcare service. Clinical staff accounts are isolated and never use Google sign-in.
                  </li>
                </ul>
              </section>

              <section id="sharing" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">5. Need-to-Know Sharing &amp; Processors</h2>
                <p>We disclose data only when essential to deliver your care or comply with Indian law:</p>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    <strong className="text-ink">Assigned Care Team:</strong> Only the KSNC nurse and KMC doctor
                    assigned to your active visit can access your clinical chart and live telemetry.
                  </li>
                  <li>
                    <strong className="text-ink">NABL Partner Laboratories:</strong> Shared strictly when you order a
                    home blood test, limited to sample processing and lab reporting.
                  </li>
                  <li>
                    <strong className="text-ink">Vetted Infrastructure Processors:</strong> Cloud database &amp; auth
                    hosted in India (<code className="rounded bg-wash px-1.5 py-0.5 text-xs">ap-south-1</code> Mumbai),
                    TRAI DLT SMS OTP gateway (OTP delivery only), Meta WhatsApp Cloud API (utility updates, plus your own camp report PDFs to your registered number),
                    and transactional email delivery (zero-PHI alerts), all bound by contractual confidentiality.
                  </li>
                  <li>
                    <strong className="text-ink">Statutory / Emergency Disclosures:</strong> Only where mandated by a
                    lawful order under Indian law or urgent life-safety escalation.
                  </li>
                </ul>
              </section>

              <section id="security" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  6. Technical &amp; Clinical Security Safeguards (DPDP §8(5) &amp; Rule 6)
                </h2>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    <strong className="text-ink">Encryption &amp; Isolation:</strong> TLS 1.3 encryption in transit,
                    AES-256 encryption at rest, and Postgres Row-Level Security (RLS) isolating every patient&apos;s
                    records.
                  </li>
                  <li>
                    <strong className="text-ink">Tier-1 PHI Masking &amp; Break-Glass:</strong> Admin dispatch
                    coordinators see operational status only by default. Accessing raw clinical data requires a
                    justified, time-limited (15-minute) Break-Glass unlock permanently recorded in our append-only audit
                    ledger.
                  </li>
                  <li>
                    <strong className="text-ink">Tamper-Evident Clinical Reports:</strong> Signed doctor reports and
                    prescriptions carry an immutable SHA-256 integrity seal.
                  </li>
                </ul>
              </section>

              <section id="retention" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  7. 3-Year NMC Clinical Retention vs. Section 12 Erasure Reconciliation
                </h2>
                <p>
                  Indian healthcare regulations — including National Medical Commission (NMC) ethical guidelines and
                  Karnataka Clinical Establishments rules — require clinical records, diagnostic reports, and
                  prescriptions to be retained for a <strong className="text-ink">minimum of 3 years</strong> from the
                  date of consultation (and longer for pediatric or medico-legal cases where legally required).
                </p>
                <p>
                  How this reconciles with your <strong className="text-ink">DPDP Act Section 12 Right to Erasure</strong>:
                </p>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    Upon a verified erasure request, we immediately erase non-clinical profile fields, saved addresses,
                    communication opt-ins, and active login access, and revoke all temporary share links.
                  </li>
                  <li>
                    Statutory clinical records and append-only clinical audit logs subject to the mandatory 3-year
                    medical retention period are locked in restricted archival storage solely for legal compliance and
                    permanently purged once the statutory retention period expires.
                  </li>
                  <li>
                    Unattached prescription uploads and 30-minute report share tokens expire automatically.
                  </li>
                </ul>
              </section>

              <section id="rights" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  8. Your Rights as a Data Principal (DPDP §§11–14)
                </h2>
                <ul className="list-disc space-y-2 pl-5">
                  <li>
                    <strong className="text-ink">Right to Access:</strong> Request a summary of personal data processed
                    about you and the entities with whom it has been shared.
                  </li>
                  <li>
                    <strong className="text-ink">Right to Correction &amp; Updating:</strong> Edit your name, DOB,
                    gender, email, and addresses directly inside{" "}
                    <Link href="/app/profile" className="font-semibold text-primary underline underline-offset-4">
                      Profile &amp; Preferences
                    </Link>{" "}
                    or by emailing us.
                  </li>
                  <li>
                    <strong className="text-ink">Right to Withdraw Consent (1-Click Symmetry):</strong> Toggle off
                    WhatsApp updates, clinical email reminders, or optional wellness guides anytime in{" "}
                    <Link href="/app/profile" className="font-semibold text-primary underline underline-offset-4">
                      Profile → Communication &amp; Privacy Preferences
                    </Link>{" "}
                    or via the 1-click unsubscribe link in every non-transactional email.
                  </li>
                  <li>
                    <strong className="text-ink">Right to Erasure:</strong> Request account deletion subject to
                    Section 7&apos;s statutory medical retention reconciliation.
                  </li>
                  <li>
                    <strong className="text-ink">Right to Nominate (§14):</strong> Nominate another individual to
                    exercise your data rights in the event of death or incapacity by writing to our Grievance Officer.
                  </li>
                  <li>
                    <strong className="text-ink">Right to Grievance Redressal:</strong> Contact our Grievance Officer
                    first; if unresolved, you have the right to escalate to the{" "}
                    <strong className="text-ink">Data Protection Board of India (DPBI)</strong>.
                  </li>
                </ul>
              </section>

              <section id="minors" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">
                  9. Children&apos;s &amp; Dependent Family Data (DPDP §9)
                </h2>
                <p>
                  Home visits for individuals under 18 years of age must be booked by a parent or lawful guardian who
                  provides verifiable consent. Nivar Health never conducts behavioral profiling, targeted advertising,
                  or non-essential tracking on children&apos;s health records.
                </p>
              </section>

              <section id="grievance" className="scroll-mt-24 space-y-3">
                <h2 className="font-display text-xl font-semibold text-ink">10. Grievance Officer Contact</h2>
                <div className="rounded-2xl border border-primary/25 bg-wash/80 p-5 text-small">
                  <div className="flex items-start gap-3">
                    <Mail className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                    <div className="space-y-1.5">
                      <p className="font-semibold text-ink">Data Protection &amp; Grievance Officer — Nivar Health</p>
                      <p>
                        Email:{" "}
                        <a
                          href="mailto:privacy@nivarhealth.com"
                          className="font-semibold text-primary underline underline-offset-4"
                        >
                          privacy@nivarhealth.com
                        </a>
                      </p>
                      <p>Address: Nivar Health, HSR Layout, Bengaluru, Karnataka – 560102, India</p>
                      <p className="text-ink-3">
                        Response SLA: Acknowledgement within 48 hours; resolution within 15 days of receipt.
                      </p>
                    </div>
                  </div>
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
              <h2 className="text-h3 text-ink">Manage your preferences anytime</h2>
              <p className="mt-1 text-small text-ink-2">
                Update WhatsApp, clinical email reminders, or optional health guides in 1 tap from your Profile.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 sm:shrink-0">
              <Link href="/terms" className={buttonClass("secondary", "max-sm:w-full", "md")}>
                Terms &amp; Conditions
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
