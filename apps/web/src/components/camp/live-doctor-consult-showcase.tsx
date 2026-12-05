"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  Droplet,
  Gauge,
  Scale,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Video,
  Wind,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface LiveDoctorConsultShowcaseProps {
  ctaHref?: string;
  ctaLabel?: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  compact?: boolean;
  className?: string;
}

interface ConsultScenario {
  id: string;
  tabLabel: string;
  doctorName: string;
  doctorCreds: string;
  vitals: {
    bp: string;
    spo2: string;
    sugar: string;
    bmi: string;
  };
  vitalsNote: string;
  recommendationChip: string;
  outcomeHeadline: string;
  outcomeCopy: string;
  tone: "teal" | "signal" | "amber";
}

const SCENARIOS: readonly ConsultScenario[] = [
  {
    id: "single-prick",
    tabLabel: "1. Single Prick",
    doctorName: "Dr. Meera Nair",
    doctorCreds: "MBBS · KMC Registered · Nivar Doctor",
    vitals: { bp: "126/82", spo2: "99%", sugar: "148 mg/dL", bmi: "24.4" },
    vitalsNote: "Random sugar slightly elevated",
    recommendationChip: "Single needle prick: HbA1c added before draw",
    outcomeHeadline: "One gentle needle prick — zero guesswork",
    outcomeCopy:
      "When our doctor spots a useful check like HbA1c, Thyroid, or Lipid from your fresh vitals, your nurse draws everything in one single blood draw.",
    tone: "teal",
  },
  {
    id: "optimal",
    tabLabel: "2. Honest Advice",
    doctorName: "Dr. Arjun Kulkarni",
    doctorCreds: "MBBS · KMC Registered · Nivar Doctor",
    vitals: { bp: "116/74", spo2: "99%", sugar: "92 mg/dL", bmi: "21.6" },
    vitalsNote: "All 5 camp vitals within optimal range",
    recommendationChip: "Vitals optimal — no extra tests needed",
    outcomeHeadline: "Only take tests you genuinely need",
    outcomeCopy:
      "Never over-test. If your vitals look great and you have no symptoms, our doctor reassures you honestly and keeps it simple with your Free CBC.",
    tone: "signal",
  },
  {
    id: "triage",
    tabLabel: "3. Instant Triage",
    doctorName: "Dr. Meera Nair",
    doctorCreds: "MBBS · KMC Registered · Nivar Doctor",
    vitals: { bp: "146/94", spo2: "98%", sugar: "104 mg/dL", bmi: "25.2" },
    vitalsNote: "Elevated resting blood pressure",
    recommendationChip: "Borderline BP — repeat reading & action plan",
    outcomeHeadline: "Immediate guidance instead of worrying",
    outcomeCopy:
      "Borderline BP or sugar reading at the canopy? Speak to our doctor immediately for medication timing, rest repeat check, and calm next steps.",
    tone: "amber",
  },
];

const EQ_HEIGHTS = [
  [0.35, 0.95, 0.45, 0.8, 0.35],
  [0.6, 0.3, 1, 0.4, 0.6],
  [0.4, 0.85, 0.35, 1, 0.4],
  [0.8, 0.45, 0.9, 0.3, 0.8],
  [0.3, 0.7, 0.5, 0.85, 0.3],
];

/**
 * 60fps CSS/Motion animated showcase for Nivar's Live Free Online Consultation with a
 * KMC-registered Nivar Doctor at the camp canopy. Respects `prefers-reduced-motion` and
 * strictly adheres to Nivar Jade/Camp Teal/Signal/Marigold palette.
 */
export function LiveDoctorConsultShowcase({
  ctaHref = "/camp/salarpuria-sanctity#register",
  ctaLabel = "Pre-book your free doctor slot",
  secondaryHref,
  secondaryLabel,
  compact = false,
  className,
}: LiveDoctorConsultShowcaseProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIdx((cur) => (cur + 1) % SCENARIOS.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [paused]);

  const current = SCENARIOS[activeIdx];

  return (
    <MotionConfig reducedMotion="user">
      <section
        aria-labelledby="live-doctor-consult-title"
        className={cn(
          "theme-pine relative isolate overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#013A48_0%,#014C5E_45%,#0B6E75_82%,#012B36_100%)] text-white shadow-[0_24px_56px_-28px_rgb(1_43_54/0.55)] ring-1 ring-white/15",
          compact ? "p-5 sm:p-6" : "p-5 sm:p-8 lg:p-10",
          className,
        )}
      >
        {/* Subtle ambient teal glow (pure radial gradient, zero busy patterns) */}
        <div
          aria-hidden
          className="pointer-events-none absolute -top-28 -right-24 -z-10 size-80 rounded-full bg-[radial-gradient(closest-side,rgb(95_214_166/0.22),transparent)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -left-24 -z-10 size-72 rounded-full bg-[radial-gradient(closest-side,rgb(242_165_65/0.14),transparent)]"
        />

        <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] lg:gap-10">
          {/* Left Narrative Column */}
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/14 px-3 py-1 text-caption font-semibold text-mint-glow ring-1 ring-white/15">
                <span className="live-dot size-2! text-trace" aria-hidden />
                LIVE · Free KMC Doctor On Call
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-caption font-semibold text-white ring-1 ring-white/12">
                <BadgeCheck className="size-3.5 text-trace" aria-hidden />
                ₹0 Consultation Fee
              </span>
            </div>

            <h2
              id="live-doctor-consult-title"
              className={cn(
                "font-display leading-[1.12] font-semibold tracking-tight text-white",
                compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl lg:text-[2.25rem]",
              )}
            >
              Free live consultation with a professional Nivar doctor.
            </h2>

            <p className="max-w-[50ch] text-small leading-relaxed text-on-pine sm:text-base">
              Have any doubt before your test or about your vitals? Visit our canopy anytime or pre-book your slot for a
              live free online consultation with a KMC-registered Nivar doctor right beside our nurse.
            </p>

            <ul className="space-y-2.5 pt-1 text-sm text-white/95">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-trace" aria-hidden />
                <span>
                  <strong className="font-semibold">Single needle prick:</strong> add recommended tests before your
                  blood draw so you are never pricked twice.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-trace" aria-hidden />
                <span>
                  <strong className="font-semibold">Fresh vitals on screen:</strong> your doctor sees your live BP,
                  SpO₂, instant sugar &amp; BMI as our nurse records them.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-trace" aria-hidden />
                <span>
                  <strong className="font-semibold">Zero pressure, clear advice:</strong> fasting &amp; morning
                  medication guidance before you decide on any subsidized panel.
                </span>
              </li>
            </ul>

            <div className="flex flex-col gap-2.5 pt-2 sm:flex-row sm:flex-wrap sm:items-center">
              <Link
                href={ctaHref}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-marigold px-4 py-2.5 text-center text-small font-semibold text-ink shadow-xs transition-colors hover:bg-marigold-hover focus-ring sm:w-auto sm:px-6"
              >
                <Video className="size-4 shrink-0" aria-hidden />
                <span>{ctaLabel}</span>
                <ArrowRight className="size-4 shrink-0" aria-hidden />
              </Link>
              {secondaryHref && secondaryLabel && (
                <Link
                  href={secondaryHref}
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-white/25 bg-white/10 px-4 py-2.5 text-center text-sm font-semibold text-white transition-colors hover:bg-white/18 focus-ring sm:w-auto sm:px-5"
                >
                  {secondaryLabel}
                </Link>
              )}
            </div>
          </div>

          {/* Right Animated Live Clinical Walkthrough Card */}
          <div className="min-w-0 rounded-[1.5rem] border border-white/15 bg-pond/80 p-4 shadow-soft backdrop-blur-md sm:p-5">
            {/* Live Doctor Video/Voice Header with Pulsing Rings & Animated Equalizer */}
            <div className="flex items-center justify-between gap-2.5 border-b border-white/12 pb-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="relative grid size-12 shrink-0 place-items-center">
                  <motion.span
                    aria-hidden
                    className="absolute inset-0 rounded-full border border-trace/55"
                    animate={{ scale: [1, 1.32, 1], opacity: [0.65, 0, 0.65] }}
                    transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
                  />
                  <motion.span
                    aria-hidden
                    className="absolute inset-0 rounded-full bg-trace/20"
                    animate={{ scale: [1, 1.16, 1], opacity: [0.45, 0.12, 0.45] }}
                    transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
                  />
                  <span className="relative grid size-11 place-items-center rounded-full bg-primary text-white ring-2 ring-trace/70">
                    <Stethoscope className="size-5" aria-hidden />
                  </span>
                </div>

                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{current.doctorName}</p>
                  <p className="truncate text-xs text-on-pine-2">{current.doctorCreds}</p>
                </div>
              </div>

              {/* 5-bar live voice waveform */}
              <div
                aria-hidden
                className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/10 px-3 ring-1 ring-white/12"
              >
                <span className="mr-1 text-[11px] font-semibold text-trace">Live</span>
                {EQ_HEIGHTS.map((frames, i) => (
                  <motion.span
                    key={i}
                    className="h-4 w-0.5 origin-center rounded-full bg-trace"
                    animate={{ scaleY: frames }}
                    transition={{
                      duration: 1.15 + i * 0.12,
                      repeat: Infinity,
                      ease: "easeInOut",
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Fresh Canopy Vitals Streaming Bar */}
            <div className="mt-3.5 min-w-0">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] font-medium text-on-pine-2">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 shrink-0 text-trace" aria-hidden />
                  Live Canopy Vitals Feed
                </span>
                <span className="text-mint-glow">{current.vitalsNote}</span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { icon: Gauge, label: "BP", val: current.vitals.bp },
                  { icon: Wind, label: "SpO₂", val: current.vitals.spo2 },
                  { icon: Droplet, label: "Sugar", val: current.vitals.sugar },
                  { icon: Scale, label: "BMI", val: current.vitals.bmi },
                ].map((v) => {
                  const Icon = v.icon;
                  return (
                    <div key={v.label} className="min-w-0 rounded-xl bg-white/10 px-2.5 py-2 ring-1 ring-white/10">
                      <span className="flex items-center gap-1 text-[10.5px] font-medium text-on-pine-2">
                        <Icon className="size-3 shrink-0 text-trace" aria-hidden />
                        {v.label}
                      </span>
                      <span className="tabular mt-0.5 block truncate text-sm font-bold text-white">{v.val}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Animated Actionable Recommendation & Outcome Card */}
            <div className="mt-3.5 min-h-[7.75rem] min-w-0">
              <AnimatePresence mode="wait">
                <motion.div
                  key={current.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className="rounded-2xl border border-white/14 bg-white/10 p-3.5"
                >
                  <span
                    className={cn(
                      "inline-flex max-w-full items-start gap-1.5 rounded-2xl px-2.5 py-1 text-xs leading-snug font-semibold",
                      current.tone === "signal"
                        ? "bg-signal/30 text-mint-glow ring-1 ring-trace/40"
                        : current.tone === "amber"
                          ? "bg-marigold/25 text-amber-on-dark ring-1 ring-marigold/40"
                          : "bg-trace/20 text-mint-glow ring-1 ring-trace/35",
                    )}
                  >
                    <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>{current.recommendationChip}</span>
                  </span>
                  <p className="mt-2.5 text-sm font-semibold text-white">{current.outcomeHeadline}</p>
                  <p className="mt-1 text-xs leading-relaxed text-on-pine">{current.outcomeCopy}</p>
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Interactive Scenario Switcher Pills */}
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Sample live consult scenarios">
                {SCENARIOS.map((sc, idx) => {
                  const active = idx === activeIdx;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setActiveIdx(idx);
                        setPaused(true);
                      }}
                      className={cn(
                        "rounded-full px-3 py-1 text-xs font-semibold transition-colors outline-none focus-ring",
                        active
                          ? "bg-white text-ink"
                          : "bg-white/10 text-on-pine hover:bg-white/18 hover:text-white",
                      )}
                    >
                      {sc.tabLabel}
                    </button>
                  );
                })}
              </div>
              <span className="text-[11px] text-on-pine-2">Sample consult flow</span>
            </div>
          </div>
        </div>
      </section>
    </MotionConfig>
  );
}
