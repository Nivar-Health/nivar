"use client";

import { useId, useState, type ReactNode } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_DOSING,
  DOSE_SLOTS,
  DURATION_PRESETS,
  FOOD_TIMINGS,
  FREQUENCY_PRESETS,
  SOS,
  dosePattern,
  doseScheduleText,
  isSos,
  parseDoseSlots,
  slotsToFrequency,
  type DoseSlots,
} from "@/lib/rx-dosing";
import { cn } from "@/lib/utils";
import { MedicineCombobox } from "./medicine-combobox";
import { medicineSummaryLine } from "./prescribed-medicines";

/** What the medicine row edits. Route is never asked for; a legacy value is kept but not shown as a code. */
export interface MedicineRowFields {
  medicine: string;
  dosage: string;
  frequency: string;
  duration: string;
  timing?: string;
  notes?: string;
  route?: string;
}

/** Defaults for a new row: twice a day after food for 5 days. */
export const NEW_MEDICINE_DOSING = {
  frequency: DEFAULT_DOSING.frequency,
  timing: DEFAULT_DOSING.timing,
  duration: DEFAULT_DOSING.duration,
} as const;

/** True when a daily pattern has no time of day picked ("0-0-0-0"). */
export function hasNoDoseTime(frequency: string | null | undefined): boolean {
  const slots = parseDoseSlots(frequency);
  return Boolean(slots && slots.every((s) => s === "0" || s === ""));
}

// Phones get 44px targets and 16px text (no iOS zoom); desktop keeps the denser sizes.
// On phones the choices sit in an even grid (rounded tiles); from md up they are compact pills.
const chipBase =
  "inline-flex min-h-11 items-center justify-center rounded-xl border px-2.5 py-1 text-center text-sm leading-tight font-medium transition-colors outline-none focus-ring md:min-h-8 md:rounded-full md:px-3 md:py-0 md:text-xs";
const chipRow = "mt-1.5 grid gap-1.5 md:flex md:flex-wrap";
const chipOn = "border-[#014C5E] bg-[#014C5E] text-white";
const chipOff = "border-border bg-white text-foreground hover:border-[#014C5E]/40 hover:bg-[#F6FAFB]";
const fieldLabel = "text-xs font-semibold text-muted-foreground";

/**
 * One prescribed medicine: name (free text with suggestions), dose, when (presets or a custom
 * Morning / Afternoon / Evening / Night pattern), food, days and an optional note. Shared by the
 * camp prescription form and the home-visit report editor.
 */
export function MedicineRowEditor({
  index,
  value,
  onChange,
  onRemove,
  headerExtra,
  children,
  autoFocusName,
  tone = "default",
}: {
  index: number;
  value: MedicineRowFields;
  onChange: (patch: Partial<MedicineRowFields>) => void;
  /** Omit to hide the remove button (e.g. the only row). */
  onRemove?: () => void;
  /** Shown beside the row title, e.g. a TPG schedule badge. */
  headerExtra?: ReactNode;
  /** Extra content under the fields (TPG notes, RN attestation, generic name). */
  children?: ReactNode;
  autoFocusName?: boolean;
  tone?: "default" | "blocked" | "warning";
}) {
  const uid = useId();
  const ids = {
    name: `${uid}-name`,
    dose: `${uid}-dose`,
    when: `${uid}-when`,
    food: `${uid}-food`,
    days: `${uid}-days`,
    notes: `${uid}-notes`,
  };

  const frequency = value.frequency ?? "";
  const pattern = dosePattern(frequency);
  const slots = parseDoseSlots(frequency);
  const sos = isSos(frequency);
  const preset = FREQUENCY_PRESETS.find((p) => p.value === (sos ? SOS : pattern));
  const isCustomPattern = !preset && slots !== null;
  const [customOpen, setCustomOpen] = useState(isCustomPattern);
  const showCustom = customOpen || isCustomPattern;
  const noTime = hasNoDoseTime(frequency);

  const timing = (value.timing ?? "").trim();
  const legacyTiming = timing && !(FOOD_TIMINGS as readonly string[]).includes(timing) ? timing : null;

  const toggleSlot = (i: number) => {
    const base: DoseSlots = slots ?? ["0", "0", "0", "0"];
    const next = [...base] as DoseSlots;
    next[i] = base[i] === "0" || base[i] === "" ? "1" : "0";
    onChange({ frequency: slotsToFrequency(next) });
  };

  const scheduleWords = doseScheduleText(frequency);
  const showPattern = pattern && pattern !== "-" && pattern !== scheduleWords;

  return (
    <div
      className={cn(
        "rounded-xl border bg-white p-3 md:p-3.5",
        tone === "blocked"
          ? "border-2 border-danger bg-danger-bg/40"
          : tone === "warning"
            ? "border-amber-400/70 bg-amber-50/40"
            : "border-border",
      )}
    >
      {/* Title row */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[#013A48] md:text-xs">Medicine {index + 1}</span>
        <div className="flex min-w-0 items-center gap-1.5">
          {headerExtra}
          {onRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-11 text-muted-foreground hover:text-danger md:size-8"
              onClick={onRemove}
              aria-label={`Remove medicine ${index + 1}`}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Name + dose */}
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <div className="min-w-0">
          <label htmlFor={ids.name} className={fieldLabel}>
            Medicine name
          </label>
          <div className="mt-1">
            <MedicineCombobox
              id={ids.name}
              value={value.medicine}
              onChange={(medicine) => onChange({ medicine })}
              placeholder="Type to search or write any name"
              autoFocus={autoFocusName}
            />
          </div>
        </div>
        <div>
          <label htmlFor={ids.dose} className={fieldLabel}>
            Dose
          </label>
          <Input
            id={ids.dose}
            value={value.dosage}
            onChange={(e) => onChange({ dosage: e.target.value })}
            placeholder="Dose"
            className="mt-1 h-11 bg-white md:h-9"
          />
        </div>
      </div>

      {/* When */}
      <div className="mt-3" role="group" aria-labelledby={ids.when}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span id={ids.when} className={fieldLabel}>
            When
          </span>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2" aria-live="polite">
            {showPattern && (
              <span className="font-mono text-lg leading-none font-bold tracking-wider text-[#014C5E] tabular-nums">
                {pattern}
              </span>
            )}
            <span className="text-sm text-foreground md:text-xs">{scheduleWords}</span>
          </span>
        </div>
        <div className={cn(chipRow, "grid-cols-2")}>
          {FREQUENCY_PRESETS.map((p) => {
            const on = !showCustom && preset?.value === p.value;
            return (
              <button
                key={p.value}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setCustomOpen(false);
                  onChange({ frequency: p.value });
                }}
                className={cn(chipBase, on ? chipOn : chipOff)}
              >
                {p.label}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={showCustom}
            onClick={() => {
              setCustomOpen(true);
              if (!slots) onChange({ frequency: slotsToFrequency(["0", "0", "0", "0"]) });
            }}
            className={cn(chipBase, "col-span-2 md:col-auto", showCustom ? chipOn : chipOff)}
          >
            Custom
          </button>
        </div>

        {showCustom && (
          <div className="mt-2 rounded-lg border border-border bg-[#F6FAFB] p-2">
            <p className="mb-1.5 text-xs text-muted-foreground">Tap each time of day this medicine is taken.</p>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {DOSE_SLOTS.map((slot, i) => {
                const v = slots?.[i] ?? "0";
                const on = v !== "0" && v !== "";
                return (
                  <button
                    key={slot}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${slot}: ${on ? v : "0"}`}
                    onClick={() => toggleSlot(i)}
                    className={cn(
                      "flex min-h-12 items-center justify-between gap-2 rounded-lg border px-3 text-sm font-medium transition-colors outline-none focus-ring md:min-h-9 md:text-xs",
                      on ? chipOn : chipOff,
                    )}
                  >
                    <span>{slot}</span>
                    <span className="font-mono text-base font-bold tabular-nums md:text-sm">{on ? v : "0"}</span>
                  </button>
                );
              })}
            </div>
            {noTime && (
              <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-amber-800">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                Pick at least one time of day, or choose &quot;Only when needed (SOS)&quot;.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Food */}
      <div className="mt-3" role="group" aria-labelledby={ids.food}>
        <span id={ids.food} className={fieldLabel}>
          Food <span className="font-normal">(optional)</span>
        </span>
        <div className={cn(chipRow, "grid-cols-3")}>
          {FOOD_TIMINGS.map((t) => {
            const on = timing === t;
            return (
              <button
                key={t}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ timing: on ? "" : t })}
                className={cn(chipBase, on ? chipOn : chipOff)}
              >
                {t}
              </button>
            );
          })}
          {legacyTiming && (
            <button
              type="button"
              aria-pressed
              onClick={() => onChange({ timing: "" })}
              className={cn(chipBase, chipOn)}
              title="Tap to clear"
            >
              {legacyTiming}
            </button>
          )}
        </div>
      </div>

      {/* Days */}
      <div className="mt-3">
        <label htmlFor={ids.days} className={fieldLabel}>
          Days
        </label>
        <div className={cn(chipRow, "grid-cols-3")}>
          {DURATION_PRESETS.map((d) => {
            const on = (value.duration ?? "").trim().toLowerCase() === d.toLowerCase();
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ duration: d })}
                className={cn(chipBase, on ? chipOn : chipOff)}
              >
                {d}
              </button>
            );
          })}
        </div>
        <Input
          id={ids.days}
          value={value.duration}
          onChange={(e) => onChange({ duration: e.target.value })}
          placeholder="Or type your own"
          className="mt-1.5 h-11 bg-white sm:max-w-xs md:h-9"
        />
      </div>

      {/* Notes */}
      <div className="mt-3">
        <label htmlFor={ids.notes} className={fieldLabel}>
          Notes <span className="font-normal">(optional)</span>
        </label>
        <Input
          id={ids.notes}
          value={value.notes ?? ""}
          onChange={(e) => onChange({ notes: e.target.value })}
          placeholder="Notes"
          className="mt-1 h-11 bg-white md:h-9"
        />
      </div>

      {value.medicine.trim() && (
        <p className="mt-3 rounded-lg bg-muted/50 px-3 py-2 text-sm break-words text-foreground md:text-xs">
          {medicineSummaryLine(value)}
        </p>
      )}

      {children}
    </div>
  );
}
