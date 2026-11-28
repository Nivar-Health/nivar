"use client";

import { useId, useState } from "react";
import {
  ArrowRight,
  Bandage,
  CheckCircle2,
  Clock,
  Copy,
  Droplets,
  FileCheck2,
  LoaderCircle,
  MessageCircle,
  ShieldCheck,
  Syringe,
  TestTube2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import { SITE, callbackPromiseAt } from "@/lib/site-facts";
import type { Lead } from "@/lib/types";
import { cn } from "@/lib/utils";
import { fieldErrorClass, fieldLabelClass, inputClass } from "@/app/(product)/app/_components/address-form";
import { RxUploader, type UploadedRx } from "./rx-uploader";

export interface RxCategoryOption {
  slug: string;
  code: string;
  label: string;
  short: string;
  hint: string;
  icon: typeof Syringe;
}

export const RX_CATEGORIES: RxCategoryOption[] = [
  {
    slug: "injections",
    code: "INJECTION",
    label: "Injections & Vaccines",
    short: "Injections",
    hint: "IM, IV, subcutaneous injections or prescribed vaccines at home.",
    icon: Syringe,
  },
  {
    slug: "iv-drips",
    code: "IV_DRIP",
    label: "IV Drips & Cannulation",
    short: "IV Drips",
    hint: "Prescribed IV infusions, hydration, or cannula care by a KSNC RN.",
    icon: Droplets,
  },
  {
    slug: "wound-care",
    code: "WOUND_CARE",
    label: "Wound Care & Dressing",
    short: "Wound Care",
    hint: "Sterile post-op dressing, suture/staple removal, and healing check.",
    icon: Bandage,
  },
  {
    slug: "blood-tests",
    code: "BLOOD_TEST",
    label: "Blood Tests at Home",
    short: "Blood Tests",
    hint: "Gentle home blood draw by an RN with NABL-accredited lab reports.",
    icon: TestTube2,
  },
  {
    slug: "other",
    code: "OTHER",
    label: "Other Prescribed Care",
    short: "Other",
    hint: "Catheter care, nebulisation, post-discharge nursing, or doctor's slip.",
    icon: FileCheck2,
  },
];

const TIMING_OPTIONS = [
  { id: "today_earliest", label: "Today — earliest available" },
  { id: "today_later", label: "Later today" },
  { id: "tomorrow_plus", label: "Tomorrow or later" },
] as const;

export function normalizeRxCategory(raw: string | null | undefined): string {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return "injections";
  const bySlug = RX_CATEGORIES.find((c) => c.slug === s || c.code.toLowerCase() === s);
  if (bySlug) return bySlug.slug;
  if (s.includes("inject") || s.includes("vaccin")) return "injections";
  if (s.includes("iv") || s.includes("drip") || s.includes("infus")) return "iv-drips";
  if (s.includes("wound") || s.includes("dress") || s.includes("suture")) return "wound-care";
  if (s.includes("blood") || s.includes("lab")) return "blood-tests";
  return "other";
}

export function RxQuoteFlow({
  initialCategory,
  defaultName = "",
  defaultPhone = "",
  defaultArea = "",
  defaultPincode = "",
  onBrowseFixed,
}: {
  initialCategory?: string | null;
  defaultName?: string;
  defaultPhone?: string;
  defaultArea?: string;
  defaultPincode?: string;
  onBrowseFixed?: () => void;
}) {
  const uid = useId();
  const [category, setCategory] = useState(() => normalizeRxCategory(initialCategory));
  const [rx, setRx] = useState<UploadedRx | null>(null);
  const [timing, setTiming] = useState<(typeof TIMING_OPTIONS)[number]["id"]>("today_earliest");
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState(() => phoneDigits(defaultPhone));
  const [area, setArea] = useState(defaultArea);
  const [pincode, setPincode] = useState(defaultPincode);
  const [notes, setNotes] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedLead, setSubmittedLead] = useState<Lead | null>(null);

  const selectedCat = RX_CATEGORIES.find((c) => c.slug === category) ?? RX_CATEGORIES[0];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!rx) {
      setError("Please attach a photo or PDF of your doctor's prescription first.");
      return;
    }
    if (name.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    const phoneCheck = checkPhone(phone);
    if (!phoneCheck.ok) {
      setError(phoneCheck.message);
      return;
    }
    if (pincode && !/^\d{6}$/.test(pincode)) {
      setError("Enter a valid 6-digit pincode or leave it blank.");
      return;
    }

    setSubmitting(true);
    setError(null);
    const timingLabel = TIMING_OPTIONS.find((t) => t.id === timing)?.label ?? "Today";
    const composedMessage = [
      `Prescription quote: ${selectedCat.label}.`,
      `Preferred timing: ${timingLabel}.`,
      notes.trim() ? `Notes: ${notes.trim()}` : "",
    ]
      .filter(Boolean)
      .join(" ");

    try {
      const { lead } = await api.post<{ ok: boolean; lead: Lead }>(
        "/leads",
        {
          name: name.trim(),
          phone: phoneCheck.phone,
          city: SITE.city,
          leadType: "rx_quote",
          serviceCategory: selectedCat.slug,
          area: area.trim() || "HSR Layout & nearby",
          pincode: pincode.trim() || undefined,
          prescriptionFileId: rx.fileId,
          message: composedMessage.slice(0, 1000),
          website,
        },
        { anonymous: true },
      );
      setSubmittedLead(lead);
    } catch (err) {
      setError(errorMessage(err, "Couldn't submit your prescription request. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedLead) {
    const refCode = `RX-${submittedLead.id.slice(0, 8).toUpperCase()}`;
    const promise = callbackPromiseAt();
    const waText = `Hi Nivar, I uploaded my prescription (${refCode}) for ${selectedCat.label}. Name: ${submittedLead.name}.`;
    const waHref = SITE.whatsapp ? `https://wa.me/${SITE.whatsapp.number}?text=${encodeURIComponent(waText)}` : null;

    return (
      <div className="mx-auto max-w-2xl animate-fade-up rounded-3xl border border-border bg-card p-6 shadow-soft sm:p-8">
        <div className="flex items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-success-bg text-success">
            <CheckCircle2 className="size-6" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <span className="tabular inline-flex rounded-full bg-muted px-2.5 py-0.5 font-mono text-caption font-semibold text-foreground-2">
              Ref {refCode}
            </span>
            <h2 className="mt-2 font-display text-2xl leading-tight font-semibold text-foreground">
              Prescription received
            </h2>
            <p className="mt-1.5 text-small leading-relaxed text-foreground-2">
              Our care coordinator is reviewing your prescription for{" "}
              <strong className="font-semibold text-foreground">{selectedCat.label}</strong> and will call you to confirm the exact
              upfront price &amp; nurse slot within 15–30 minutes.
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-2xl border border-border bg-background p-4">
          <p className="flex items-center gap-2 text-small font-semibold text-foreground">
            <Clock className="size-4 shrink-0 text-primary" aria-hidden />
            {promise.state === "open"
              ? `Expected call by ${promise.by} IST`
              : promise.state === "closing"
                ? `We close at ${promise.closesAt} IST — we'll call shortly or right after ${promise.opensAt} IST`
                : `We open at ${promise.opensAt} IST — your prescription is first in queue`}
          </p>
          <ul className="mt-2.5 space-y-1.5 text-sm text-foreground-2">
            <li>1. A Nivar nurse reviews drug, dosage, and supplies from your prescription.</li>
            <li>2. We share the locked upfront price before confirming your nurse dispatch.</li>
            <li>3. Pay online or pay at visit (UPI / cash) once your nurse arrives.</li>
          </ul>
        </div>

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          {waHref ? (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-whatsapp px-5 text-small font-semibold text-whatsapp-ink transition-colors hover:bg-whatsapp-hover focus-ring"
            >
              <MessageCircle className="size-4" aria-hidden /> Send on WhatsApp instead
            </a>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(waText);
                toast.success("Reference copied", { description: `${refCode} copied to clipboard.` });
              }}
              className="h-12 flex-1 rounded-full text-small font-semibold"
            >
              <Copy className="size-4" aria-hidden /> Copy reference ({refCode})
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setSubmittedLead(null);
              setRx(null);
              setNotes("");
            }}
            className="h-12 rounded-full px-5 text-small font-semibold"
          >
            Upload another Rx
          </Button>
        </div>

        {onBrowseFixed && (
          <p className="mt-4 text-center text-sm text-muted-foreground">
            Need a fixed-price ECG or Home Check-up too?{" "}
            <button
              type="button"
              onClick={onBrowseFixed}
              className="font-semibold text-primary underline underline-offset-4 outline-none focus-ring"
            >
              Book self-serve visit
            </button>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={submit} className="space-y-5" noValidate>
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          aria-hidden="true"
          className="sr-only"
        />

        {/* Category selector */}
        <section className="rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-5">
          <h2 className="text-base font-semibold text-foreground">1. What did your doctor prescribe?</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Nursing procedures &amp; lab panels require a valid prescription — we quote the exact upfront fee in ~15 min.
          </p>
          <div className="mt-3.5 flex flex-wrap gap-2" role="radiogroup" aria-label="Service category">
            {RX_CATEGORIES.map((c) => {
              const selected = category === c.slug;
              const Icon = c.icon;
              return (
                <button
                  key={c.slug}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setCategory(c.slug)}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 py-2 text-small font-medium transition-colors outline-none focus-ring",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground hover:border-primary/40",
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {c.short}
                </button>
              );
            })}
          </div>
          <p className="mt-2.5 text-sm text-foreground-2">{selectedCat.hint}</p>
        </section>

        {/* Native photo / PDF uploader */}
        <section className="rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-5">
          <h2 className="mb-3 text-base font-semibold text-foreground">2. Upload prescription photo or PDF</h2>
          <RxUploader
            value={rx}
            onChange={(next) => {
              setRx(next);
              setError(null);
            }}
          />
        </section>

        {/* Contact & Timing — ZERO OTP */}
        <section className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-5">
          <div>
            <h2 className="text-base font-semibold text-foreground">3. Where should we call with your quote?</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">No account or OTP needed — we call within 15–30 minutes.</p>
          </div>

          <div className="space-y-1.5">
            <span className={fieldLabelClass}>Preferred timing</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Preferred timing">
              {TIMING_OPTIONS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={timing === t.id}
                  onClick={() => setTiming(t.id)}
                  className={cn(
                    "min-h-11 rounded-full border px-4 py-2 text-sm font-medium transition-colors outline-none focus-ring",
                    timing === t.id
                      ? "border-primary bg-accent font-semibold text-primary"
                      : "border-border bg-background text-foreground hover:border-primary/40",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-name`} className={fieldLabelClass}>
                Your name
              </label>
              <Input
                id={`${uid}-name`}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                placeholder="e.g. Ananya Rao"
                autoComplete="name"
                className={inputClass}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`${uid}-phone`} className={fieldLabelClass}>
                Mobile number
              </label>
              <div className="flex h-12 items-center overflow-hidden rounded-xl border border-input bg-card focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                <span className="flex h-full items-center border-r border-input bg-muted/60 px-3 text-small font-semibold text-foreground/80">
                  +91
                </span>
                <input
                  id={`${uid}-phone`}
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="98765 43210"
                  value={groupDigits(phone)}
                  onChange={(e) => {
                    setPhone(phoneDigits(e.target.value));
                    setError(null);
                  }}
                  className="tabular h-full min-w-0 flex-1 bg-transparent px-3 text-base outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-area`} className={fieldLabelClass}>
                Area / Apartment <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <Input
                id={`${uid}-area`}
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="e.g. HSR Sector 2 / Koramangala 3rd Block"
                className={inputClass}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-pin`} className={fieldLabelClass}>
                Pincode <span className="font-normal text-muted-foreground">(opt.)</span>
              </label>
              <Input
                id={`${uid}-pin`}
                inputMode="numeric"
                maxLength={6}
                value={pincode}
                onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="560102"
                className={cn(inputClass, "tabular")}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={`${uid}-notes`} className={fieldLabelClass}>
              Anything else we should know? <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id={`${uid}-notes`}
              rows={2}
              maxLength={600}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="E.g. medicine is already at home, booking for my father (age 68)"
              className="rounded-xl bg-card px-3.5 py-2.5 text-base md:text-base"
            />
          </div>

          {error && (
            <p role="alert" className={fieldErrorClass}>
              {error}
            </p>
          )}

          <Button type="submit" disabled={submitting} className="h-14 w-full rounded-full text-base font-semibold sm:h-12">
            {submitting ? (
              <>
                <LoaderCircle className="size-4 animate-spin" aria-hidden /> Sending prescription…
              </>
            ) : (
              <>
                Get quote &amp; nurse slot <ArrowRight className="size-4" aria-hidden />
              </>
            )}
          </Button>
        </section>
      </form>

      {/* Right clinical-trust rail */}
      <aside className="space-y-4 lg:sticky lg:top-24">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-soft">
          <p className="text-small font-semibold text-foreground">How Prescription Fast-Track works</p>
          <ol className="mt-3 space-y-3 text-sm text-foreground-2">
            <li className="flex gap-2.5">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-caption font-semibold text-primary">
                1
              </span>
              <span>Upload your doctor&apos;s prescription photo or PDF — zero OTP required.</span>
            </li>
            <li className="flex gap-2.5">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-caption font-semibold text-primary">
                2
              </span>
              <span>Our nurse coordinator verifies the order and calls in 15–30 min with an exact, all-inclusive price.</span>
            </li>
            <li className="flex gap-2.5">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-caption font-semibold text-primary">
                3
              </span>
              <span>A full-time KSNC Registered Nurse visits with sealed single-use sterile kits.</span>
            </li>
          </ol>
          <p className="mt-4 flex items-center gap-2 border-t border-border pt-3.5 text-sm font-medium text-foreground">
            <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
            ₹0 travel fee · HSR Layout &amp; nearby
          </p>
        </div>

        {SITE.whatsapp && (
          <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
            <p className="text-sm font-medium text-foreground">Prefer WhatsApp?</p>
            <p className="mt-0.5 text-sm text-muted-foreground">Send your prescription photo directly to our HSR desk.</p>
            <a
              href={`https://wa.me/${SITE.whatsapp.number}?text=${encodeURIComponent(`Hi Nivar, I'd like to share a prescription for ${selectedCat.label}.`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-whatsapp px-4 text-sm font-semibold text-whatsapp-ink transition-colors hover:bg-whatsapp-hover focus-ring"
            >
              <MessageCircle className="size-4" aria-hidden /> Send on WhatsApp
            </a>
          </div>
        )}
      </aside>
    </div>
  );
}
