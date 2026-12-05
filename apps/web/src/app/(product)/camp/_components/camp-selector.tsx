"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  LoaderCircle,
  MapPin,
  ShieldCheck,
  Stethoscope,
  TestTubeDiagonal,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { AdaptivePatientShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorMessage } from "@/lib/api";
import type { CampPublicDto } from "@/lib/camp-types";
import { checkPhone, formatPhone as groupDigits, phoneDigits } from "@/lib/phone";
import { SITE } from "@/lib/site-facts";
import { fieldErrorClass, fieldLabelClass, inputClass } from "@/app/(product)/app/_components/address-form";
import { Surface } from "@/app/(product)/app/_components/shared";

function formatCampDateIst(iso: string | null | undefined): string {
  const clean = (iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return "";
  const d = new Date(`${clean}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return clean;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

function formatClock(hhmm: string): string {
  const [hRaw, mRaw] = (hhmm || "").split(":");
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (!Number.isFinite(h)) return hhmm;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const period = h >= 12 ? "PM" : "AM";
  return m ? `${h12}:${String(m).padStart(2, "0")} ${period}` : `${h12}:00 ${period}`;
}

export function CampSelector() {
  const uid = useId();
  const [camps, setCamps] = useState<CampPublicDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // RWA society camp request form state
  const [societyName, setSocietyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [locality, setLocality] = useState("");
  const [submittingRwa, setSubmittingRwa] = useState(false);
  const [rwaError, setRwaError] = useState<string | null>(null);
  const [rwaSent, setRwaSent] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<{ camps: CampPublicDto[] }>("/camp", { signal: controller.signal, anonymous: true })
      .then((res) => {
        setCamps(Array.isArray(res.camps) ? res.camps : []);
        setError(null);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(err, "Couldn't load society camps right now."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const submitRwaInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRwa) return;
    if (societyName.trim().length < 2) {
      setRwaError("Enter your apartment or society name.");
      return;
    }
    if (contactName.trim().length < 2) {
      setRwaError("Enter your name.");
      return;
    }
    const check = checkPhone(contactPhone);
    if (!check.ok) {
      setRwaError(check.message);
      return;
    }
    setSubmittingRwa(true);
    setRwaError(null);
    try {
      await api.post(
        "/leads",
        {
          name: contactName.trim(),
          phone: check.phone,
          city: SITE.city,
          leadType: "callback",
          serviceCategory: "society-camp-rwa",
          area: locality.trim() || societyName.trim(),
          message: `RWA / Resident inquiry to host a Nivar Society Health Camp at ${societyName.trim()}${
            locality.trim() ? ` (${locality.trim()})` : ""
          }.`,
        },
        { anonymous: true },
      );
      setRwaSent(true);
      toast.success("Society camp request received!", {
        description: "Our Bengaluru community health team will reach out shortly.",
      });
    } catch (err) {
      setRwaError(errorMessage(err, "Couldn't send your request. Please try again."));
    } finally {
      setSubmittingRwa(false);
    }
  };

  return (
    <AdaptivePatientShell maxWidth="5xl" guestBadge="Society Health Camps · Bengaluru">
      <div className="space-y-8">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-aqua px-3 py-1 text-caption font-semibold text-primary">
            <Stethoscope className="size-3.5" aria-hidden />
            Nivar Community Health
          </span>
          <h1 className="mt-2 font-display text-2xl leading-tight font-semibold text-foreground sm:text-3xl">
            Society Health Camps
          </h1>
          <p className="mt-1.5 max-w-2xl text-small text-foreground-2">
            Preventive 5-parameter vitals, Free ECG (worth ₹399), 100 first-come free CBC blood tests, live
            KMC-registered Nivar doctor consultations, and subsidized NABL diagnostic packages starting at ₹399
            (individual tests from ₹79) — hosted right inside your residential community.
          </p>
        </div>

        {/* Active Society Camps */}
        {loading ? (
          <div className="space-y-4">
            <Skeleton className="h-64 rounded-3xl" />
          </div>
        ) : camps.length > 0 ? (
          <div className="space-y-5">
            {camps.map((camp) => {
              const pctClaimed =
                camp.freeCbcQuota > 0
                  ? Math.min(100, Math.round((camp.freeCbcClaimedCount / camp.freeCbcQuota) * 100))
                  : 0;
              const dateText = camp.dateTbd
                ? "Date announcing soon · Pre-registrations open"
                : formatCampDateIst(camp.campDate);
              return (
                <article
                  key={camp.id}
                  className="theme-pine relative overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_55%,#012B36_100%)] p-6 text-white shadow-soft sm:p-8"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 rounded-full bg-white/14 px-3 py-1 text-caption font-semibold text-mint-glow ring-1 ring-white/15">
                      <span className="live-dot size-2! text-trace" aria-hidden />
                      {camp.status === "live"
                        ? "Happening Live Today"
                        : camp.status === "paused"
                          ? "Registrations Temporarily Paused"
                          : "Pre-Registrations Open"}
                    </span>
                    <span className="tabular rounded-full bg-white/12 px-3 py-1 text-caption font-semibold text-white ring-1 ring-white/15">
                      {camp.freeCbcMode === "unlimited"
                        ? "Free CBC Open for All Residents"
                        : camp.freeCbcRemaining > 0
                          ? `${camp.freeCbcRemaining} of ${camp.freeCbcQuota} Free CBC spots left`
                          : "Free Vitals & Subsidized Panels Open"}
                    </span>
                  </div>

                  <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
                    <div className="space-y-4">
                      <div>
                        <p className="text-sm font-semibold text-mint-glow">
                          {camp.society.name} · {camp.society.locality}, {camp.society.city}
                        </p>
                        <h2 className="mt-1 font-display text-2xl leading-tight font-semibold text-white sm:text-3xl">
                          {camp.title}
                        </h2>
                        <p className="mt-2 max-w-2xl text-small leading-relaxed text-on-pine">
                          {camp.missionStatement || camp.subtitle}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-white/90">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarDays className="size-4 shrink-0 text-trace" aria-hidden />
                          {dateText}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="size-4 shrink-0 text-trace" aria-hidden />
                          {formatClock(camp.startTime)} – {formatClock(camp.endTime)} IST
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="size-4 shrink-0 text-trace" aria-hidden />
                          {camp.venue}
                        </span>
                      </div>

                      {/* FCFS / Unlimited Free CBC progress bar */}
                      <div className="max-w-md space-y-1.5 rounded-2xl bg-white/10 p-3.5 ring-1 ring-white/12">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                          <span className="inline-flex items-center gap-1.5 text-mint-glow">
                            <TestTubeDiagonal className="size-3.5" aria-hidden />
                            {camp.freeCbcMode === "unlimited"
                              ? "Complimentary CBC Blood Test"
                              : camp.freeCbcRemaining > 0
                                ? "Free CBC Blood Test Quota (FCFS)"
                                : "Complimentary CBC Quota Reached"}
                          </span>
                          <span className="tabular text-white">
                            {camp.freeCbcMode === "unlimited"
                              ? "Open for all"
                              : `${camp.freeCbcRemaining} / ${camp.freeCbcQuota} left`}
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-white/15">
                          <div
                            className="h-full rounded-full bg-trace transition-all duration-500"
                            style={{
                              width: `${
                                camp.freeCbcMode === "unlimited"
                                  ? 100
                                  : camp.freeCbcRemaining > 0
                                    ? Math.max(4, 100 - pctClaimed)
                                    : 100
                              }%`,
                            }}
                          />
                        </div>
                        <p className="text-[11px] text-on-pine-2">
                          {camp.freeCbcMode === "unlimited"
                            ? "Complimentary CBC (1 per mobile) · Free 5-Parameter Vitals, Free ECG (worth ₹399) & Free Doctor Consult · Packages from ₹399, tests from ₹79."
                            : "1 Free CBC per mobile · Free 5-Parameter Vitals, Free ECG (worth ₹399) & Free Doctor Consult · Packages from ₹399, tests from ₹79."}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2.5 sm:flex-row lg:flex-col">
                      <Link
                        href={`/camp/${camp.slug}`}
                        className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-marigold px-6 text-small font-semibold text-ink shadow-xs transition-colors hover:bg-marigold-hover focus-ring"
                      >
                        Pre-Register Free Slot
                        <ArrowRight className="size-4 shrink-0" aria-hidden />
                      </Link>
                      {typeof camp.availableSlots === "number" && (
                        <p className="text-center text-xs font-medium text-on-pine-2">
                          {camp.availableSlots} thirty-minute slots available
                        </p>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <article className="theme-pine relative overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_55%,#012B36_100%)] p-6 text-white shadow-soft sm:p-8">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/14 px-3 py-1 text-caption font-semibold text-mint-glow">
              <span className="live-dot size-2! text-trace" aria-hidden />
              Featured Society Pilot
            </span>
            <h2 className="mt-3 font-display text-2xl font-semibold text-white">
              Salarpuria Sanctity Health Camp
            </h2>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-mint-glow">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="size-4 shrink-0 text-trace" aria-hidden />
                Sunday, 6 Dec 2026
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="size-4 shrink-0 text-trace" aria-hidden />
                7:00 AM – 5:00 PM IST
              </span>
            </p>
            <p className="mt-2 max-w-2xl text-small text-on-pine">
              Free 5-parameter vitals check (BP, SpO₂, instant blood sugar, weight &amp; height + BMI), Free ECG (worth
              ₹399), first 100 free CBC blood tests, optional free pre-test doctor consultation, and subsidized NABL
              packages from ₹399 (individual tests from ₹79).
            </p>
            {error && <p className="mt-2 text-xs text-amber-on-dark">{error}</p>}
            <div className="mt-5">
              <Link
                href="/camp/salarpuria-sanctity"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-marigold px-6 text-small font-semibold text-ink transition-colors hover:bg-marigold-hover focus-ring"
              >
                Open Salarpuria Sanctity Camp
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </article>
        )}

        {/* Clinical Trust Pillars */}
        <section aria-label="Nivar camp standards" className="grid gap-3 sm:grid-cols-3">
          {[
            {
              icon: ShieldCheck,
              title: "Full-Time KSNC Registered Nurses",
              body: "Utmost hygiene with sealed, single-use sterile lancets, needles, and calibrated medical monitors.",
            },
            {
              icon: Stethoscope,
              title: "Free Live KMC Doctor Consult",
              body: "Speak with our doctor before your blood draw so any recommended tests happen in a single needle prick.",
            },
            {
              icon: Users,
              title: "Zero-Queue 30-Min Slots",
              body: "Capped at 5 residents per 30-minute window to keep waits under 10 mins — early arrivals welcome if desk is free.",
            },
          ].map((pillar) => {
            const Icon = pillar.icon;
            return (
              <Surface key={pillar.title} className="p-4">
                <span className="grid size-10 place-items-center rounded-xl bg-aqua text-primary">
                  <Icon className="size-5" aria-hidden />
                </span>
                <h2 className="mt-3 text-small font-semibold text-foreground">{pillar.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{pillar.body}</p>
              </Surface>
            );
          })}
        </section>

        {/* Bring Nivar Health Camp to Your Society (RWA Lead Card) */}
        <section id="host-camp" aria-labelledby="rwa-inquiry-title" className="scroll-mt-24">
          <Surface className="p-5 sm:p-6">
            {rwaSent ? (
              <div className="flex items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-success-bg text-success">
                  <CheckCircle2 className="size-6" aria-hidden />
                </span>
                <div>
                  <h2 id="rwa-inquiry-title" className="text-base font-semibold text-foreground">
                    Thank you! Our community camp team will reach out shortly.
                  </h2>
                  <p className="mt-1 text-small text-foreground-2">
                    We&apos;ll coordinate with your RWA / Management Committee at {societyName} to plan a zero-cost
                    preventive health camp for your residents.
                  </p>
                </div>
              </div>
            ) : (
              <form onSubmit={submitRwaInquiry} className="space-y-4" noValidate>
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-aqua text-primary">
                    <Building2 className="size-5" aria-hidden />
                  </span>
                  <div>
                    <h2 id="rwa-inquiry-title" className="text-base font-semibold text-foreground">
                      Want a Nivar Health Camp at your society?
                    </h2>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      RWA member or resident in Bengaluru? Share your society details and our team will set up a free
                      vitals &amp; subsidized diagnostics camp at your clubhouse.
                    </p>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="space-y-1">
                    <label htmlFor={`${uid}-soc`} className={fieldLabelClass}>
                      Apartment / Society name
                    </label>
                    <Input
                      id={`${uid}-soc`}
                      value={societyName}
                      onChange={(e) => {
                        setSocietyName(e.target.value);
                        setRwaError(null);
                      }}
                      placeholder="Society or apartment name"
                      className={inputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor={`${uid}-loc`} className={fieldLabelClass}>
                      Locality
                    </label>
                    <Input
                      id={`${uid}-loc`}
                      value={locality}
                      onChange={(e) => setLocality(e.target.value)}
                      placeholder="Area or locality"
                      className={inputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor={`${uid}-name`} className={fieldLabelClass}>
                      Your name
                    </label>
                    <Input
                      id={`${uid}-name`}
                      value={contactName}
                      onChange={(e) => {
                        setContactName(e.target.value);
                        setRwaError(null);
                      }}
                      placeholder="Full name"
                      className={inputClass}
                    />
                  </div>
                  <div className="space-y-1">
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
                        placeholder="10-digit mobile number"
                        value={groupDigits(contactPhone)}
                        onChange={(e) => {
                          setContactPhone(phoneDigits(e.target.value));
                          setRwaError(null);
                        }}
                        className="tabular h-full min-w-0 flex-1 bg-transparent px-3 text-base outline-none"
                      />
                    </div>
                  </div>
                </div>

                {rwaError && (
                  <p role="alert" className={fieldErrorClass}>
                    {rwaError}
                  </p>
                )}

                <Button
                  type="submit"
                  variant="outline"
                  disabled={submittingRwa}
                  className="h-11 rounded-full px-5 text-small font-semibold"
                >
                  {submittingRwa ? (
                    <>
                      <LoaderCircle className="size-4 animate-spin" aria-hidden /> Sending…
                    </>
                  ) : (
                    <>
                      Request a camp for my society
                      <ArrowRight className="size-4" aria-hidden />
                    </>
                  )}
                </Button>
              </form>
            )}
          </Surface>
        </section>
      </div>
    </AdaptivePatientShell>
  );
}
