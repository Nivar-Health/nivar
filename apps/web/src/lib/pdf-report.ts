// Zero-dependency PDF 1.4 generator for the doctor-signed prescription (camp & home-visit).
// A calm, one-page-when-possible A4 layout that a patient, pharmacist and nurse can read at a glance:
// letterhead with the doctor's credentials, a patient strip, compact vitals, complaints & diagnosis,
// the medicine table in the plain dosing language of `rx-dosing`, tests / advice / follow-up, a
// signature block and a single muted footer line carrying the Seal ID. Helvetica only, no images.
import { CAMP_PRESCRIPTION_STAGE_LABELS } from "@/lib/camp-types";
import { dosePattern, doseScheduleText, foodTimingText, parseDoseSlots, patientRouteText } from "@/lib/rx-dosing";
import type { DiagnosticOrder, PrescriptionItem, RnOrder, SoapNotes, Vitals } from "@/lib/types";
import { formatBpReadingsBreakdown } from "@/lib/vitals-avg";

/**
 * Everything a caller may pass. Some fields are accepted for compatibility and audit but are not
 * printed, to keep the prescription uncluttered: doctor.councilName (printed only when specific),
 * doctor.hprId, patient.relation / phone / abhaNumber, visit.slot / addressSummary / telemedConsentAt,
 * ecg.capturedAt and stethoscope.heartRate. The full contentSha256 goes into the PDF metadata.
 */
export interface PdfReportInput {
  reportCode: string;
  version: number;
  isAddendum?: boolean;
  addendumReason?: string | null;
  signedAt: string;
  contentSha256: string;
  doctor: {
    name: string;
    qualifications: string;
    registrationNo: string;
    councilName: string;
    specialization?: string | null;
    hprId?: string | null;
  };
  nurse?: {
    name: string;
    qualifications?: string | null;
  } | null;
  patient: {
    name: string;
    age: number;
    gender: string;
    relation?: string;
    phone?: string | null;
    abhaNumber?: string | null;
  };
  visit: {
    scheduledDate: string;
    slot: string;
    addressSummary: string;
    telemedConsentAt?: string | null;
  };
  vitals?: Vitals | null;
  ecg?: {
    heartRate?: number;
    rhythm?: string | null;
    interpretation?: string | null;
    capturedAt?: string | null;
  } | null;
  stethoscope?: {
    heartRate?: number;
    findings?: string | null;
    doctorInterpretation?: string | null;
  } | null;
  soap?: SoapNotes | null;
  diagnosis: string;
  icd10Codes?: string[];
  summary: string;
  prescription: PrescriptionItem[];
  diagnosticOrders?: DiagnosticOrder[];
  rnOrders?: RnOrder[];
  advice: string[];
  followUp?: string | null;
  emergencyReferral?: boolean;
}

export interface DosageSchedule {
  /** Compact M-A-N pattern, e.g. "1 - 0 - 1" or "SOS". */
  pattern: string;
  morning: string;
  afternoon: string;
  night: string;
  /** Human-readable plain English description for patients & senior caregivers. */
  label: string;
}

/**
 * Maps medical frequency abbreviations / prose (OD, BD, TDS, HS, QID, SOS, STAT, 1-0-1, etc.)
 * into India's universally understood Morning — Afternoon — Night dosage timetable.
 * Kept for the on-screen prescription blocks; the PDF itself uses the four-slot `rx-dosing` helpers.
 */
export function formatDosageSchedule(frequency: string | null | undefined): DosageSchedule {
  const raw = (frequency ?? "").trim();
  const upper = raw.toUpperCase();

  // Direct numeric pattern like "1-0-1", "1 - 1 - 1", "0-0-1", "1/2-0-1/2"
  const numericMatch = raw.match(/^(\d+(?:\.\d+|\/\d+)?)\s*[-–—]\s*(\d+(?:\.\d+|\/\d+)?)\s*[-–—]\s*(\d+(?:\.\d+|\/\d+)?)$/);
  if (numericMatch) {
    const [, m, a, n] = numericMatch;
    return {
      pattern: `${m} - ${a} - ${n}`,
      morning: m,
      afternoon: a,
      night: n,
      label: "Morning - Afternoon - Night",
    };
  }

  if (/\b(SOS|AS NEEDED|PRN|WHEN NEEDED)\b/.test(upper)) {
    return { pattern: "SOS", morning: "-", afternoon: "-", night: "-", label: "As needed" };
  }
  if (/\b(STAT|SINGLE DOSE|NOW)\b/.test(upper)) {
    return { pattern: "STAT", morning: "1", afternoon: "-", night: "-", label: "Single dose now" };
  }
  if (/\b(WEEKLY|ONCE A WEEK|ONCE WEEKLY)\b/.test(upper)) {
    return { pattern: "1 / wk", morning: "-", afternoon: "-", night: "-", label: "Once weekly" };
  }
  if (/\b(HS|BEDTIME|AT NIGHT|NIGHT ONLY|NIGHT)\b/.test(upper) && !/\b(MORNING|BD|TWICE|TDS)\b/.test(upper)) {
    return { pattern: "0 - 0 - 1", morning: "0", afternoon: "0", night: "1", label: "At bedtime" };
  }
  if (/\b(QID|FOUR TIMES|4 TIMES)\b/.test(upper)) {
    return { pattern: "1 - 1 - 1 - 1", morning: "1", afternoon: "1", night: "1", label: "Four times daily" };
  }
  if (/\b(TDS|TID|THRICE|THREE TIMES|3 TIMES)\b/.test(upper)) {
    return { pattern: "1 - 1 - 1", morning: "1", afternoon: "1", night: "1", label: "Morning, Afternoon & Night" };
  }
  if (/\b(BD|BID|TWICE|2 TIMES)\b/.test(upper)) {
    return { pattern: "1 - 0 - 1", morning: "1", afternoon: "0", night: "1", label: "Morning & Night" };
  }
  if (/\b(OD|ONCE DAILY|ONCE A DAY|1 TIME|MORNING)\b/.test(upper)) {
    return { pattern: "1 - 0 - 0", morning: "1", afternoon: "0", night: "0", label: "Once daily (Morning)" };
  }

  return {
    pattern: raw || "-",
    morning: "-",
    afternoon: "-",
    night: "-",
    label: raw || "As directed",
  };
}

/**
 * Formats a calm, pharmacist-friendly Seal ID from a full 64-char SHA-256 hex digest,
 * e.g. "NV-9F4C-2E3D" (first 4 + last 4 uppercase hex characters).
 */
export function formatSealId(sha256: string | null | undefined): string {
  const hex = (sha256 ?? "").replace(/[^a-fA-F0-9]/g, "").toUpperCase();
  if (hex.length < 8) return "NV-SEALED";
  return `NV-${hex.slice(0, 4)}-${hex.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Page geometry, palette & type scale
// ---------------------------------------------------------------------------

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 48;
const RIGHT_X = PAGE_W - MARGIN_X;
const CONTENT_W = RIGHT_X - MARGIN_X; // 499 pt
const TOP_Y = 790;
const BOTTOM_Y = 64;
const FOOTER_Y = 32;

/** Labelled rows ("Diagnosis", "Advice", ...) put the label in a left gutter and the text beside it. */
const GUTTER_W = 96;
const VALUE_X = MARGIN_X + GUTTER_W;
const VALUE_W = RIGHT_X - VALUE_X;

const SIZE = { brand: 17, body: 9.5, small: 8 } as const;
const LINE = { body: 13.5, small: 10.5 } as const;
const ROW_GAP = 9;

const COLOR = {
  teal: "0.004 0.298 0.369", // #014C5E (brand)
  ink: "0.110 0.137 0.153", // #1C2327
  muted: "0.369 0.420 0.447", // #5E6B72
  faint: "0.545 0.584 0.604", // #8B959A
  rule: "0.855 0.882 0.894", // #DAE1E4
  red: "0.706 0.137 0.094", // #B42318
  redTint: "0.996 0.945 0.941", // #FEF1F0
} as const;

type FontKey = "F1" | "F2"; // Helvetica, Helvetica-Bold

// ---------------------------------------------------------------------------
// Text encoding & metrics (standard Helvetica, WinAnsiEncoding)
// ---------------------------------------------------------------------------

// Advance widths (1/1000 em) for character codes 32..126.
// prettier-ignore
const HELVETICA_W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584,
];
// prettier-ignore
const HELVETICA_BOLD_W = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975,
  722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  333, 278, 333, 584, 556, 333,
  556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
  389, 280, 389, 584,
];
/** Widths for the WinAnsi codes above 126 that this document uses; others fall back to 556. */
const HIGH_W: Record<number, number> = {
  0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000,
  0xa0: 278, 0xb0: 400, 0xb7: 278, 0xbc: 834, 0xbd: 834, 0xbe: 834, 0xd7: 584,
};
/** Unicode characters outside Latin-1 that WinAnsiEncoding still carries. */
const WINANSI_EXTRA: Record<string, number> = {
  "€": 0x80, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "™": 0x99,
};

/**
 * Encodes text as WinAnsi characters (one char = one byte), so "½", "·", "•", "°", "–" and accented
 * Latin names print correctly. Idempotent: already-encoded text passes through unchanged.
 */
function toWinAnsi(input: string | null | undefined): string {
  let out = "";
  for (const ch of String(input ?? "").replace(/₹/g, "Rs. ")) {
    const c = ch.codePointAt(0) ?? 32;
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0x80 && c <= 0xff)) out += ch;
    else if (WINANSI_EXTRA[ch] !== undefined) out += String.fromCharCode(WINANSI_EXTRA[ch]);
    else if (c < 0x20 || /\s/.test(ch)) out += " ";
    else if (c === 0x2212 || c === 0x2010 || c === 0x2011) out += "-";
    else if (c > 0xffff) continue; // emoji & other astral symbols
    else {
      // Letters with marks outside Latin-1 (e.g. "a" with a macron) keep their base letter;
      // other scripts collapse to a single "?" so a missing glyph is visible but quiet.
      const base = Array.from(ch.normalize("NFKD"))
        .filter((m) => m.charCodeAt(0) < 0x300 || m.charCodeAt(0) > 0x36f)
        .join("");
      if (/^[\x20-\x7e]+$/.test(base)) out += base;
      else if (!out.endsWith("?")) out += "?";
    }
  }
  return out;
}

function clean(input: string | null | undefined): string {
  return toWinAnsi(input).replace(/\s+/g, " ").trim();
}

function textWidth(text: string, font: FontKey, size: number, tracking = 0): number {
  const table = font === "F2" ? HELVETICA_BOLD_W : HELVETICA_W;
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    units += c >= 32 && c <= 126 ? table[c - 32] : (HIGH_W[c] ?? 556);
  }
  return (units * size) / 1000 + tracking * text.length;
}

/** Escapes PDF literal-string delimiters on already-encoded text. */
function pdfString(encoded: string): string {
  return encoded.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** Word-wraps text to a measured width; words longer than a line are split. */
function wrapText(text: string, width: number, font: FontKey, size: number): string[] {
  const words = clean(text).split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (let word of words) {
    while (textWidth(word, font, size) > width && word.length > 1) {
      if (cur) {
        lines.push(cur);
        cur = "";
      }
      let cut = word.length - 1;
      while (cut > 1 && textWidth(word.slice(0, cut), font, size) > width) cut--;
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    const candidate = cur ? `${cur} ${word}` : word;
    if (!cur || textWidth(candidate, font, size) <= width) {
      cur = candidate;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------
// Small formatting helpers
// ---------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-06" (or an ISO timestamp, read in IST) -> "6 Dec 2026"; anything else as written. */
function formatDate(value: string): string {
  const raw = (value ?? "").trim();
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const month = MONTHS[Number(ymd[2]) - 1];
    return month ? `${Number(ymd[3])} ${month} ${ymd[1]}` : raw;
  }
  const d = new Date(raw);
  if (!raw || Number.isNaN(d.getTime())) return raw;
  const ist = new Date(d.getTime() + 330 * 60_000);
  return `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}`;
}

/** ISO timestamp -> "6 Dec 2026, 10:42 AM IST". */
function formatIstDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const ist = new Date(d.getTime() + 330 * 60_000);
  const h24 = ist.getUTCHours();
  const h12 = h24 % 12 || 12;
  const mm = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}, ${h12}:${mm} ${h24 >= 12 ? "PM" : "AM"} IST`;
}

/** PDF date string for the document metadata, e.g. "D:20261206051200Z". */
function pdfDate(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `D:${d.toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`;
}

function formatGender(gender: string): string {
  const g = (gender ?? "").trim().toLowerCase();
  if (g === "m" || g === "male") return "Male";
  if (g === "f" || g === "female") return "Female";
  if (!g) return "";
  return g.charAt(0).toUpperCase() + g.slice(1);
}

function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return norm(a) !== "" && norm(a) === norm(b);
}

const STAGE_LABELS = Object.values(CAMP_PRESCRIPTION_STAGE_LABELS);

/** Camp Rx stage labels ("Post-Test Review Rx") read as a stage, not as an amendment reason. */
function campStage(reason: string | null | undefined): string | null {
  const r = (reason ?? "").trim();
  if (!r || !STAGE_LABELS.includes(r)) return null;
  return r.replace(/\s+Rx$/, "");
}

/** The generated camp placeholder ("Initial Consultation Rx issued during <camp>.") is not a note. */
function isPlaceholderSummary(summary: string): boolean {
  return STAGE_LABELS.some((label) => summary.startsWith(`${label} issued during `));
}

function vitalsItems(v: Vitals): Array<[label: string, value: string]> {
  const items: Array<[string, string]> = [];
  if (v.bpSystolic || v.bpDiastolic) {
    const avg = formatBpReadingsBreakdown(v)?.match(/^avg of (\d+)/);
    items.push(["BP", `${v.bpSystolic ?? "-"}/${v.bpDiastolic ?? "-"} mmHg${avg ? ` (avg of ${avg[1]})` : ""}`]);
  }
  if (v.heartRate) items.push(["Pulse", `${Math.round(v.heartRate)} /min`]);
  if (v.spo2) items.push(["SpO2", `${v.spo2}%`]);
  if (v.sugar) {
    const kind = v.sugarType === "pp" ? "after meal" : v.sugarType;
    items.push([kind ? `Sugar (${kind})` : "Sugar", `${v.sugar} mg/dL`]);
  }
  if (v.temperatureF) items.push(["Temp", `${v.temperatureF.toFixed(1)} °F`]);
  if (v.respiratoryRate) items.push(["Resp. rate", `${v.respiratoryRate} /min`]);
  if (v.weightKg) items.push(["Weight", `${v.weightKg} kg`]);
  return items;
}

// ---------------------------------------------------------------------------
// Page builder
// ---------------------------------------------------------------------------

interface TextOpts {
  font?: FontKey;
  size?: number;
  color?: string;
  tracking?: number;
}

interface Run {
  text: string;
  font?: FontKey;
  color?: string;
}

class PdfDocBuilder {
  pages: string[][] = [[]];
  y = TOP_Y;
  private readonly continuationTitle: string;

  constructor(continuationTitle: string) {
    this.continuationTitle = continuationTitle;
  }

  private stream(): string[] {
    return this.pages[this.pages.length - 1];
  }

  /** Continuation pages carry a one-line running head instead of the letterhead. */
  newPage(): void {
    this.pages.push([]);
    this.text(MARGIN_X, PAGE_H - 44, "Nivar Health", { font: "F2", size: SIZE.small, color: COLOR.teal });
    this.textRight(RIGHT_X, PAGE_H - 44, this.continuationTitle, { size: SIZE.small, color: COLOR.muted });
    this.line(MARGIN_X, PAGE_H - 52, RIGHT_X, PAGE_H - 52, COLOR.rule, 0.6);
    this.y = PAGE_H - 74;
  }

  /** Starts a new page when `needed` points do not fit above the bottom margin. */
  ensure(needed: number): boolean {
    if (this.y - needed < BOTTOM_Y) {
      this.newPage();
      return true;
    }
    return false;
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: string): void {
    this.stream().push(`q ${rgb} rg ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f Q`);
  }

  line(x1: number, y1: number, x2: number, y2: number, rgb: string, lineWidth = 0.6): void {
    this.stream().push(
      `q ${lineWidth.toFixed(2)} w ${rgb} RG ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S Q`,
    );
  }

  /** Draws one line of text at a baseline; returns its width. */
  text(x: number, y: number, content: string, opts: TextOpts = {}): number {
    const font = opts.font ?? "F1";
    const size = opts.size ?? SIZE.body;
    const tracking = opts.tracking ?? 0;
    const encoded = clean(content);
    if (!encoded) return 0;
    const tc = tracking ? ` ${tracking.toFixed(2)} Tc` : "";
    this.stream().push(
      `q ${opts.color ?? COLOR.ink} rg BT /${font} ${size} Tf${tc} ${x.toFixed(1)} ${y.toFixed(1)} Td (${pdfString(encoded)}) Tj ET Q`,
    );
    return textWidth(encoded, font, size, tracking);
  }

  /** Like `text`, but keeps leading/trailing spaces so inline runs line up exactly. */
  private rawText(x: number, y: number, content: string, font: FontKey, size: number, color: string): number {
    const encoded = toWinAnsi(content);
    this.stream().push(`q ${color} rg BT /${font} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${pdfString(encoded)}) Tj ET Q`);
    return textWidth(encoded, font, size);
  }

  textRight(xRight: number, y: number, content: string, opts: TextOpts = {}): void {
    const w = textWidth(clean(content), opts.font ?? "F1", opts.size ?? SIZE.body, opts.tracking ?? 0);
    this.text(xRight - w, y, content, opts);
  }

  textCenter(y: number, content: string, opts: TextOpts = {}): void {
    const w = textWidth(clean(content), opts.font ?? "F1", opts.size ?? SIZE.body, opts.tracking ?? 0);
    this.text((PAGE_W - w) / 2, y, content, opts);
  }

  /** Wrapped paragraph at the current baseline, breaking pages between lines. */
  paragraph(x: number, width: number, content: string, opts: TextOpts & { lineHeight?: number } = {}): void {
    const size = opts.size ?? SIZE.body;
    const lineHeight = opts.lineHeight ?? (size <= SIZE.small ? LINE.small : LINE.body);
    for (const ln of wrapText(content, width, opts.font ?? "F1", size)) {
      this.ensure(lineHeight);
      this.text(x, this.y, ln, opts);
      this.y -= lineHeight;
    }
  }

  /**
   * Lays out short items ("BP 120/80", "HbA1c") on as few lines as possible, separated by a muted
   * middle dot; an item wraps on its own only when it is longer than a whole line.
   */
  flowItems(x: number, width: number, items: Run[][]): void {
    const size = SIZE.body;
    const sep = "  ·  ";
    const sepW = textWidth(toWinAnsi(sep), "F1", size);
    const runWidth = (runs: Run[]) => runs.reduce((w, r) => w + textWidth(clean(r.text), r.font ?? "F1", size), 0);
    let cx = x;
    let lineHasContent = false;
    const newLine = () => {
      this.y -= LINE.body;
      this.ensure(LINE.body);
      cx = x;
      lineHasContent = false;
    };
    this.ensure(LINE.body);
    for (const item of items) {
      const w = runWidth(item);
      if (w > width) {
        if (lineHasContent) newLine();
        const plain = item.map((r) => r.text).join("");
        const lines = wrapText(plain, width, item[0]?.font ?? "F1", size);
        lines.forEach((ln, i) => {
          if (i > 0) newLine();
          cx += this.text(cx, this.y, ln, { font: item[0]?.font, color: item[0]?.color });
        });
        lineHasContent = true;
        continue;
      }
      if (lineHasContent && cx + sepW + w > x + width) newLine();
      if (lineHasContent) cx += this.rawText(cx, this.y, sep, "F1", size, COLOR.faint);
      for (const r of item) cx += this.rawText(cx, this.y, r.text, r.font ?? "F1", size, r.color ?? COLOR.ink);
      lineHasContent = true;
    }
    this.y -= LINE.body;
  }

  /** A gutter-labelled row: small teal label on the left, content drawn by `body` beside it. */
  labelledRow(label: string, minHeight: number, body: () => void): void {
    this.ensure(Math.max(minHeight, LINE.body));
    this.text(MARGIN_X, this.y, label, { font: "F2", size: SIZE.small, color: COLOR.teal });
    body();
    this.y -= ROW_GAP;
  }
}

// ---------------------------------------------------------------------------
// Medicine table
// ---------------------------------------------------------------------------

const RX_COLS = [
  { key: "no", title: "#", w: 18 },
  { key: "medicine", title: "Medicine", w: 181 },
  { key: "dose", title: "Dose", w: 66 },
  { key: "when", title: "When", w: 92 },
  { key: "food", title: "Food", w: 76 },
  { key: "duration", title: "Duration", w: 66 },
] as const;
type RxColKey = (typeof RX_COLS)[number]["key"];

const RX_X = (() => {
  const xs = {} as Record<RxColKey, number>;
  let x = MARGIN_X;
  for (const c of RX_COLS) {
    xs[c.key] = x;
    x += c.w;
  }
  return xs;
})();
const RX_W = Object.fromEntries(RX_COLS.map((c) => [c.key, c.w - 8])) as Record<RxColKey, number>;

interface RxCell {
  lines: Array<{ text: string; font: FontKey; size: number; color: string; tracking?: number }>;
}

function cellHeight(cell: RxCell): number {
  return cell.lines.reduce((h, l, i) => h + (i === 0 ? 0 : l.size <= SIZE.small ? LINE.small : LINE.body - 1.5), 0);
}

function rxCells(rx: PrescriptionItem, index: number): Record<RxColKey, RxCell> {
  const wrapped = (text: string, key: RxColKey, font: FontKey, size: number, color: string, tracking?: number) =>
    wrapText(text, RX_W[key], font, size).map((t) => ({ text: t, font, size, color, tracking }));

  const medicine = clean(rx.medicine) || "-";
  const generic = clean(rx.genericName);
  const sub = [
    generic && !medicine.toLowerCase().includes(generic.toLowerCase()) ? generic : "",
    patientRouteText(rx.route),
    clean(rx.notes),
  ]
    .filter(Boolean)
    .join(" · ");

  const pattern = dosePattern(rx.frequency);
  const words = doseScheduleText(rx.frequency);
  const food = foodTimingText(rx.timing);

  return {
    no: { lines: [{ text: `${index + 1}`, font: "F1", size: SIZE.body, color: COLOR.muted }] },
    medicine: {
      lines: [
        ...wrapped(medicine, "medicine", "F2", SIZE.body, COLOR.ink),
        ...(sub ? wrapped(sub, "medicine", "F1", SIZE.small, COLOR.muted) : []),
      ],
    },
    dose: { lines: wrapped(clean(rx.dosage) || "-", "dose", "F1", SIZE.body, rx.dosage?.trim() ? COLOR.ink : COLOR.faint) },
    when: {
      lines: [
        // Short codes ("1-0-0-1", "SOS") stand out in bold; legacy free text stays regular.
        ...(pattern.length <= 12
          ? wrapped(pattern, "when", "F2", SIZE.body, COLOR.ink, pattern.length <= 9 ? 0.4 : 0)
          : wrapped(pattern, "when", "F1", SIZE.body, COLOR.ink)),
        ...(words && !sameText(words, pattern) ? wrapped(words, "when", "F1", SIZE.small, COLOR.muted) : []),
      ],
    },
    food: { lines: wrapped(food || "-", "food", "F1", SIZE.body, food ? COLOR.ink : COLOR.faint) },
    duration: {
      lines: wrapped(clean(rx.duration) || "-", "duration", "F1", SIZE.body, rx.duration?.trim() ? COLOR.ink : COLOR.faint),
    },
  };
}

function drawRxHeader(doc: PdfDocBuilder): void {
  for (const c of RX_COLS) {
    doc.text(RX_X[c.key], doc.y, c.title, { font: "F2", size: SIZE.small, color: COLOR.teal });
  }
  doc.line(MARGIN_X, doc.y - 6, RIGHT_X, doc.y - 6, COLOR.teal, 0.7);
  doc.y -= 6;
}

function drawRxTable(doc: PdfDocBuilder, items: PrescriptionItem[]): void {
  const PAD_TOP = 14; // rule -> first baseline
  const PAD_BOTTOM = 8; // last baseline -> rule
  const HEADER_H = 6;

  const rows = items.map((rx, i) => {
    const cells = rxCells(rx, i);
    const contentH = Math.max(...RX_COLS.map((c) => cellHeight(cells[c.key])));
    return { cells, h: PAD_TOP + contentH + PAD_BOTTOM };
  });

  doc.ensure(HEADER_H + LINE.body + (rows[0]?.h ?? 0));
  drawRxHeader(doc);

  for (const row of rows) {
    if (doc.ensure(row.h)) drawRxHeader(doc);
    const top = doc.y;
    for (const c of RX_COLS) {
      let y = top - PAD_TOP;
      row.cells[c.key].lines.forEach((l, i) => {
        if (i > 0) y -= l.size <= SIZE.small ? LINE.small : LINE.body - 1.5;
        doc.text(RX_X[c.key], y, l.text, { font: l.font, size: l.size, color: l.color, tracking: l.tracking });
      });
    }
    doc.y = top - row.h;
    doc.line(MARGIN_X, doc.y, RIGHT_X, doc.y, COLOR.rule, 0.5);
  }

  if (items.some((rx) => parseDoseSlots(rx.frequency))) {
    doc.y -= 13;
    doc.ensure(LINE.small);
    doc.text(MARGIN_X, doc.y, "1-0-0-1 = Morning · Afternoon · Evening · Night", { size: SIZE.small, color: COLOR.faint });
    doc.y -= LINE.small;
  } else {
    doc.y -= 10;
  }
}

// ---------------------------------------------------------------------------
// Prescription document
// ---------------------------------------------------------------------------

/**
 * Generates the doctor-signed prescription as a valid PDF 1.4 Buffer (A4, Helvetica, no images).
 * Sections without content are left out entirely; the medicine table repeats its header across pages.
 */
export function generateClinicalReportPdf(input: PdfReportInput): Buffer {
  const sealId = formatSealId(input.contentSha256);
  const reportCode = clean(input.reportCode);
  const patientName = clean(input.patient.name) || "Patient";
  const doc = new PdfDocBuilder(`${patientName} · ${reportCode} · continued`);
  const soap = input.soap ?? {};

  // -------------------------------------------------------------------------
  // Letterhead: wordmark left, doctor credentials right, one thin rule.
  // -------------------------------------------------------------------------
  doc.text(MARGIN_X, TOP_Y - 4, "Nivar Health", { font: "F2", size: SIZE.brand, color: COLOR.teal });
  doc.text(MARGIN_X, TOP_Y - 19, "nivarhealth.com", { size: SIZE.small, color: COLOR.muted });

  const doctorName = clean(input.doctor.name);
  const qualLine = [clean(input.doctor.qualifications), clean(input.doctor.specialization)]
    .filter(Boolean)
    .filter((part, i, all) => i === 0 || !all[0].toLowerCase().includes(part.toLowerCase()))
    .join(" · ");
  const council = clean(input.doctor.councilName);
  const regLine = [
    input.doctor.registrationNo?.trim() ? `Reg. No. ${clean(input.doctor.registrationNo)}` : "",
    council && !/^state medical council$/i.test(council) ? council : "",
  ]
    .filter(Boolean)
    .join(" · ");

  let hy = TOP_Y - 2;
  doc.textRight(RIGHT_X, hy, doctorName, { font: "F2", size: SIZE.body + 1, color: COLOR.ink });
  for (const ln of [qualLine, regLine].flatMap((t) => (t ? wrapText(t, 300, "F1", SIZE.small) : []))) {
    hy -= 12;
    doc.textRight(RIGHT_X, hy, ln, { size: SIZE.small, color: COLOR.muted });
  }
  const ruleY = Math.min(TOP_Y - 32, hy - 10);
  doc.line(MARGIN_X, ruleY, RIGHT_X, ruleY, COLOR.teal, 0.8);

  // -------------------------------------------------------------------------
  // Patient strip: label above value, four columns, no box.
  // -------------------------------------------------------------------------
  const stage = campStage(input.addendumReason);
  const isAmendment = Boolean(input.isAddendum) && !stage;
  const codeSub = stage
    ? stage
    : isAmendment
      ? `Revised · v${input.version}`
      : "";

  const strip: Array<{ label: string; value: string; w: number; bold?: boolean; sub?: string }> = [
    { label: "Patient", value: patientName, w: 196, bold: true },
    {
      label: "Age / Sex",
      value: [Number.isFinite(input.patient.age) ? `${input.patient.age} yrs` : "", formatGender(input.patient.gender)]
        .filter(Boolean)
        .join(" / "),
      w: 100,
    },
    { label: "Date", value: formatDate(input.visit.scheduledDate), w: 92 },
    { label: "Rx no.", value: reportCode, w: CONTENT_W - 196 - 100 - 92, sub: codeSub },
  ];

  const labelY = ruleY - 20;
  const valueY = labelY - 13;
  let stripBottom = valueY;
  let sx = MARGIN_X;
  for (const col of strip) {
    doc.text(sx, labelY, col.label, { size: SIZE.small, color: COLOR.muted });
    const lines = wrapText(col.value || "-", col.w - 10, col.bold ? "F2" : "F1", SIZE.body).slice(0, 2);
    let vy = valueY;
    lines.forEach((ln, i) => {
      if (i > 0) vy -= LINE.body - 1;
      doc.text(sx, vy, ln, { font: col.bold ? "F2" : "F1", size: SIZE.body, color: COLOR.ink });
    });
    if (col.sub) {
      vy -= LINE.small;
      doc.text(sx, vy, col.sub, { size: SIZE.small, color: COLOR.muted });
    }
    stripBottom = Math.min(stripBottom, vy);
    sx += col.w;
  }
  doc.y = stripBottom - 14;
  doc.line(MARGIN_X, doc.y + 2, RIGHT_X, doc.y + 2, COLOR.rule, 0.5);
  doc.y -= 18;

  if (isAmendment && input.addendumReason?.trim()) {
    doc.paragraph(MARGIN_X, CONTENT_W, `Reason for revision: ${input.addendumReason}`, {
      size: SIZE.small,
      color: COLOR.muted,
    });
    doc.y -= 12;
  }

  // -------------------------------------------------------------------------
  // Emergency referral: the only warning on the page.
  // -------------------------------------------------------------------------
  if (input.emergencyReferral) {
    const h = 24;
    doc.ensure(h + 8);
    const bottom = doc.y - h + 15;
    doc.fillRect(MARGIN_X, bottom, CONTENT_W, h, COLOR.redTint);
    doc.fillRect(MARGIN_X, bottom, 2.5, h, COLOR.red);
    doc.text(MARGIN_X + 12, bottom + 8.5, "Urgent: go to the nearest hospital emergency now. Call 108 or 112.", {
      font: "F2",
      size: SIZE.body,
      color: COLOR.red,
    });
    doc.y = bottom - 22;
  }

  // -------------------------------------------------------------------------
  // Clinical notes: vitals, ECG / stethoscope, complaints, diagnosis.
  // -------------------------------------------------------------------------
  const vItems = input.vitals ? vitalsItems(input.vitals) : [];
  if (vItems.length) {
    doc.labelledRow("Vitals", LINE.body, () =>
      doc.flowItems(
        VALUE_X,
        VALUE_W,
        vItems.map(([label, value]) => [
          { text: `${label} `, color: COLOR.muted },
          { text: value, color: COLOR.ink },
        ]),
      ),
    );
  }

  if (input.ecg) {
    const hr = input.ecg.heartRate ? `HR ${Math.round(input.ecg.heartRate)} /min` : "";
    const ecgText = [clean(input.ecg.rhythm), hr, clean(input.ecg.interpretation)].filter(Boolean).join(" · ");
    if (ecgText) doc.labelledRow("ECG", LINE.body, () => doc.paragraph(VALUE_X, VALUE_W, ecgText));
  }
  if (input.stethoscope) {
    const steth = clean(input.stethoscope.doctorInterpretation) || clean(input.stethoscope.findings);
    if (steth) doc.labelledRow("Stethoscope", LINE.body, () => doc.paragraph(VALUE_X, VALUE_W, steth));
  }

  const notesRow = (label: string, value: string | null | undefined, opts: TextOpts = {}) => {
    const text = clean(value);
    if (!text) return;
    doc.labelledRow(label, LINE.body * Math.min(2, wrapText(text, VALUE_W, opts.font ?? "F1", SIZE.body).length), () =>
      doc.paragraph(VALUE_X, VALUE_W, text, opts),
    );
  };

  notesRow("Chief complaints", soap.chiefComplaint);
  notesRow("History", soap.hpi);
  notesRow("Findings", soap.examFindings);

  const diagnosis = clean(input.diagnosis);
  if (diagnosis) {
    const icd = (input.icd10Codes ?? []).map((c) => clean(c)).filter(Boolean);
    const lines = wrapText(diagnosis, VALUE_W, "F2", SIZE.body);
    doc.labelledRow("Diagnosis", LINE.body * Math.min(2, lines.length), () => {
      lines.forEach((ln, i) => {
        if (i > 0) doc.ensure(LINE.body);
        const w = doc.text(VALUE_X, doc.y, ln, { font: "F2" });
        if (i === lines.length - 1 && icd.length) {
          const icdText = `ICD-10 ${icd.join(", ")}`;
          const icdW = textWidth(icdText, "F1", SIZE.small);
          if (w + 12 + icdW <= VALUE_W) {
            doc.text(VALUE_X + w + 12, doc.y, icdText, { size: SIZE.small, color: COLOR.faint });
          } else {
            doc.y -= LINE.small + 2;
            doc.text(VALUE_X, doc.y, icdText, { size: SIZE.small, color: COLOR.faint });
          }
        }
        doc.y -= LINE.body;
      });
    });
  }
  if (!sameText(soap.assessment, input.diagnosis)) notesRow("Assessment", soap.assessment);

  // -------------------------------------------------------------------------
  // Medicines
  // -------------------------------------------------------------------------
  const meds = input.prescription.filter((rx) => clean(rx.medicine));
  doc.y -= 6;
  if (meds.length) {
    doc.ensure(60);
    doc.text(MARGIN_X, doc.y, "Rx", { font: "F2", size: SIZE.brand - 3, color: COLOR.teal });
    doc.y -= 20;
    drawRxTable(doc, meds);
    doc.y -= 10;
  } else {
    notesRow("Medicines", "No medicines prescribed.", { color: COLOR.muted });
    doc.y -= 2;
  }

  // -------------------------------------------------------------------------
  // Tests, nursing orders, advice, notes, follow-up: each only when present.
  // -------------------------------------------------------------------------
  const tests = (input.diagnosticOrders ?? []).filter((o) => clean(o.test));
  if (tests.length) {
    doc.labelledRow("Tests advised", LINE.body, () =>
      doc.flowItems(
        VALUE_X,
        VALUE_W,
        tests.map((o) => {
          const note = clean(o.notes);
          const runs: Run[] = [{ text: clean(o.test), font: o.priority === "urgent" ? "F2" : "F1" }];
          if (o.priority === "urgent") runs.push({ text: " (urgent)", font: "F2" });
          if (note) runs.push({ text: ` - ${note}`, color: COLOR.muted });
          return runs;
        }),
      ),
    );
  }

  const rnOrders = (input.rnOrders ?? []).filter((o) => clean(o.instruction));
  if (rnOrders.length) {
    doc.labelledRow("Nursing orders", LINE.body * Math.min(2, rnOrders.length), () => {
      rnOrders.forEach((o, i) => {
        const instruction = clean(o.instruction);
        const dose = clean(o.dose);
        const rawRoute = (o.route ?? "").trim();
        const routeInText = rawRoute && new RegExp(`\\b${rawRoute.replace(/[^a-z0-9]/gi, "")}\\b`, "i").test(instruction);
        const route = routeInText ? "" : patientRouteText(o.route);
        const parts = [
          instruction,
          dose && !instruction.toLowerCase().includes(dose.toLowerCase()) ? dose : "",
          route,
          o.postDoseObsMin ? `observe ${o.postDoseObsMin} min after the dose` : "",
        ].filter(Boolean);
        const lines = wrapText(parts.join(" · "), VALUE_W - 14, "F1", SIZE.body);
        lines.forEach((ln, li) => {
          doc.ensure(LINE.body);
          if (li === 0) doc.text(VALUE_X, doc.y, `${i + 1}.`, { color: COLOR.muted });
          doc.text(VALUE_X + 14, doc.y, ln);
          doc.y -= LINE.body;
        });
      });
    });
  }

  const advice = input.advice.map((a) => clean(a)).filter(Boolean);
  if (advice.length) {
    doc.labelledRow("Advice", LINE.body * Math.min(2, advice.length), () => {
      for (const a of advice) {
        wrapText(a, VALUE_W - 12, "F1", SIZE.body).forEach((ln, li) => {
          doc.ensure(LINE.body);
          if (li === 0) doc.text(VALUE_X + 1, doc.y, "•", { color: COLOR.teal });
          doc.text(VALUE_X + 12, doc.y, ln);
          doc.y -= LINE.body;
        });
      }
    });
  }

  const summary = clean(input.summary);
  if (summary && !isPlaceholderSummary(summary) && !sameText(summary, input.diagnosis)) notesRow("Notes", summary);
  if (!sameText(soap.plan, input.summary) && !sameText(soap.plan, input.diagnosis)) notesRow("Plan", soap.plan);

  notesRow("Follow-up", input.followUp, { font: "F2" });

  // -------------------------------------------------------------------------
  // Signature block, bottom-right of the last page (nurse credit bottom-left).
  // -------------------------------------------------------------------------
  {
    const small = (text: string, color: string = COLOR.muted) => ({ text, opts: { size: SIZE.small, color } as TextOpts });
    const sigLines: Array<{ text: string; opts: TextOpts }> = [
      { text: doctorName, opts: { font: "F2", size: SIZE.body, color: COLOR.ink } },
      ...wrapText(clean(input.doctor.qualifications), 300, "F1", SIZE.small).map((ln) => small(ln)),
      ...(input.doctor.registrationNo?.trim()
        ? [small(`Reg. No. ${clean(input.doctor.registrationNo)}`)]
        : []),
      small(`Digitally signed · ${formatIstDateTime(input.signedAt)}`, COLOR.teal),
    ];
    const blockH = 14 + LINE.body + (sigLines.length - 1) * LINE.small;
    doc.y -= 8;
    doc.ensure(blockH + 6);
    // Sit on the bottom margin of the page rather than floating mid-page.
    const ruleTop = BOTTOM_Y + blockH;
    const sigW = Math.max(170, ...sigLines.map((l) => textWidth(clean(l.text), l.opts.font ?? "F1", l.opts.size ?? SIZE.body)));
    doc.line(RIGHT_X - sigW, ruleTop, RIGHT_X, ruleTop, COLOR.rule, 0.6);
    let sy = ruleTop - 14;
    let lastBaseline = sy;
    sigLines.forEach((l, i) => {
      if (i === 1) sy -= LINE.body - LINE.small;
      doc.textRight(RIGHT_X, sy, l.text, l.opts);
      lastBaseline = sy;
      sy -= LINE.small;
    });

    const nurse = input.nurse?.name?.trim()
      ? `Home visit nurse: ${clean(input.nurse.name)}${input.nurse.qualifications ? ` (${clean(input.nurse.qualifications)})` : ""}`
      : "";
    if (nurse) doc.text(MARGIN_X, lastBaseline, nurse, { size: SIZE.small, color: COLOR.muted });
    doc.y = BOTTOM_Y;
  }

  // -------------------------------------------------------------------------
  // Build valid PDF 1.4 object table & xref (WinAnsi text, so bytes are latin1)
  // -------------------------------------------------------------------------
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  const pageIds: number[] = [];
  const pagesPlaceholderId = addObj("");

  doc.pages.forEach((cmds, pageIndex) => {
    const footer = toWinAnsi(`Nivar Health  ·  Seal ${sealId}  ·  Page ${pageIndex + 1} of ${doc.pages.length}`);
    const fx = (PAGE_W - textWidth(footer, "F1", 7.5)) / 2;
    cmds.push(`q ${COLOR.faint} rg BT /F1 7.5 Tf ${fx.toFixed(1)} ${FOOTER_Y} Td (${pdfString(footer)}) Tj ET Q`);
    const content = cmds.join("\n");
    const contentId = addObj(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  });

  objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

  // Metadata keeps the full tamper-evidence digest without printing it on the page.
  const created = pdfDate(input.signedAt);
  const infoId = addObj(
    [
      "<<",
      `/Title (${pdfString(toWinAnsi(`Prescription ${reportCode} - ${patientName}`))})`,
      `/Author (${pdfString(doctorName)})`,
      "/Creator (Nivar Health)",
      "/Producer (Nivar Health)",
      `/Subject (${pdfString(toWinAnsi(`Seal ${sealId}`))})`,
      `/Keywords (${pdfString(toWinAnsi(`sha256:${clean(input.contentSha256)}`))})`,
      created ? `/CreationDate (${created})` : "",
      ">>",
    ]
      .filter(Boolean)
      .join(" "),
  );

  const chunks: string[] = ["%PDF-1.4\n"];
  const offsets: number[] = [0];
  let bytePos = Buffer.byteLength(chunks[0], "latin1");

  objects.forEach((body, idx) => {
    offsets.push(bytePos);
    const entry = `${idx + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(entry);
    bytePos += Buffer.byteLength(entry, "latin1");
  });

  const xrefPos = bytePos;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(...xrefLines, trailer);

  return Buffer.from(chunks.join(""), "latin1");
}
