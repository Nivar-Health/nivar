"use client";

import { useState, type ReactNode } from "react";
import { Activity, AlertTriangle, Droplet, Gauge, HeartPulse, Thermometer, Weight, Wind } from "lucide-react";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import {
  SUGAR_TYPE_LABEL,
  VITAL_INFO,
  sugarNormalRange,
  vitalAssessment,
  vitalToneClass,
  type VitalAssessment,
} from "@/lib/format";
import type { Vitals } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatBpReadingsBreakdown,
  formatScalarReadingsBreakdown,
  getActiveReadingCount,
} from "@/lib/vitals-avg";

export interface VitalRow {
  key: string;
  label: string;
  shortLabel: string;
  value: string | null;
  unit: string;
  range: string;
  /** Extra context shown with the range, e.g. "Fasting". */
  qualifier?: string;
  assessment: VitalAssessment | null;
  critical?: boolean;
  /** Number of valid (non-discarded) readings averaged into `value`. */
  readingCount?: number;
  /** Full provenance string, e.g. "avg of 3: 138/88, 134/84, 132/82". */
  breakdown?: string | null;
  /** Compact individual readings list for sub-line display, e.g. "138/88 · 134/84 · 132/82". */
  readingsCompact?: string | null;
  icon: ReactNode;
}

function compactReadingsOnly(breakdown: string | null): string | null {
  if (!breakdown) return null;
  const idx = breakdown.indexOf(":");
  const tail = idx >= 0 ? breakdown.slice(idx + 1).trim() : breakdown;
  if (!tail) return null;
  return tail.replace(/,\s*/g, " · ");
}

function isCriticalVital(key: string, v: Vitals | null | undefined, hr: number | null): boolean {
  if (!v && hr === null) return false;
  switch (key) {
    case "bp":
      return Boolean(
        (typeof v?.bpSystolic === "number" && (v.bpSystolic >= 180 || v.bpSystolic <= 90)) ||
          (typeof v?.bpDiastolic === "number" && v.bpDiastolic >= 120),
      );
    case "hr":
      return typeof hr === "number" && (hr > 130 || hr < 45);
    case "spo2":
      return typeof v?.spo2 === "number" && v.spo2 < 92;
    case "sugar":
      return typeof v?.sugar === "number" && (v.sugar < 60 || v.sugar > 350);
    case "temp":
      return typeof v?.temperatureF === "number" && (v.temperatureF >= 102.4 || v.temperatureF <= 95);
    case "rr":
      return typeof v?.respiratoryRate === "number" && (v.respiratoryRate <= 8 || v.respiratoryRate >= 25);
    default:
      return false;
  }
}

/** Normalised rows for every vital, recorded or not, including multi-reading average provenance. */
export function vitalRows(v: Vitals | null | undefined, liveHeartRate?: number | null): VitalRow[] {
  const bp =
    v?.bpSystolic && v?.bpDiastolic
      ? vitalAssessment("bp", { systolic: v.bpSystolic, diastolic: v.bpDiastolic })
      : null;
  const hr = v?.heartRate ?? liveHeartRate ?? null;

  const bpCount = getActiveReadingCount(v, "bp");
  const bpBreakdown = formatBpReadingsBreakdown(v);
  const hrCount = getActiveReadingCount(v, "heartRate");
  const hrBreakdown = formatScalarReadingsBreakdown(v?.readings?.heartRate);
  const spo2Count = getActiveReadingCount(v, "spo2");
  const spo2Breakdown = formatScalarReadingsBreakdown(v?.readings?.spo2);
  const sugarCount = getActiveReadingCount(v, "sugar");
  const sugarBreakdown = formatScalarReadingsBreakdown(v?.readings?.sugar);
  const tempCount = getActiveReadingCount(v, "temperatureF");
  const tempBreakdown = formatScalarReadingsBreakdown(v?.readings?.temperatureF, { decimals: 1 });
  const rrCount = getActiveReadingCount(v, "respiratoryRate");
  const rrBreakdown = formatScalarReadingsBreakdown(v?.readings?.respiratoryRate);

  const rows: VitalRow[] = [
    {
      key: "bp",
      label: "Blood pressure",
      shortLabel: "BP",
      value: v?.bpSystolic && v?.bpDiastolic ? `${v.bpSystolic}/${v.bpDiastolic}` : null,
      unit: VITAL_INFO.bp.unit,
      range: "< 120/80",
      assessment: bp,
      critical: isCriticalVital("bp", v, hr),
      readingCount: bpCount,
      breakdown: bpBreakdown,
      readingsCompact: compactReadingsOnly(bpBreakdown),
      icon: <Gauge />,
    },
    {
      key: "hr",
      label: "Heart rate",
      shortLabel: "HR",
      value: hr ? String(Math.round(hr)) : null,
      unit: VITAL_INFO.heartRate.unit,
      range: VITAL_INFO.heartRate.normalRange,
      assessment: hr ? vitalAssessment("heartRate", hr) : null,
      critical: isCriticalVital("hr", v, hr),
      readingCount: v?.heartRate != null ? hrCount : undefined,
      breakdown: hrBreakdown,
      readingsCompact: compactReadingsOnly(hrBreakdown),
      icon: <HeartPulse />,
    },
    {
      key: "spo2",
      label: "SpO2",
      shortLabel: "SpO2",
      value: v?.spo2 ? String(v.spo2) : null,
      unit: VITAL_INFO.spo2.unit,
      range: VITAL_INFO.spo2.normalRange,
      assessment: v?.spo2 ? vitalAssessment("spo2", v.spo2) : null,
      critical: isCriticalVital("spo2", v, hr),
      readingCount: spo2Count,
      breakdown: spo2Breakdown,
      readingsCompact: compactReadingsOnly(spo2Breakdown),
      icon: <Activity />,
    },
    {
      key: "sugar",
      label: "Blood sugar",
      shortLabel: "Sugar",
      qualifier: v?.sugarType ? SUGAR_TYPE_LABEL[v.sugarType] : undefined,
      value: typeof v?.sugar === "number" ? String(v.sugar) : null,
      unit: VITAL_INFO.sugar.unit,
      range: sugarNormalRange(v?.sugarType),
      assessment: typeof v?.sugar === "number" ? vitalAssessment("sugar", v.sugar, { sugarType: v.sugarType }) : null,
      critical: isCriticalVital("sugar", v, hr),
      readingCount: sugarCount,
      breakdown: sugarBreakdown,
      readingsCompact: compactReadingsOnly(sugarBreakdown),
      icon: <Droplet />,
    },
    {
      key: "temp",
      label: "Temperature",
      shortLabel: "Temp",
      value: v?.temperatureF ? v.temperatureF.toFixed(1) : null,
      unit: VITAL_INFO.temperature.unit,
      range: VITAL_INFO.temperature.normalRange,
      assessment: v?.temperatureF ? vitalAssessment("temperature", v.temperatureF) : null,
      critical: isCriticalVital("temp", v, hr),
      readingCount: tempCount,
      breakdown: tempBreakdown,
      readingsCompact: compactReadingsOnly(tempBreakdown),
      icon: <Thermometer />,
    },
  ];

  if (typeof v?.respiratoryRate === "number") {
    const rr = v.respiratoryRate;
    const rrAssessment: VitalAssessment =
      rr <= 11 ? { level: "low", label: "Low" } : rr >= 21 ? { level: "high", label: "High" } : { level: "normal", label: "Normal" };
    rows.push({
      key: "rr",
      label: "Resp. rate",
      shortLabel: "RR",
      value: String(rr),
      unit: "/min",
      range: "12-20",
      assessment: rrAssessment,
      critical: isCriticalVital("rr", v, hr),
      readingCount: rrCount,
      breakdown: rrBreakdown,
      readingsCompact: compactReadingsOnly(rrBreakdown),
      icon: <Wind />,
    });
  }

  rows.push({
    key: "weight",
    label: "Weight",
    shortLabel: "Wt",
    value: v?.weightKg ? String(v.weightKg) : null,
    unit: "kg",
    range: "",
    assessment: null,
    icon: <Weight />,
  });

  return rows;
}

export function FlagPill({
  assessment,
  critical = false,
  className,
}: {
  assessment: VitalAssessment;
  critical?: boolean;
  className?: string;
}) {
  if (critical) {
    return (
      <span
        className={cn(
          "inline-flex h-[18px] shrink-0 items-center gap-0.5 rounded-full border border-[#DC2626] bg-[#FDE8E8] px-1.5 text-[10px] font-bold tracking-wide text-[#9B1C1C] uppercase whitespace-nowrap",
          className,
        )}
      >
        <AlertTriangle className="size-2.5" aria-hidden />
        CRITICAL
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-[10px] font-medium whitespace-nowrap ring-1 ring-inset",
        vitalToneClass(assessment),
        className,
      )}
    >
      {assessment.label}
    </span>
  );
}

/** Briefly tints its parent whenever `value` changes after mount. */
function ChangeFlash({ value }: { value: string | null }) {
  const [seen, setSeen] = useState(value);
  const [flashes, setFlashes] = useState(0);
  if (value !== seen) {
    setSeen(value);
    if (value !== null) setFlashes((n) => n + 1);
  }
  if (flashes === 0) return null;
  return (
    <span
      key={flashes}
      aria-hidden
      className="pointer-events-none absolute inset-0 animate-out rounded-[inherit] bg-foreground/8 ring-2 ring-foreground/30 duration-[2200ms] fade-out fill-mode-forwards ring-inset"
    />
  );
}

/**
 * A reading's own colour, matching the pill beside it: crimson for Critical, amber for Elevated and Low,
 * red for High and Fever, so the same value never reads ambiguously.
 */
export function vitalTextClass(a: VitalAssessment | null | undefined, critical = false): string {
  if (critical) return "text-[#9B1C1C]";
  if (!a || a.level === "normal") return "text-foreground";
  return a.label === "Elevated" || a.level === "low" ? "text-saffron" : "text-danger";
}

/** Compact clinical list of vitals: label and normal range left, value and flag right. */
export function VitalsList({ rows }: { rows: VitalRow[] }) {
  return (
    <dl className="-mx-1 flex flex-col">
      {rows.map((row) => {
        const recorded = row.value !== null;
        const abnormal = row.critical || (row.assessment && row.assessment.level !== "normal");
        const isAveraged = (row.readingCount ?? 0) > 1;
        return (
          <div
            key={row.key}
            title={row.breakdown ?? undefined}
            className={cn(
              "relative flex items-center gap-3 rounded-lg px-2 py-2",
              row.critical ? "bg-[#FDE8E8]/80 ring-1 ring-[#DC2626]/40" : abnormal && "bg-muted/60",
            )}
          >
            <ChangeFlash value={row.value} />
            <span
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
                row.critical
                  ? "border border-[#DC2626] bg-white text-[#9B1C1C]"
                  : abnormal
                    ? cn("border border-current/30 bg-card", vitalTextClass(row.assessment))
                    : "border border-border bg-card text-foreground",
              )}
            >
              {row.icon}
            </span>
            <dt className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[13px] font-medium">
                <span className="truncate">{row.label}</span>
                {isAveraged && (
                  <span
                    className="inline-flex shrink-0 items-center rounded-full border border-[#147A74]/30 bg-[#E6F4F3] px-1.5 py-px text-[10px] font-semibold text-[#0F5C58]"
                    title={row.breakdown ?? undefined}
                  >
                    Avg of {row.readingCount}
                  </span>
                )}
              </span>
              <span className="block truncate text-[11px] text-muted-foreground tabular-nums">
                {row.readingsCompact
                  ? row.readingsCompact
                  : row.range
                    ? `${row.qualifier ? `${row.qualifier}, n` : "N"}ormal ${row.range}`
                    : "Recorded at home"}
              </span>
            </dt>
            <dd className="flex shrink-0 flex-col items-end gap-0.5">
              {recorded ? (
                <span className="flex items-baseline gap-1">
                  <span
                    className={cn(
                      "text-[17px] leading-none font-semibold tracking-tight tabular-nums",
                      vitalTextClass(row.assessment, row.critical),
                    )}
                  >
                    {row.value}
                  </span>
                  <span className="text-[11px] text-muted-foreground">{row.unit}</span>
                </span>
              ) : (
                <span className="text-[17px] leading-none font-medium text-muted-foreground/50">--</span>
              )}
              {row.assessment ? (
                <FlagPill assessment={row.assessment} critical={row.critical} />
              ) : (
                <span className="h-[18px] text-[10.5px] leading-[18px] text-muted-foreground">
                  {recorded ? "" : "Pending"}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * High-density horizontal vitals strip for the Center Column of the Consult Cockpit.
 * Uses CSS container queries (`@container/vitals`) + `overflow-hidden` + `flex-wrap` so
 * wide readings like `116/78 mmHg` never overflow card borders at any viewport width (#16 Bug B).
 */
export function VitalsStrip({
  vitals,
  liveHeartRate,
  className,
}: {
  vitals: Vitals | null | undefined;
  liveHeartRate?: number | null;
  className?: string;
}) {
  const rows = vitalRows(vitals, liveHeartRate).filter((r) => r.key !== "weight");
  const evalResult = evaluateClinicalAlerts(vitals, liveHeartRate ? { heartRate: liveHeartRate, rhythm: null } : null);

  return (
    <section
      aria-label="Live vitals summary"
      className={cn("@container/vitals rounded-2xl border bg-card p-3 shadow-soft", className)}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted-foreground">Bedside Vitals Deck</span>
        <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
          NEWS2 Score:{" "}
          <strong
            className={
              evalResult.news2Score >= 7
                ? "text-[#9B1C1C]"
                : evalResult.news2Score >= 5
                  ? "text-[#92400E]"
                  : "text-foreground"
            }
          >
            {evalResult.news2Score}
          </strong>
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-2 @[20rem]/vitals:grid-cols-3 @[38rem]/vitals:grid-cols-5">
        {rows.map((r) => {
          const abnormal = r.critical || (r.assessment && r.assessment.level !== "normal");
          const isAveraged = (r.readingCount ?? 0) > 1;
          return (
            <div
              key={r.key}
              title={r.breakdown ?? undefined}
              className={cn(
                "relative flex min-w-0 flex-col justify-between overflow-hidden rounded-xl border px-2.5 py-2",
                r.critical
                  ? "border-2 border-[#DC2626] bg-[#FDE8E8]"
                  : abnormal
                    ? "border-[#D97706]/50 bg-[#FEF3C7]/45"
                    : "border-border bg-background/50",
              )}
            >
              <ChangeFlash value={r.value} />
              <dt className="flex min-w-0 items-center justify-between gap-1 text-[11px] font-medium text-muted-foreground">
                <span className="truncate">{r.shortLabel}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {isAveraged && (
                    <span
                      className="rounded-full bg-[#E6F4F3] px-1.5 py-px text-[9px] font-bold tracking-tight text-[#0F5C58] ring-1 ring-[#147A74]/25"
                      title={r.breakdown ?? undefined}
                    >
                      Avg of {r.readingCount}
                    </span>
                  )}
                  {r.critical ? (
                    <AlertTriangle className="size-3 shrink-0 text-[#9B1C1C]" aria-label="Critical" />
                  ) : abnormal ? (
                    <span className={cn("shrink-0 text-[10px] font-semibold", vitalTextClass(r.assessment))}>
                      {r.assessment?.label}
                    </span>
                  ) : null}
                </span>
              </dt>
              <dd className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-1 gap-y-0.5">
                <span
                  className={cn(
                    "text-[15px] leading-tight font-bold tabular-nums",
                    r.value === null ? "text-muted-foreground/50" : vitalTextClass(r.assessment, r.critical),
                  )}
                >
                  {r.value ?? "--"}
                </span>
                {r.value !== null && <span className="text-[10px] leading-tight text-muted-foreground">{r.unit}</span>}
              </dd>
              {isAveraged && r.readingsCompact && (
                <p
                  className="mt-1 truncate text-[10px] leading-tight text-muted-foreground tabular-nums"
                  title={r.breakdown ?? undefined}
                >
                  {r.readingsCompact}
                </p>
              )}
            </div>
          );
        })}
      </dl>
    </section>
  );
}
