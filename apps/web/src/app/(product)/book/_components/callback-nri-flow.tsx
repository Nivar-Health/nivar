"use client";

import { useId, useState } from "react";
import { ArrowRight, CheckCircle2, Clock, Copy, Globe2, LoaderCircle, MessageCircle, PhoneCall, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import { SITE, callbackPromiseAt } from "@/lib/site-facts";
import type { Lead } from "@/lib/types";
import { cn } from "@/lib/utils";
import { fieldErrorClass, fieldLabelClass, inputClass, selectClass } from "@/app/(product)/app/_components/address-form";

const WHO_OPTIONS = ["Myself", "A parent", "A spouse / family member", "A child"] as const;
const LANGUAGES = ["English", "Kannada", "Hindi"] as const;

export function CallbackNriFlow({
  initialNri = false,
  initialNeed = "",
  defaultArea = "",
  defaultPincode = "",
  onBackToBook,
}: {
  initialNri?: boolean;
  initialNeed?: string;
  defaultArea?: string;
  defaultPincode?: string;
  onBackToBook?: () => void;
}) {
  const uid = useId();
  const [isNri, setIsNri] = useState(initialNri);
  const [whoFor, setWhoFor] = useState<string>(initialNri ? "A parent" : "A parent");
  const [need, setNeed] = useState(initialNeed);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [overseasContact, setOverseasContact] = useState("");
  const [area, setArea] = useState(defaultArea);
  const [pincode, setPincode] = useState(defaultPincode);
  const [language, setLanguage] = useState<string>("English");
  const [notes, setNotes] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<Lead | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (name.trim().length < 2) {
      setError("Please enter your name.");
      return;
    }
    const phoneCheck = checkPhone(phone);
    if (!phoneCheck.ok) {
      setError(
        isNri
          ? `Parent / Bengaluru family mobile: ${phoneCheck.message}`
          : phoneCheck.message,
      );
      return;
    }
    if (isNri && !overseasContact.trim()) {
      setError("Please add your international WhatsApp number or email so we can coordinate with you directly.");
      return;
    }

    setSubmitting(true);
    setError(null);

    const parts = [
      need.trim() ? `Asking about: ${need.trim()}.` : "",
      isNri && overseasContact.trim() ? `Overseas contact (booker): ${overseasContact.trim()}.` : "",
      notes.trim() ? `Notes: ${notes.trim()}` : "",
    ].filter(Boolean);

    try {
      const { lead } = await api.post<{ ok: boolean; lead: Lead }>(
        "/leads",
        {
          name: name.trim(),
          phone: phoneCheck.phone,
          city: SITE.city,
          leadType: isNri ? "nri" : "callback",
          serviceCategory: need.trim() || (isNri ? "nri-parent-care" : "general-callback"),
          whoFor,
          preferredLanguage: language,
          area: area.trim() || "HSR Layout & nearby",
          pincode: /^\d{6}$/.test(pincode) ? pincode : undefined,
          message: parts.join(" ").slice(0, 1000),
          website,
        },
        { anonymous: true },
      );
      setSubmitted(lead);
    } catch (err) {
      setError(errorMessage(err, "Couldn't send your request. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const promise = callbackPromiseAt();
  const waHref = SITE.whatsapp
    ? `https://wa.me/${SITE.whatsapp.number}?text=${encodeURIComponent(
        isNri
          ? `Hi Nivar, I'm booking from outside India for my parents in Bengaluru${need ? ` (${need})` : ""}.`
          : `Hi Nivar, I'd like help booking a home visit${need ? ` for ${need}` : ""}.`,
      )}`
    : null;

  if (submitted) {
    const refCode = `${isNri ? "NRI" : "CB"}-${submitted.id.slice(0, 8).toUpperCase()}`;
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
              {isNri ? "NRI care request received" : "Callback request received"}
            </h2>
            <p className="mt-1.5 text-small leading-relaxed text-foreground-2">
              {isNri
                ? "Our HSR care coordinator will reach out on your international WhatsApp / email and coordinate directly with your family in Bengaluru — with updates and the signed report shared with both of you."
                : "A Nivar care coordinator will call you shortly to confirm your slot and answer any questions."}
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-2xl border border-border bg-background p-4">
          <p className="flex items-center gap-2 text-small font-semibold text-foreground">
            <Clock className="size-4 shrink-0 text-primary" aria-hidden />
            {promise.state === "open"
              ? `We'll reach out by ${promise.by} IST`
              : promise.state === "closing"
                ? `Our desk closes at ${promise.closesAt} IST — we'll reach out shortly or at ${promise.opensAt} IST`
                : `Our Bengaluru desk opens at ${promise.opensAt} IST — your request is prioritised`}
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          {waHref ? (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-whatsapp px-5 text-small font-semibold text-whatsapp-ink transition-colors hover:bg-whatsapp-hover focus-ring"
            >
              <MessageCircle className="size-4" aria-hidden /> Chat on WhatsApp now
            </a>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(`Nivar Health request ${refCode} (${submitted.name})`);
                toast.success("Reference copied", { description: `${refCode} copied to clipboard.` });
              }}
              className="h-12 flex-1 rounded-full text-small font-semibold"
            >
              <Copy className="size-4" aria-hidden /> Copy reference ({refCode})
            </Button>
          )}
          {onBackToBook && (
            <Button type="button" variant="outline" onClick={onBackToBook} className="h-12 rounded-full px-5 text-small font-semibold">
              Back to booking
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={submit} className="space-y-5 rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-6" noValidate>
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

        {/* Bengaluru Callback vs NRI switch */}
        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-muted p-1" role="tablist" aria-label="Callback type">
          <button
            type="button"
            role="tab"
            aria-selected={!isNri}
            onClick={() => {
              setIsNri(false);
              setError(null);
            }}
            className={cn(
              "flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors outline-none focus-ring",
              !isNri ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <PhoneCall className="size-4 shrink-0" aria-hidden />
            Bengaluru callback
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isNri}
            onClick={() => {
              setIsNri(true);
              setWhoFor("A parent");
              setError(null);
            }}
            className={cn(
              "flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors outline-none focus-ring",
              isNri ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Globe2 className="size-4 shrink-0" aria-hidden />
            Outside India (NRI)
          </button>
        </div>

        <div>
          <h2 className="text-lg font-semibold text-foreground">
            {isNri ? "Book for your parents in Bengaluru from abroad" : "Request a call from a Nivar care coordinator"}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {isNri
              ? "No Indian SIM or OTP required. We coordinate on your international WhatsApp/email and keep both you and your parents updated."
              : "Tell us what you need — no OTP or account required. We call back within 30 minutes (7 AM–8 PM IST)."}
          </p>
        </div>

        <div className="space-y-1.5">
          <span className={fieldLabelClass}>Who is the visit for?</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Who is the visit for">
            {WHO_OPTIONS.map((w) => (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={whoFor === w}
                onClick={() => setWhoFor(w)}
                className={cn(
                  "min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors outline-none focus-ring",
                  whoFor === w
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-foreground hover:border-primary/40",
                )}
              >
                {w}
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
              placeholder="Full name"
              autoComplete="name"
              className={inputClass}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor={`${uid}-phone`} className={fieldLabelClass}>
              {isNri ? "Parent / family Bengaluru mobile" : "Mobile number"}
            </label>
            <div className="flex h-12 items-center overflow-hidden rounded-xl border border-input bg-card focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
              <span className="flex h-full items-center border-r border-input bg-muted/60 px-3 text-small font-semibold text-foreground/80">
                +91
              </span>
              <input
                id={`${uid}-phone`}
                type="tel"
                inputMode="numeric"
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

        {isNri && (
          <div className="space-y-1.5">
            <label htmlFor={`${uid}-overseas`} className={fieldLabelClass}>
              Your international WhatsApp number or email
            </label>
            <Input
              id={`${uid}-overseas`}
              value={overseasContact}
              onChange={(e) => {
                setOverseasContact(e.target.value);
                setError(null);
              }}
              placeholder="e.g. +1 (415) 555-0192 or +44 7700 900123 / name@email.com"
              className={inputClass}
            />
            <p className="text-caption text-muted-foreground">
              We&apos;ll send visit milestones and the doctor&apos;s signed report directly to you as well.
            </p>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={`${uid}-need`} className={fieldLabelClass}>
              What care do you need? <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Input
              id={`${uid}-need`}
              value={need}
              onChange={(e) => setNeed(e.target.value)}
              placeholder="e.g. Heart Check, Monthly parent vitals, ECG"
              className={inputClass}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor={`${uid}-lang`} className={fieldLabelClass}>
              Preferred language
            </label>
            <select
              id={`${uid}-lang`}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className={selectClass}
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
          <div className="space-y-1.5">
            <label htmlFor={`${uid}-area`} className={fieldLabelClass}>
              Bengaluru area / apartment <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Input
              id={`${uid}-area`}
              value={area}
              onChange={(e) => setArea(e.target.value)}
              placeholder="e.g. HSR Sector 3, Prestige Ferns"
              className={inputClass}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`${uid}-pin`} className={fieldLabelClass}>
              Pincode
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
            Notes or preferred call window <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Textarea
            id={`${uid}-notes`}
            rows={2}
            maxLength={600}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={
              isNri
                ? "E.g. Please WhatsApp me first (London time); parents are home mornings"
                : "E.g. Looking for a monthly BP & sugar check for my mother"
            }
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
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Sending request…
            </>
          ) : (
            <>
              {isNri ? "Submit NRI concierge request" : "Request callback"} <ArrowRight className="size-4" aria-hidden />
            </>
          )}
        </Button>
      </form>

      <aside className="space-y-4 lg:sticky lg:top-24">
        <div className="rounded-2xl border border-border bg-card p-5 shadow-soft">
          <p className="text-small font-semibold text-foreground">Built for families &amp; elderly parents</p>
          <ul className="mt-3 space-y-2.5 text-sm text-foreground-2">
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>{SITE.forFamily.updates}</span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>{SITE.forFamily.report}</span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <span>Pay-at-visit or remote online payment supported.</span>
            </li>
          </ul>
        </div>

        {waHref && (
          <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
            <p className="text-sm font-semibold text-foreground">Instant WhatsApp concierge</p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Message our HSR Layout care desk directly from anywhere in the world.
            </p>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-whatsapp px-4 text-sm font-semibold text-whatsapp-ink transition-colors hover:bg-whatsapp-hover focus-ring"
            >
              <MessageCircle className="size-4" aria-hidden /> Open WhatsApp
            </a>
          </div>
        )}
      </aside>
    </div>
  );
}
