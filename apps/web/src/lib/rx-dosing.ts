/**
 * One plain dosing language for doctor, nurse and patient (camp & home-visit prescriptions).
 *
 * Stored `frequency` is either:
 *  - a four-slot pattern "M-A-E-N" (Morning, Afternoon, Evening, Night), e.g. "1-0-0-1"; or
 *  - "SOS" (only when needed).
 * Older prescriptions may hold a three-slot "1-0-1" (Morning-Afternoon-Night), shorthand such as
 * OD / BD / TDS / QID / HS / STAT, or free text: every reader here still shows those sensibly.
 *
 * `timing` is one of FOOD_TIMINGS (older rows may hold other words, shown as written).
 * `duration` is free text; DURATION_PRESETS are the quick picks.
 * Route codes (PO, IV, ...) are no longer asked for or shown to patients.
 */

export const DOSE_SLOTS = ["Morning", "Afternoon", "Evening", "Night"] as const;
export type DoseSlot = (typeof DOSE_SLOTS)[number];

/** Four counts, one per slot (0 = skip). Halves are kept as written, e.g. "½". */
export type DoseSlots = [string, string, string, string];

export const SOS = "SOS";

/** Quick picks, in the order a doctor reaches for them. Custom patterns are built slot by slot. */
export const FREQUENCY_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "1-0-0-0", label: "Once a day · morning" },
  { value: "0-0-0-1", label: "Once a day · night" },
  { value: "1-0-0-1", label: "Twice a day" },
  { value: "1-1-0-1", label: "3 times a day" },
  { value: "1-1-1-1", label: "4 times a day" },
  { value: SOS, label: "Only when needed (SOS)" },
];

export const FOOD_TIMINGS = ["After food", "With food", "Empty stomach"] as const;
export type FoodTiming = (typeof FOOD_TIMINGS)[number];

export const DURATION_PRESETS = ["3 days", "5 days", "7 days", "10 days", "15 days", "1 month"] as const;

/** The default for a new medicine row: twice a day after food for 5 days. */
export const DEFAULT_DOSING = { frequency: "1-0-0-1", timing: "After food", duration: "5 days" } as const;

const SLOT_VALUE = String.raw`(\d+(?:\.\d+)?|\d+\/\d+|½|¼|¾)`;
const SEP = String.raw`\s*[-–—]\s*`;
const FOUR = new RegExp(`^${SLOT_VALUE}${SEP}${SLOT_VALUE}${SEP}${SLOT_VALUE}${SEP}${SLOT_VALUE}$`);
const THREE = new RegExp(`^${SLOT_VALUE}${SEP}${SLOT_VALUE}${SEP}${SLOT_VALUE}$`);

function normValue(v: string): string {
  if (v === "1/2" || v === "0.5") return "½";
  if (v === "1/4" || v === "0.25") return "¼";
  if (v === "3/4" || v === "0.75") return "¾";
  return v.replace(/^0+(\d)/, "$1");
}

export function isSos(frequency: string | null | undefined): boolean {
  return /\b(SOS|PRN|AS NEEDED|WHEN NEEDED|WHEN REQUIRED)\b/i.test(frequency ?? "");
}

/**
 * The four slots for a stored frequency, or null when it is SOS or not a daily schedule
 * (weekly, STAT, free text). Three-slot "1-0-1" reads as Morning-Afternoon-Night.
 */
export function parseDoseSlots(frequency: string | null | undefined): DoseSlots | null {
  const raw = (frequency ?? "").trim();
  if (!raw || isSos(raw)) return null;

  const four = raw.match(FOUR);
  if (four) return [four[1], four[2], four[3], four[4]].map(normValue) as DoseSlots;
  const three = raw.match(THREE);
  if (three) return [normValue(three[1]), normValue(three[2]), "0", normValue(three[3])];

  const u = raw.toUpperCase();
  if (/\b(STAT|WEEKLY|ONCE A WEEK)\b/.test(u)) return null;
  if (/\b(QID|QDS|FOUR TIMES|4 TIMES)\b/.test(u)) return ["1", "1", "1", "1"];
  if (/\b(TDS|TID|THRICE|THREE TIMES|3 TIMES)\b/.test(u)) return ["1", "1", "0", "1"];
  if (/\b(BD|BID|TWICE|2 TIMES)\b/.test(u)) return ["1", "0", "0", "1"];
  if (/\b(HS|BEDTIME|AT NIGHT)\b/.test(u)) return ["0", "0", "0", "1"];
  if (/\b(OD|QD|ONCE DAILY|ONCE A DAY)\b/.test(u)) return ["1", "0", "0", "0"];
  return null;
}

/** "1-0-0-1" from slots. */
export function slotsToFrequency(slots: DoseSlots): string {
  return slots.map((s) => (s.trim() ? s.trim() : "0")).join("-");
}

const taken = (v: string) => v !== "0" && v !== "";

/** Compact pattern for tables and pills: "1-0-0-1", "SOS", or the stored text. */
export function dosePattern(frequency: string | null | undefined): string {
  if (isSos(frequency)) return SOS;
  const slots = parseDoseSlots(frequency);
  return slots ? slots.join("-") : (frequency ?? "").trim() || "-";
}

/**
 * Plain words a patient or caregiver understands: "Morning and night", "Morning, afternoon and night",
 * "Only when needed", or the stored text for anything else.
 */
export function doseScheduleText(frequency: string | null | undefined): string {
  if (isSos(frequency)) return "Only when needed";
  const slots = parseDoseSlots(frequency);
  if (!slots) {
    const raw = (frequency ?? "").trim();
    if (/^STAT$/i.test(raw)) return "One dose, now";
    if (/\b(WEEKLY|ONCE A WEEK)\b/i.test(raw)) return "Once a week";
    return raw || "As directed";
  }
  // All single doses read as plain slot names; otherwise every slot carries its count ("½ morning, 1 night").
  const allOnes = slots.filter(taken).every((v) => v === "1");
  const parts = slots
    .map((v, i) => (taken(v) ? (allOnes ? DOSE_SLOTS[i].toLowerCase() : `${v} ${DOSE_SLOTS[i].toLowerCase()}`) : null))
    .filter((p): p is string => p !== null);
  if (parts.length === 0) return "As directed";
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How many doses a day (null for SOS / non-daily). */
export function dosesPerDay(frequency: string | null | undefined): number | null {
  const slots = parseDoseSlots(frequency);
  if (!slots) return null;
  return slots.filter(taken).length;
}

/** The food timing as shown to patients; legacy wording passes through, "Any time" is dropped. */
export function foodTimingText(timing: string | null | undefined): string {
  const t = (timing ?? "").trim();
  if (!t || /^any ?time$/i.test(t)) return "";
  return t;
}

/** Strips route shorthand that patients should never have to decode (PO, IV, IM, SC, SL). */
export function patientRouteText(route: string | null | undefined): string {
  const r = (route ?? "").trim();
  if (!r || /^(PO|ORAL|BY MOUTH)$/i.test(r)) return "";
  const map: Record<string, string> = { IV: "Injection (vein)", IM: "Injection (muscle)", SC: "Injection (under skin)", SL: "Under the tongue" };
  return map[r.toUpperCase()] ?? r;
}

/**
 * One readable line for a medicine: "1 tab · Morning and night · After food · 5 days".
 * Empty parts are skipped.
 */
export function medicineInstruction(item: {
  dosage?: string | null;
  frequency?: string | null;
  timing?: string | null;
  duration?: string | null;
  route?: string | null;
}): string {
  return [
    (item.dosage ?? "").trim(),
    patientRouteText(item.route),
    doseScheduleText(item.frequency),
    foodTimingText(item.timing),
    (item.duration ?? "").trim(),
  ]
    .filter(Boolean)
    .join(" · ");
}
