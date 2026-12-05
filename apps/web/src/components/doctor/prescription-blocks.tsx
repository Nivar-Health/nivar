"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  CloudSun,
  Copy,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { SUGAR_TYPE_LABEL, VITAL_INFO, sugarNormalRange, vitalAssessment } from "@/lib/format";
import { formatSealId } from "@/lib/pdf-report";
import { DOSE_SLOTS, doseScheduleText, dosePattern, parseDoseSlots, patientRouteText } from "@/lib/rx-dosing";
import type { PrescriptionItem, Vitals } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  formatBpReadingsBreakdown,
  formatScalarReadingsBreakdown,
  getActiveReadingCount,
} from "@/lib/vitals-avg";

// ---------------------------------------------------------------------------
// Calm Green Verified Record Pill (replaces noisy top SHA-256 hex banner #5/#6)
// ---------------------------------------------------------------------------

export function VerifiedRecordPill({
  version,
  doctorName,
  className,
}: {
  version?: number;
  doctorName?: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-[#16A34A]/35 bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-semibold text-[#166534]",
        className,
      )}
    >
      <ShieldCheck className="size-3.5 shrink-0 text-[#16A34A]" aria-hidden />
      <span>
        Digitally Signed{doctorName ? ` by ${doctorName}` : ""} · Verified Clinical Record
        {version && version > 1 ? ` (v${version})` : ""}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Morning · Afternoon · Evening · Night (1-0-0-1) dose chips, from rx-dosing
// ---------------------------------------------------------------------------

export function DosageScheduleChips({
  frequency,
  compact = false,
}: {
  frequency?: string | null;
  compact?: boolean;
}) {
  const slots = parseDoseSlots(frequency);
  const pattern = dosePattern(frequency);
  const words = doseScheduleText(frequency);

  if (!slots) {
    return (
      <div className="flex flex-col gap-0.5">
        <span className="inline-flex w-fit items-center rounded-md border border-[#147A74]/35 bg-[#E6F4F3] px-2 py-0.5 font-mono text-[11px] font-bold text-[#014C5E]">
          {pattern}
        </span>
        {!compact && words !== pattern && <span className="text-[11px] text-muted-foreground">{words}</span>}
      </div>
    );
  }

  const meta = [
    { key: "M", icon: Sun, activeCls: "border-[#D97706]/40 bg-[#FEF3C7] text-[#92400E]" },
    { key: "A", icon: CloudSun, activeCls: "border-[#147A74]/40 bg-[#E6F4F3] text-[#014C5E]" },
    { key: "E", icon: CloudSun, activeCls: "border-[#7C3AED]/30 bg-[#F3EEFF] text-[#5B21B6]" },
    { key: "N", icon: Moon, activeCls: "border-[#3B82F6]/35 bg-[#EFF6FF] text-[#1E40AF]" },
  ] as const;

  return (
    <div className="flex flex-col gap-1">
      <div className="inline-flex flex-wrap items-center gap-1" aria-label={`${pattern}: ${words}`}>
        {meta.map((m, i) => {
          const Icon = m.icon;
          const val = slots[i];
          const active = val !== "0" && val !== "";
          return (
            <span
              key={m.key}
              title={`${DOSE_SLOTS[i]}: ${val}`}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums",
                active ? m.activeCls : "border-border/70 bg-muted/40 text-muted-foreground/65",
              )}
            >
              <Icon className="size-3 shrink-0" aria-hidden />
              <span>{val}</span>
            </span>
          );
        })}
      </div>
      {!compact && <span className="text-[11px] text-muted-foreground">{words}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rx table: plain medicine names + M-A-E-N dose chips (no route codes)
// ---------------------------------------------------------------------------

export function PrescriptionTimetable({
  items,
  compact = false,
}: {
  items: PrescriptionItem[];
  compact?: boolean;
}) {
  if (!items.length) {
    return <p className="text-xs text-muted-foreground">No medicines prescribed.</p>;
  }

  if (compact) {
    return (
      <ol className="flex flex-col gap-2">
        {items.map((rx, idx) => (
          <li
            key={`${rx.medicine}-${idx}`}
            className="rounded-xl border border-border bg-white px-3 py-2.5 text-xs shadow-2xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-bold tracking-[0.01em] text-ink">
                  <span className="mr-1 font-mono text-muted-foreground">{idx + 1}.</span>
                  {rx.medicine}
                </p>
                {rx.genericName && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{rx.genericName}</p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                {rx.dosage && (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 font-medium text-foreground">
                    {rx.dosage}
                  </span>
                )}
                {patientRouteText(rx.route) && (
                  <span className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                    {patientRouteText(rx.route)}
                  </span>
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
              <DosageScheduleChips frequency={rx.frequency} compact />
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {rx.timing && (
                  <span className="rounded-full bg-[#F6FAFB] px-2 py-0.5 font-medium text-[#014C5E] ring-1 ring-[#147A74]/20">
                    {rx.timing}
                  </span>
                )}
                {rx.duration && (
                  <span className="font-semibold text-foreground">{rx.duration}</span>
                )}
              </div>
            </div>
            {rx.notes && (
              <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">Note: {rx.notes}</p>
            )}
          </li>
        ))}
      </ol>
    );
  }

  return (
    <>
      {/* Desktop & Print Clinic Prescription Table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-[#F6FAFB] text-xs font-semibold text-[#014C5E] uppercase">
              <th className="w-9 py-2.5 pl-3.5">#</th>
              <th className="px-2.5 py-2.5">Medicine &amp; Composition</th>
              <th className="px-2.5 py-2.5">Dose</th>
              <th className="px-2.5 py-2.5">When (M · A · E · N)</th>
              <th className="px-2.5 py-2.5">Food</th>
              <th className="py-2.5 pr-3.5 pl-2.5 text-right">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {items.map((rx, idx) => (
              <tr key={`${rx.medicine}-${idx}`} className="report-avoid align-top">
                <td className="py-3 pl-3.5 font-mono text-xs font-semibold text-muted-foreground tabular-nums">
                  {idx + 1}
                </td>
                <td className="px-2.5 py-3">
                  <p className="font-bold tracking-[0.015em] text-ink">{rx.medicine}</p>
                  {rx.genericName && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{rx.genericName}</p>
                  )}
                  {rx.notes && (
                    <p className="mt-1 text-xs leading-snug text-foreground-2">Instructions: {rx.notes}</p>
                  )}
                </td>
                <td className="px-2.5 py-3 whitespace-nowrap">
                  <span className="font-medium text-foreground">{rx.dosage || "—"}</span>
                  {patientRouteText(rx.route) && (
                    <span className="ml-1.5 inline-flex rounded border border-border bg-muted/60 px-1.5 py-px font-mono text-[10px] font-semibold text-muted-foreground">
                      {patientRouteText(rx.route)}
                    </span>
                  )}
                </td>
                <td className="px-2.5 py-3">
                  <DosageScheduleChips frequency={rx.frequency} />
                </td>
                <td className="px-2.5 py-3">
                  {rx.timing ? (
                    <span className="inline-flex rounded-full bg-[#E6F4F3]/75 px-2.5 py-0.5 text-xs font-medium text-[#014C5E]">
                      {rx.timing}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="py-3 pr-3.5 pl-2.5 text-right font-semibold whitespace-nowrap text-foreground">
                  {rx.duration || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Scannable Medicine Cards */}
      <ol className="space-y-2.5 sm:hidden">
        {items.map((rx, idx) => (
          <li key={`${rx.medicine}-${idx}`} className="report-avoid rounded-xl border border-border bg-[#F6FAFB]/50 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold tracking-[0.01em] text-ink">
                  <span className="mr-1.5 font-mono text-muted-foreground">{idx + 1}.</span>
                  {rx.medicine}
                </p>
                {rx.genericName && <p className="mt-0.5 text-xs text-muted-foreground">{rx.genericName}</p>}
              </div>
              {patientRouteText(rx.route) && (
                <span className="shrink-0 rounded border border-border bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                  {patientRouteText(rx.route)}
                </span>
              )}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
              <DosageScheduleChips frequency={rx.frequency} />
              <div className="flex flex-col items-end gap-1 text-xs">
                {rx.dosage && <span className="font-semibold text-foreground">{rx.dosage}</span>}
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {rx.timing && (
                    <span className="rounded-full bg-[#E6F4F3] px-2 py-0.5 text-[11px] font-medium text-[#014C5E]">
                      {rx.timing}
                    </span>
                  )}
                  {rx.duration && <span className="font-semibold text-foreground">{rx.duration}</span>}
                </div>
              </div>
            </div>
            {rx.notes && <p className="mt-2 text-xs leading-relaxed text-foreground-2">{rx.notes}</p>}
          </li>
        ))}
      </ol>
    </>
  );
}

// ---------------------------------------------------------------------------
// Averaged Vitals Summary Strip (with multi-reading provenance)
// ---------------------------------------------------------------------------

export interface ReportVitalDisplay {
  key: string;
  label: string;
  value: string;
  unit: string;
  range: string;
  status: string;
  abnormal: boolean;
  elevatedOnly?: boolean;
  readingCount: number;
  breakdown: string | null;
  sub?: string;
}

export function buildAveragedVitalRows(vitals: Vitals | null | undefined): ReportVitalDisplay[] {
  if (!vitals) return [];
  const out: ReportVitalDisplay[] = [];

  if (vitals.bpSystolic != null && vitals.bpDiastolic != null) {
    const a = vitalAssessment("bp", { systolic: vitals.bpSystolic, diastolic: vitals.bpDiastolic });
    out.push({
      key: "bp",
      label: VITAL_INFO.bp.label,
      value: `${vitals.bpSystolic}/${vitals.bpDiastolic}`,
      unit: VITAL_INFO.bp.unit,
      range: VITAL_INFO.bp.normalRange,
      status: a.label,
      abnormal: a.level !== "normal",
      elevatedOnly: a.label === "Elevated",
      readingCount: getActiveReadingCount(vitals, "bp"),
      breakdown: formatBpReadingsBreakdown(vitals),
    });
  }

  if (vitals.heartRate != null) {
    const a = vitalAssessment("heartRate", vitals.heartRate);
    out.push({
      key: "hr",
      label: VITAL_INFO.heartRate.label,
      value: String(Math.round(vitals.heartRate)),
      unit: VITAL_INFO.heartRate.unit,
      range: VITAL_INFO.heartRate.normalRange,
      status: a.label,
      abnormal: a.level !== "normal",
      readingCount: getActiveReadingCount(vitals, "heartRate"),
      breakdown: formatScalarReadingsBreakdown(vitals.readings?.heartRate),
    });
  }

  if (vitals.spo2 != null) {
    const a = vitalAssessment("spo2", vitals.spo2);
    out.push({
      key: "spo2",
      label: VITAL_INFO.spo2.label,
      value: String(vitals.spo2),
      unit: VITAL_INFO.spo2.unit,
      range: VITAL_INFO.spo2.normalRange,
      status: a.label,
      abnormal: a.level !== "normal",
      readingCount: getActiveReadingCount(vitals, "spo2"),
      breakdown: formatScalarReadingsBreakdown(vitals.readings?.spo2),
    });
  }

  if (vitals.sugar != null) {
    const a = vitalAssessment("sugar", vitals.sugar, { sugarType: vitals.sugarType });
    out.push({
      key: "sugar",
      label: VITAL_INFO.sugar.label,
      value: String(vitals.sugar),
      unit: VITAL_INFO.sugar.unit,
      range: sugarNormalRange(vitals.sugarType),
      sub: vitals.sugarType ? SUGAR_TYPE_LABEL[vitals.sugarType] : undefined,
      status: a.label,
      abnormal: a.level !== "normal",
      readingCount: getActiveReadingCount(vitals, "sugar"),
      breakdown: formatScalarReadingsBreakdown(vitals.readings?.sugar),
    });
  }

  if (vitals.temperatureF != null) {
    const a = vitalAssessment("temperature", vitals.temperatureF);
    out.push({
      key: "temp",
      label: VITAL_INFO.temperature.label,
      value: vitals.temperatureF.toFixed(1),
      unit: VITAL_INFO.temperature.unit,
      range: VITAL_INFO.temperature.normalRange,
      status: a.label,
      abnormal: a.level !== "normal",
      readingCount: getActiveReadingCount(vitals, "temperatureF"),
      breakdown: formatScalarReadingsBreakdown(vitals.readings?.temperatureF, { decimals: 1 }),
    });
  }

  if (vitals.respiratoryRate != null) {
    const rr = vitals.respiratoryRate;
    const status = rr <= 11 ? "Low" : rr >= 21 ? "High" : "Normal";
    out.push({
      key: "rr",
      label: "Respiratory rate",
      value: String(rr),
      unit: "/min",
      range: "12–20 /min",
      status,
      abnormal: status !== "Normal",
      readingCount: getActiveReadingCount(vitals, "respiratoryRate"),
      breakdown: formatScalarReadingsBreakdown(vitals.readings?.respiratoryRate),
    });
  }

  return out;
}

export function AveragedVitalsStrip({
  vitals,
  compact = false,
  className,
}: {
  vitals: Vitals | null | undefined;
  compact?: boolean;
  className?: string;
}) {
  const rows = buildAveragedVitalRows(vitals);
  if (rows.length === 0) return null;

  return (
    <dl
      className={cn(
        "grid gap-2",
        compact ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5",
        className,
      )}
    >
      {rows.map((v) => (
        <div
          key={v.key}
          title={v.breakdown ?? undefined}
          className={cn(
            "min-w-0 overflow-hidden rounded-xl border px-3 py-2",
            v.abnormal
              ? v.elevatedOnly
                ? "border-[#D97706]/40 bg-[#FEF3C7]/40"
                : "border-[#DC2626]/35 bg-[#FDE8E8]/50"
              : "border-border bg-[#F6FAFB]/80",
          )}
        >
          <dt className="flex items-center justify-between gap-1 text-[11px] font-medium text-muted-foreground">
            <span className="truncate">{v.label}</span>
            {v.readingCount > 1 && (
              <span className="shrink-0 rounded-full bg-[#E6F4F3] px-1.5 py-px text-[9.5px] font-bold text-[#014C5E]">
                Avg of {v.readingCount}
              </span>
            )}
          </dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-1">
            <span
              className={cn(
                "text-base leading-tight font-bold tabular-nums",
                !v.abnormal ? "text-ink" : v.elevatedOnly ? "text-[#92400E]" : "text-[#9B1C1C]",
              )}
            >
              {v.value}
            </span>
            <span className="text-[11px] text-muted-foreground">{v.unit}</span>
          </dd>
          <div className="mt-0.5 flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
            <span
              className={cn(
                "font-semibold",
                !v.abnormal ? "text-[#166534]" : v.elevatedOnly ? "text-[#92400E]" : "text-[#9B1C1C]",
              )}
            >
              {v.status}
            </span>
            {v.sub && <span className="text-muted-foreground">{v.sub}</span>}
          </div>
          {v.breakdown && (
            <p className="mt-1 truncate text-[10px] text-muted-foreground tabular-nums" title={v.breakdown}>
              ({v.breakdown})
            </p>
          )}
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------
// Red-Flag Return Precautions Box (always clear & readable on prescriptions)
// ---------------------------------------------------------------------------

export function ReturnPrecautionsBox({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "report-avoid flex items-start gap-2.5 rounded-xl border border-[#D97706]/35 bg-[#FFFBEB] px-3.5 py-3 text-xs leading-relaxed text-[#78350F]",
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#D97706]" aria-hidden />
      <p>
        <strong className="font-semibold text-[#78350F]">When to seek urgent medical care:</strong> Call{" "}
        <strong className="font-bold">108 / 112</strong> or visit the nearest Emergency Room immediately if you
        experience chest pain, severe breathlessness, fainting, sudden weakness or slurred speech, persistent high
        fever, or rapidly worsening symptoms.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quiet SHA-256 Seal Footer with Expandable Authenticity Disclosure (#5/#6)
// ---------------------------------------------------------------------------

export function QuietSealFooter({
  sha256,
  version = 1,
  legalNote,
  className,
}: {
  sha256?: string | null;
  version?: number;
  legalNote?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const sealId = formatSealId(sha256);

  const handleCopy = async () => {
    if (!sha256) return;
    try {
      await navigator.clipboard.writeText(sha256);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard failures on restricted contexts
    }
  };

  return (
    <footer
      className={cn(
        "mt-6 border-t border-dashed border-border pt-3.5 text-xs leading-relaxed text-muted-foreground",
        className,
      )}
    >
      {legalNote && <p>{legalNote}</p>}

      {sha256 && (
        <details className="group mt-2.5 rounded-xl border border-border/80 bg-[#F6FAFB]/80 px-3 py-2 text-[11px]">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 select-none [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <ShieldCheck className="size-3.5 shrink-0 text-[#16A34A]" aria-hidden />
              <span>
                Seal ID: <strong className="font-mono font-bold text-[#014C5E]">{sealId}</strong>
              </span>
              {version > 1 && <span className="text-muted-foreground">· v{version}</span>}
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-primary">
              Authenticity details
              <ChevronDown
                className="size-3.5 transition-transform group-open:rotate-180"
                aria-hidden
              />
            </span>
          </summary>
          <div className="mt-2 space-y-2 border-t border-border/70 pt-2 text-[11px] text-foreground-2">
            <p>
              This prescription was cryptographically sealed at signing under India&apos;s Telemedicine Practice
              Guidelines (2020) so pharmacies, hospitals, and patients can verify no dosage or clinical detail was
              altered after the doctor signed it.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-white px-2.5 py-1.5">
              <span className="min-w-0 flex-1 font-mono text-[10.5px] break-all text-muted-foreground">
                SHA-256: {sha256}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-1 text-[10.5px] font-semibold text-foreground hover:bg-muted print:hidden"
              >
                {copied ? <Check className="size-3 text-[#16A34A]" /> : <Copy className="size-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        </details>
      )}

      <p className="mt-2 text-[11px] text-muted-foreground">
        Electronically authenticated under India&apos;s Telemedicine Practice Guidelines (2020) — no physical signature
        required. Consult your doctor before altering any prescribed medication.
      </p>
    </footer>
  );
}
