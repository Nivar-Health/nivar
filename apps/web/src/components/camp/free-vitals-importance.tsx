import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Droplet,
  Gauge,
  Ruler,
  Scale,
  ShieldCheck,
  Sparkles,
  Wind,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface FreeVitalsImportanceProps {
  ctaHref?: string;
  ctaLabel?: string;
  societyName?: string;
  compact?: boolean;
  className?: string;
}

interface VitalItem {
  id: string;
  name: string;
  icon: LucideIcon;
  range: string;
  why: string;
  safetyNote?: string;
}

const FREE_VITALS: readonly VitalItem[] = [
  {
    id: "bp",
    name: "Blood Pressure (BP)",
    icon: Gauge,
    range: "Normal <120/80 mmHg",
    why: "Often silent in early stages — a calibrated resting BP check catches hypertension and heart strain years before symptoms start.",
  },
  {
    id: "spo2",
    name: "SpO₂ (Blood Oxygen)",
    icon: Wind,
    range: "Normal ≥95%",
    why: "Checks how efficiently your lungs carry oxygen to your body — valuable for stamina, respiratory wellness, and senior residents.",
  },
  {
    id: "sugar",
    name: "Instant Blood Sugar",
    icon: Droplet,
    range: "10-sec glucometer check",
    why: "Screens hidden pre-diabetes and unexpected sugar spikes immediately, whether you arrive fasted or after breakfast.",
    safetyNote: "Utmost Safety: Brand-new sealed single-use sterile lancet & alcohol swab for every resident",
  },
  {
    id: "weight",
    name: "Weight (kg)",
    icon: Scale,
    range: "Calibrated digital scale",
    why: "Establishes an accurate clinical baseline and flags gradual metabolic, thyroid, or fluid-retention shifts early.",
  },
  {
    id: "height-bmi",
    name: "Height (cm) + Auto BMI",
    icon: Ruler,
    range: "South Asian BMI · 18.5–22.9 normal",
    why: "Paired with weight to auto-calculate your South Asian BMI — tailored specifically to Indian preventive cardiovascular cutoffs.",
  },
];

/**
 * Mobile-first educational showcase highlighting all 5 Free Basic Vitals at Nivar Society Health
 * Camps — 100% free for every resident even with zero paid blood tests, with explicit sterile
 * single-use safety messaging for Instant Blood Sugar.
 */
export function FreeVitalsImportance({
  ctaHref,
  ctaLabel = "Book a Free Vitals Slot",
  societyName = "Salarpuria Sanctity",
  compact = false,
  className,
}: FreeVitalsImportanceProps) {
  return (
    <section
      aria-labelledby="free-vitals-importance-title"
      className={cn(
        "rounded-[1.75rem] border border-primary/15 bg-card shadow-soft",
        compact ? "p-4 sm:p-6" : "p-5 sm:p-8",
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-bg px-3 py-1 text-caption font-semibold text-success">
              <Sparkles className="size-3.5" aria-hidden />
              100% Free for Every Resident — Even With Zero Paid Tests
            </span>
          </div>
          <h2
            id="free-vitals-importance-title"
            className={cn(
              "font-display leading-tight font-semibold tracking-tight text-foreground",
              compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl",
            )}
          >
            5 Essential Vitals Checks. Completely Free.
          </h2>
          <p className="max-w-2xl text-small leading-relaxed text-foreground-2">
            Walk in just for your Free 5-Parameter Vitals Check — no blood test or paid package required. Recorded by
            full-time KSNC registered nurses and saved straight to your Nivar Health Pass.
          </p>
        </div>

        {ctaHref && (
          <Link
            href={ctaHref}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-white transition-colors hover:bg-primary-hover focus-ring"
          >
            {ctaLabel}
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </Link>
        )}
      </div>

      {/* 5-card balanced layout: 1-col phone -> 2-col tablet -> 3 + 2 balanced desktop grid */}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {FREE_VITALS.map((vital, idx) => {
          const Icon = vital.icon;
          const desktopSpan = idx < 3 ? "lg:col-span-2" : "lg:col-span-3";
          return (
            <article
              key={vital.id}
              className={cn(
                "flex min-w-0 flex-col rounded-2xl border border-border/85 bg-background/70 p-4 transition-colors hover:border-primary/35",
                desktopSpan,
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-aqua text-primary">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-[11px] font-semibold text-success">
                  ₹0 · Free
                </span>
              </div>

              <h3 className="mt-3 text-base font-semibold text-foreground">{vital.name}</h3>
              <p className="mt-0.5 text-xs font-semibold text-primary">{vital.range}</p>
              <p className="mt-2 text-xs leading-relaxed text-foreground-2 sm:text-sm">{vital.why}</p>

              {vital.safetyNote && (
                <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-signal/25 bg-success-bg/75 px-2.5 py-2 text-[11.5px] leading-snug font-semibold text-signal-ink">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-signal" aria-hidden />
                  <span>{vital.safetyNote}</span>
                </p>
              )}
            </article>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/15 bg-aqua/45 px-4 py-3 text-xs text-ink sm:text-sm">
        <p className="flex items-start gap-2 font-medium">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>
            Want only the 5 Free Vitals at {societyName}? Select <strong>Free Vitals Only</strong> when booking — takes
            under 5 minutes and keeps your readings saved in your Nivar account.
          </span>
        </p>
      </div>
    </section>
  );
}
