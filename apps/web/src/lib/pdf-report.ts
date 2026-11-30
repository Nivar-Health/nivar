// Pure zero-dependency Hospital-Grade Vector PDF 1.4 generator for TPG 2020 Annexure-2 clinical reports.
// Produces a valid multi-page branded PDF document buffer with Deep Nivar Teal letterhead,
// averaged vitals breakdown, UPPERCASE Rx dosage timetable (Morning-Afternoon-Night),
// ER return-precaution box, and a quiet cryptographic Seal ID footer — zero Puppeteer/native deps.
import type { DiagnosticOrder, PrescriptionItem, RnOrder, SoapNotes, Vitals } from "@/lib/types";
import { formatBpReadingsBreakdown, formatScalarReadingsBreakdown } from "@/lib/vitals-avg";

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
// PDF 1.4 Vector Rendering Primitives
// ---------------------------------------------------------------------------

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 42;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 511 pt
const TOP_Y = 794;
const BOTTOM_Y = 64;

const COLOR = {
  teal: "0.004 0.298 0.369", // #014C5E
  tealDark: "0.004 0.227 0.282", // #013A48
  aqua: "0.902 0.957 0.953", // #E6F4F3
  aquaText: "0.780 0.922 0.914",
  mist: "0.965 0.980 0.984", // #F6FAFB
  border: "0.820 0.882 0.894", // #D1E1E4
  ink: "0.047 0.145 0.184", // #0C252F
  muted: "0.337 0.435 0.471", // #566F78
  white: "1 1 1",
  redBg: "0.992 0.910 0.910", // #FDE8E8
  redAccent: "0.863 0.149 0.149", // #DC2626
  amberBg: "0.996 0.969 0.918", // #FEF7EA
  amberBorder: "0.922 0.784 0.510",
  amberAccent: "0.690 0.380 0.027",
} as const;

/** Normalize text to printable ASCII for standard Type1 Helvetica encoding. */
function pdfNormalize(input: string): string {
  return String(input ?? "")
    .replace(/₹/g, "Rs. ")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/°/g, " deg ")
    .replace(/•|·/g, "|")
    .replace(/[^\x20-\x7E]/g, " ");
}

/** Escape PDF literal string delimiters ONCE right before emitting `(...) Tj`. */
function pdfEscape(input: string): string {
  return pdfNormalize(input).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapLines(text: string, maxChars: number): string[] {
  const words = pdfNormalize(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

class PdfDocBuilder {
  pages: string[][] = [[]];
  y = TOP_Y;
  private reportCode: string;

  constructor(reportCode: string) {
    this.reportCode = reportCode;
  }

  private stream(): string[] {
    return this.pages[this.pages.length - 1];
  }

  newPage(): void {
    this.pages.push([]);
    // Compact continuation letterhead bar on subsequent pages
    this.fillRect(0, PAGE_H - 34, PAGE_W, 34, COLOR.teal);
    this.text(MARGIN_X, PAGE_H - 22, "NIVAR HEALTH  |  CLINICAL RECORD (CONTINUED)", {
      font: "F2",
      size: 9,
      color: COLOR.white,
    });
    this.text(PAGE_W - MARGIN_X - 110, PAGE_H - 22, `Visit: ${this.reportCode}`, {
      font: "F1",
      size: 8.5,
      color: COLOR.aquaText,
    });
    this.y = PAGE_H - 54;
  }

  ensureSpace(needed: number): void {
    if (this.y - needed < BOTTOM_Y) {
      this.newPage();
    }
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: string): void {
    this.stream().push(`q ${rgb} rg ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f Q`);
  }

  strokeRect(x: number, y: number, w: number, h: number, rgb: string, lineWidth = 0.6): void {
    this.stream().push(
      `q ${lineWidth.toFixed(2)} w ${rgb} RG ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S Q`,
    );
  }

  fillStrokeRect(x: number, y: number, w: number, h: number, fillRgb: string, strokeRgb: string, lineWidth = 0.6): void {
    this.stream().push(
      `q ${lineWidth.toFixed(2)} w ${fillRgb} rg ${strokeRgb} RG ${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re B Q`,
    );
  }

  line(x1: number, y1: number, x2: number, y2: number, rgb: string, lineWidth = 0.6): void {
    this.stream().push(
      `q ${lineWidth.toFixed(2)} w ${rgb} RG ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S Q`,
    );
  }

  text(
    x: number,
    y: number,
    content: string,
    opts: { font?: "F1" | "F2"; size?: number; color?: string } = {},
  ): void {
    const font = opts.font ?? "F1";
    const size = opts.size ?? 9;
    const color = opts.color ?? COLOR.ink;
    this.stream().push(`q ${color} rg BT /${font} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${pdfEscape(content)}) Tj ET Q`);
  }

  sectionHeading(title: string): void {
    this.ensureSpace(28);
    this.y -= 4;
    // Small teal accent block + bold uppercase heading + subtle divider
    this.fillRect(MARGIN_X, this.y - 2, 3.5, 11, COLOR.teal);
    this.text(MARGIN_X + 9, this.y, title.toUpperCase(), { font: "F2", size: 9.5, color: COLOR.teal });
    this.line(MARGIN_X, this.y - 6, PAGE_W - MARGIN_X, this.y - 6, COLOR.border, 0.7);
    this.y -= 17;
  }

  paragraph(
    content: string,
    opts: { bold?: boolean; size?: number; indent?: number; color?: string; gapAfter?: number } = {},
  ): void {
    const size = opts.size ?? 8.8;
    const indent = opts.indent ?? 0;
    const maxChars = Math.max(36, Math.floor((CONTENT_W - indent) / (size * 0.51)));
    const lines = wrapLines(content, maxChars);
    const step = size * 1.35;
    for (let i = 0; i < lines.length; i++) {
      this.ensureSpace(step + 4);
      this.text(MARGIN_X + indent, this.y, lines[i], {
        font: opts.bold ? "F2" : "F1",
        size,
        color: opts.color ?? COLOR.ink,
      });
      this.y -= step;
    }
    this.y -= opts.gapAfter ?? 3;
  }
}

/**
 * Generates a valid binary PDF 1.4 Buffer containing branded Nivar Health letterhead,
 * TPG 2020 Annexure-2 doctor/patient credentials, averaged multi-reading vitals grid,
 * doctor-signed ECG/stethoscope box, SOAP assessment, UPPERCASE patient-friendly Rx timetable
 * (Morning-Afternoon-Night), ER return precautions, and a quiet cryptographic Seal ID footer.
 */
export function generateClinicalReportPdf(input: PdfReportInput): Buffer {
  const doc = new PdfDocBuilder(input.reportCode);
  const sealId = formatSealId(input.contentSha256);

  // -------------------------------------------------------------------------
  // 1. Deep Nivar Teal Letterhead Bar + Aqua Clinic Strip
  // -------------------------------------------------------------------------
  doc.fillRect(0, PAGE_H - 64, PAGE_W, 64, COLOR.teal);
  doc.text(MARGIN_X, PAGE_H - 30, "NIVAR HEALTH", { font: "F2", size: 17, color: COLOR.white });
  doc.text(
    MARGIN_X,
    PAGE_H - 46,
    "At-Home Clinical Nursing, Smart Diagnostics & Telemedicine",
    { font: "F1", size: 8.5, color: COLOR.aquaText },
  );

  const badgeTitle = input.isAddendum
    ? `CLINICAL ADDENDUM (v${input.version})`
    : "CLINICAL SUMMARY & e-RX";
  doc.text(PAGE_W - MARGIN_X - 155, PAGE_H - 28, badgeTitle, {
    font: "F2",
    size: 9.5,
    color: COLOR.white,
  });
  doc.text(PAGE_W - MARGIN_X - 155, PAGE_H - 43, `Visit Code: ${input.reportCode}  |  v${input.version}`, {
    font: "F1",
    size: 8.5,
    color: COLOR.aquaText,
  });

  // Soft Aqua Clinic Info Strip
  doc.fillRect(0, PAGE_H - 86, PAGE_W, 22, COLOR.aqua);
  doc.line(0, PAGE_H - 86, PAGE_W, PAGE_H - 86, COLOR.border, 0.7);
  doc.text(MARGIN_X, PAGE_H - 78, "HSR Layout, Bengaluru  |  7 AM - 8 PM IST  |  www.nivarhealth.com", {
    font: "F1",
    size: 8,
    color: COLOR.tealDark,
  });
  doc.text(PAGE_W - MARGIN_X - 185, PAGE_H - 78, `Digitally Signed  |  ${input.signedAt.slice(0, 16).replace("T", " ")} UTC`, {
    font: "F2",
    size: 7.8,
    color: COLOR.teal,
  });

  doc.y = PAGE_H - 102;

  if (input.isAddendum && input.addendumReason) {
    const reasonLines = wrapLines(`Addendum Reason: ${input.addendumReason}`, 88);
    const boxH = reasonLines.length * 12 + 12;
    doc.fillStrokeRect(MARGIN_X, doc.y - boxH + 10, CONTENT_W, boxH, COLOR.amberBg, COLOR.amberBorder, 0.7);
    doc.fillRect(MARGIN_X, doc.y - boxH + 10, 3.5, boxH, COLOR.amberAccent);
    let ry = doc.y - 2;
    for (const ln of reasonLines) {
      doc.text(MARGIN_X + 10, ry, ln, { font: "F2", size: 8.5, color: COLOR.ink });
      ry -= 12;
    }
    doc.y -= boxH + 6;
  }

  // -------------------------------------------------------------------------
  // 2. Doctor Credentials (TPG 2020) & Patient Identity Grid Card
  // -------------------------------------------------------------------------
  const colGap = 14;
  const colW = (CONTENT_W - colGap) / 2;
  const leftX = MARGIN_X + 10;
  const rightX = MARGIN_X + colW + colGap + 10;

  const docLines: Array<{ text: string; bold?: boolean; muted?: boolean }> = [
    { text: `${input.doctor.name} (${input.doctor.qualifications})`, bold: true },
    { text: `RMP Reg. No.: ${input.doctor.registrationNo}` },
    { text: `Council: ${input.doctor.councilName}` },
  ];
  if (input.doctor.specialization) docLines.push({ text: `Specialty: ${input.doctor.specialization}`, muted: true });
  if (input.doctor.hprId) docLines.push({ text: `HPR ID: ${input.doctor.hprId}`, muted: true });
  if (input.nurse?.name) {
    docLines.push({
      text: `Bedside RN: ${input.nurse.name}${input.nurse.qualifications ? ` (${input.nurse.qualifications})` : ""}`,
      muted: true,
    });
  }

  const patLines: Array<{ text: string; bold?: boolean; muted?: boolean }> = [
    {
      text: `${input.patient.name}  (${input.patient.age} yrs / ${input.patient.gender})`,
      bold: true,
    },
    { text: `Visit: ${input.visit.scheduledDate} | Slot: ${input.visit.slot}` },
    { text: `Area: ${input.visit.addressSummary}` },
  ];
  if (input.patient.phone || input.patient.abhaNumber) {
    patLines.push({
      text: [
        input.patient.phone ? `Phone: +91 ${input.patient.phone}` : "",
        input.patient.abhaNumber ? `ABHA: ${input.patient.abhaNumber}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
      muted: true,
    });
  }
  if (input.visit.telemedConsentAt) {
    patLines.push({ text: "TPG 2020 Sec 4.3 Video Consent: Verified", muted: true });
  }

  const maxCardLines = Math.max(docLines.length, patLines.length);
  const cardH = maxCardLines * 12 + 26;
  const cardBottom = doc.y - cardH + 10;
  doc.fillStrokeRect(MARGIN_X, cardBottom, CONTENT_W, cardH, COLOR.mist, COLOR.border, 0.7);
  doc.line(MARGIN_X + colW + colGap / 2, cardBottom + 8, MARGIN_X + colW + colGap / 2, cardBottom + cardH - 8, COLOR.border, 0.5);

  doc.text(leftX, cardBottom + cardH - 13, "REGISTERED MEDICAL PRACTITIONER (TPG 2020)", {
    font: "F2",
    size: 7.5,
    color: COLOR.teal,
  });
  doc.text(rightX, cardBottom + cardH - 13, "PATIENT & VISIT DETAILS", {
    font: "F2",
    size: 7.5,
    color: COLOR.teal,
  });

  docLines.forEach((l, i) => {
    const trimmed = wrapLines(l.text, 44)[0] ?? l.text;
    doc.text(leftX, cardBottom + cardH - 27 - i * 12, trimmed, {
      font: l.bold ? "F2" : "F1",
      size: l.bold ? 9 : 8.2,
      color: l.muted ? COLOR.muted : COLOR.ink,
    });
  });

  patLines.forEach((l, i) => {
    const trimmed = wrapLines(l.text, 44)[0] ?? l.text;
    doc.text(rightX, cardBottom + cardH - 27 - i * 12, trimmed, {
      font: l.bold ? "F2" : "F1",
      size: l.bold ? 9 : 8.2,
      color: l.muted ? COLOR.muted : COLOR.ink,
    });
  });

  doc.y = cardBottom - 12;

  // -------------------------------------------------------------------------
  // 3. Urgent Emergency Referral Banner (Conditional)
  // -------------------------------------------------------------------------
  if (input.emergencyReferral) {
    const erH = 38;
    doc.ensureSpace(erH + 8);
    const erBottom = doc.y - erH + 8;
    doc.fillStrokeRect(MARGIN_X, erBottom, CONTENT_W, erH, COLOR.redBg, COLOR.redAccent, 0.8);
    doc.fillRect(MARGIN_X, erBottom, 4, erH, COLOR.redAccent);
    doc.text(MARGIN_X + 12, erBottom + 24, "URGENT HOSPITAL / ER EVALUATION ADVISED", {
      font: "F2",
      size: 9.5,
      color: COLOR.redAccent,
    });
    doc.text(
      MARGIN_X + 12,
      erBottom + 10,
      "Physician recommends immediate Emergency Room evaluation. Dial 108 / 112 without delay.",
      { font: "F1", size: 8.4, color: COLOR.ink },
    );
    doc.y = erBottom - 10;
  }

  // -------------------------------------------------------------------------
  // 4. Averaged Vital Signs Grid & Doctor-Signed Smart Diagnostics
  // -------------------------------------------------------------------------
  if (input.vitals) {
    const tiles: Array<{ label: string; value: string; sub?: string | null }> = [];
    if (input.vitals.bpSystolic || input.vitals.bpDiastolic) {
      tiles.push({
        label: "BLOOD PRESSURE",
        value: `${input.vitals.bpSystolic ?? "-"}/${input.vitals.bpDiastolic ?? "-"} mmHg`,
        sub: formatBpReadingsBreakdown(input.vitals),
      });
    }
    if (input.vitals.heartRate) {
      tiles.push({
        label: "HEART RATE",
        value: `${Math.round(input.vitals.heartRate)} bpm`,
        sub: formatScalarReadingsBreakdown(input.vitals.readings?.heartRate),
      });
    }
    if (input.vitals.spo2) {
      tiles.push({
        label: "OXYGEN (SpO2)",
        value: `${input.vitals.spo2}%`,
        sub: formatScalarReadingsBreakdown(input.vitals.readings?.spo2),
      });
    }
    if (input.vitals.sugar) {
      tiles.push({
        label: `BLOOD SUGAR (${(input.vitals.sugarType ?? "measured").toUpperCase()})`,
        value: `${input.vitals.sugar} mg/dL`,
        sub: formatScalarReadingsBreakdown(input.vitals.readings?.sugar),
      });
    }
    if (input.vitals.temperatureF) {
      tiles.push({
        label: "TEMPERATURE",
        value: `${input.vitals.temperatureF.toFixed(1)} F`,
        sub: formatScalarReadingsBreakdown(input.vitals.readings?.temperatureF, { decimals: 1 }),
      });
    }
    if (input.vitals.respiratoryRate) {
      tiles.push({
        label: "RESPIRATORY RATE",
        value: `${input.vitals.respiratoryRate} /min`,
        sub: formatScalarReadingsBreakdown(input.vitals.readings?.respiratoryRate),
      });
    }
    if (input.vitals.weightKg) {
      tiles.push({
        label: "WEIGHT",
        value: `${input.vitals.weightKg} kg`,
        sub: null,
      });
    }

    if (tiles.length) {
      doc.sectionHeading("Recorded Vital Signs (Clinical Averages)");
      const cols = 3;
      const gap = 8;
      const tileW = (CONTENT_W - gap * (cols - 1)) / cols;
      const tileH = 40;
      const rows = Math.ceil(tiles.length / cols);

      for (let r = 0; r < rows; r++) {
        doc.ensureSpace(tileH + 8);
        const rowBottom = doc.y - tileH + 10;
        for (let c = 0; c < cols; c++) {
          const tile = tiles[r * cols + c];
          if (!tile) continue;
          const tx = MARGIN_X + c * (tileW + gap);
          doc.fillStrokeRect(tx, rowBottom, tileW, tileH, COLOR.mist, COLOR.border, 0.5);
          doc.text(tx + 7, rowBottom + tileH - 11, tile.label, {
            font: "F2",
            size: 6.8,
            color: COLOR.muted,
          });
          doc.text(tx + 7, rowBottom + tileH - 24, tile.value, {
            font: "F2",
            size: 10,
            color: COLOR.ink,
          });
          if (tile.sub) {
            const subText = tile.sub.length > 32 ? `${tile.sub.slice(0, 31)}...` : tile.sub;
            doc.text(tx + 7, rowBottom + 5, `(${subText})`, {
              font: "F1",
              size: 6.8,
              color: COLOR.teal,
            });
          }
        }
        doc.y = rowBottom - 8;
      }
    }
  }

  // Smart ECG & Stethoscope Doctor-Signed Box
  if (input.ecg || input.stethoscope) {
    doc.sectionHeading("Smart Diagnostics (Doctor Reviewed & Signed)");
    const diagLines: Array<{ text: string; bold?: boolean }> = [];
    if (input.ecg) {
      diagLines.push({
        text: `Smart Lead-II ECG: HR ${input.ecg.heartRate ? `${Math.round(input.ecg.heartRate)} bpm` : "N/A"}  |  Rhythm: ${input.ecg.rhythm || "Reviewed by Doctor"}`,
        bold: true,
      });
      if (input.ecg.interpretation) {
        wrapLines(`ECG Interpretation: ${input.ecg.interpretation}`, 86).forEach((ln) => diagLines.push({ text: ln }));
      }
    }
    if (input.stethoscope) {
      const stethText = input.stethoscope.doctorInterpretation || input.stethoscope.findings || "Reviewed by Doctor";
      wrapLines(`Digital Stethoscope: ${stethText}`, 86).forEach((ln, idx) =>
        diagLines.push({ text: ln, bold: idx === 0 }),
      );
    }
    const boxH = diagLines.length * 12 + 12;
    doc.ensureSpace(boxH + 8);
    const boxBottom = doc.y - boxH + 10;
    doc.fillStrokeRect(MARGIN_X, boxBottom, CONTENT_W, boxH, COLOR.aqua, COLOR.border, 0.6);
    doc.fillRect(MARGIN_X, boxBottom, 3, boxH, COLOR.teal);
    diagLines.forEach((ln, idx) => {
      doc.text(MARGIN_X + 10, boxBottom + boxH - 14 - idx * 12, ln.text, {
        font: ln.bold ? "F2" : "F1",
        size: 8.4,
        color: COLOR.ink,
      });
    });
    doc.y = boxBottom - 10;
  }

  // -------------------------------------------------------------------------
  // 5. Clinical Assessment & Diagnosis (SOAP)
  // -------------------------------------------------------------------------
  doc.sectionHeading("Clinical Assessment & Diagnosis");
  const icdTag = input.icd10Codes?.length ? `  [ICD-10: ${input.icd10Codes.join(", ")}]` : "";
  doc.paragraph(`Primary Diagnosis: ${input.diagnosis}${icdTag}`, { bold: true, size: 9.8, color: COLOR.tealDark, gapAfter: 4 });
  if (input.summary) doc.paragraph(input.summary, { size: 8.8, gapAfter: 4 });
  if (input.soap?.chiefComplaint) doc.paragraph(`Chief Complaint: ${input.soap.chiefComplaint}`, { indent: 8, size: 8.4, color: COLOR.muted, gapAfter: 2 });
  if (input.soap?.hpi) doc.paragraph(`History (HPI): ${input.soap.hpi}`, { indent: 8, size: 8.4, color: COLOR.muted, gapAfter: 2 });
  if (input.soap?.examFindings) doc.paragraph(`Bedside Examination: ${input.soap.examFindings}`, { indent: 8, size: 8.4, color: COLOR.muted, gapAfter: 2 });
  if (input.soap?.assessment) doc.paragraph(`Assessment: ${input.soap.assessment}`, { indent: 8, size: 8.4, color: COLOR.muted, gapAfter: 2 });
  if (input.soap?.plan) doc.paragraph(`Clinical Plan: ${input.soap.plan}`, { indent: 8, size: 8.4, color: COLOR.muted, gapAfter: 4 });

  // -------------------------------------------------------------------------
  // 6. Patient-Friendly Rx Prescription Table (UPPERCASE Drug Names + M-A-N)
  // -------------------------------------------------------------------------
  doc.sectionHeading("Rx - Medications Prescribed (Morning - Afternoon - Night)");
  if (!input.prescription.length) {
    doc.paragraph("No medications prescribed during this consultation.", { color: COLOR.muted, gapAfter: 6 });
  } else {
    // Table column coordinates inside [MARGIN_X .. MARGIN_X + CONTENT_W]
    const colNo = MARGIN_X + 6;
    const colMed = MARGIN_X + 24;
    const colDose = MARGIN_X + 224;
    const colSched = MARGIN_X + 286;
    const colTiming = MARGIN_X + 368;
    const colDur = MARGIN_X + 444;

    const drawRxHeader = () => {
      doc.ensureSpace(44);
      const hBottom = doc.y - 16;
      doc.fillRect(MARGIN_X, hBottom, CONTENT_W, 20, COLOR.teal);
      doc.text(colNo, hBottom + 6, "#", { font: "F2", size: 7.5, color: COLOR.white });
      doc.text(colMed, hBottom + 6, "MEDICINE (UPPERCASE) & GENERIC", { font: "F2", size: 7.5, color: COLOR.white });
      doc.text(colDose, hBottom + 6, "DOSE", { font: "F2", size: 7.5, color: COLOR.white });
      doc.text(colSched, hBottom + 6, "M - A - N", { font: "F2", size: 7.5, color: COLOR.white });
      doc.text(colTiming, hBottom + 6, "TIMING / ROUTE", { font: "F2", size: 7.5, color: COLOR.white });
      doc.text(colDur, hBottom + 6, "DURATION", { font: "F2", size: 7.5, color: COLOR.white });
      doc.y = hBottom - 2;
    };

    drawRxHeader();

    input.prescription.forEach((rx, idx) => {
      const upperMed = rx.medicine.toUpperCase();
      const medLines = wrapLines(upperMed, 32);
      const subParts = [
        rx.genericName ? rx.genericName : "",
        rx.schedule ? `[${rx.schedule.toUpperCase()}]` : "",
      ].filter(Boolean);
      const subLine = subParts.join(" ");
      const noteLines = rx.notes ? wrapLines(`Note: ${rx.notes}`, 80) : [];
      const sched = formatDosageSchedule(rx.frequency);
      const timingRoute = [rx.timing, rx.route].filter(Boolean).join(" / ") || "Oral";

      const rowH = Math.max(26, medLines.length * 11 + (subLine ? 10 : 0) + noteLines.length * 10 + 10);
      if (doc.y - rowH < BOTTOM_Y) {
        doc.newPage();
        drawRxHeader();
      }
      const rBottom = doc.y - rowH;
      if (idx % 2 === 1) {
        doc.fillRect(MARGIN_X, rBottom, CONTENT_W, rowH, COLOR.mist);
      }
      doc.line(MARGIN_X, rBottom, PAGE_W - MARGIN_X, rBottom, COLOR.border, 0.5);

      const topTextY = doc.y - 12;
      doc.text(colNo, topTextY, `${idx + 1}.`, { font: "F2", size: 8.5, color: COLOR.teal });
      medLines.forEach((ml, i) => {
        doc.text(colMed, topTextY - i * 11, ml, { font: "F2", size: 8.6, color: COLOR.ink });
      });
      let cursorBelowMed = topTextY - medLines.length * 11;
      if (subLine) {
        doc.text(colMed, cursorBelowMed, subLine.slice(0, 38), { font: "F1", size: 7.4, color: COLOR.muted });
        cursorBelowMed -= 10;
      }

      doc.text(colDose, topTextY, (rx.dosage || "-").slice(0, 14), { font: "F1", size: 8.3, color: COLOR.ink });
      doc.text(colSched, topTextY, sched.pattern.slice(0, 15), { font: "F2", size: 8.8, color: COLOR.tealDark });
      doc.text(colSched, topTextY - 10, sched.label.slice(0, 18), { font: "F1", size: 6.8, color: COLOR.muted });
      doc.text(colTiming, topTextY, timingRoute.slice(0, 16), { font: "F1", size: 8, color: COLOR.ink });
      doc.text(colDur, topTextY, (rx.duration || "-").slice(0, 14), { font: "F2", size: 8.2, color: COLOR.ink });

      noteLines.forEach((nl, i) => {
        doc.text(colMed, cursorBelowMed - i * 10, nl, { font: "F1", size: 7.5, color: COLOR.muted });
      });

      doc.y = rBottom;
    });
    doc.y -= 8;
  }

  // -------------------------------------------------------------------------
  // 7. Care Plan, Diagnostic Orders, RN Orders, Advice & Follow-Up
  // -------------------------------------------------------------------------
  if (input.diagnosticOrders?.length) {
    doc.sectionHeading("Recommended Tests & Diagnostic Orders");
    input.diagnosticOrders.forEach((o, i) => {
      const urgentTag = o.priority === "urgent" ? " [URGENT]" : "";
      doc.paragraph(`${i + 1}. ${o.test}${urgentTag}${o.notes ? ` - ${o.notes}` : ""}`, {
        indent: 6,
        bold: o.priority === "urgent",
        color: o.priority === "urgent" ? COLOR.redAccent : COLOR.ink,
        gapAfter: 2,
      });
    });
    doc.y -= 4;
  }

  if (input.rnOrders?.length) {
    doc.sectionHeading("Bedside Nursing Orders (TPG Sec 4.3)");
    input.rnOrders.forEach((o, i) => {
      doc.paragraph(
        `${i + 1}. ${o.instruction}${o.dose ? ` (${o.dose})` : ""}${o.route ? ` via ${o.route}` : ""}${o.postDoseObsMin ? ` | Observe ${o.postDoseObsMin} min post-dose` : ""}`,
        { indent: 6, gapAfter: 2 },
      );
    });
    doc.y -= 4;
  }

  if (input.advice.length || input.followUp) {
    doc.sectionHeading("Care Advice & Follow-Up Plan");
    input.advice.forEach((a) => doc.paragraph(`- ${a}`, { indent: 6, gapAfter: 2 }));
    if (input.followUp) {
      const fuLines = wrapLines(`Next Follow-Up: ${input.followUp}`, 86);
      const fuH = fuLines.length * 12 + 12;
      doc.ensureSpace(fuH + 8);
      const fuBottom = doc.y - fuH + 8;
      doc.fillStrokeRect(MARGIN_X, fuBottom, CONTENT_W, fuH, COLOR.aqua, COLOR.border, 0.6);
      doc.fillRect(MARGIN_X, fuBottom, 3.5, fuH, COLOR.teal);
      fuLines.forEach((ln, i) => {
        doc.text(MARGIN_X + 10, fuBottom + fuH - 14 - i * 12, ln, { font: "F2", size: 8.6, color: COLOR.tealDark });
      });
      doc.y = fuBottom - 8;
    }
  }

  // Highlighted ER Return-Precaution Warning Box (Always included for clinical safety)
  {
    const warnText =
      "WHEN TO SEEK EMERGENCY CARE (Call 108 / 112): Please visit the nearest Emergency Room immediately if you experience chest pain or tightness, severe breathlessness, fainting, sudden weakness or slurred speech, uncontrolled bleeding, or rapidly worsening symptoms.";
    const warnLines = wrapLines(warnText, 88);
    const warnH = warnLines.length * 11 + 14;
    doc.ensureSpace(warnH + 10);
    const warnBottom = doc.y - warnH + 8;
    doc.fillStrokeRect(MARGIN_X, warnBottom, CONTENT_W, warnH, COLOR.amberBg, COLOR.amberBorder, 0.7);
    doc.fillRect(MARGIN_X, warnBottom, 3.5, warnH, COLOR.amberAccent);
    warnLines.forEach((ln, i) => {
      doc.text(MARGIN_X + 10, warnBottom + warnH - 13 - i * 11, ln, {
        font: i === 0 ? "F2" : "F1",
        size: 8,
        color: COLOR.ink,
      });
    });
    doc.y = warnBottom - 12;
  }

  // -------------------------------------------------------------------------
  // 8. RMP Signature & Quiet Footer Authenticity Seal
  // -------------------------------------------------------------------------
  {
    const sigH = 66;
    doc.ensureSpace(sigH + 6);
    const sigBottom = doc.y - sigH + 8;
    doc.fillStrokeRect(MARGIN_X, sigBottom, CONTENT_W, sigH, COLOR.mist, COLOR.border, 0.6);
    doc.text(MARGIN_X + 10, sigBottom + 50, `Electronically Signed by ${input.doctor.name} (${input.doctor.qualifications})`, {
      font: "F2",
      size: 8.8,
      color: COLOR.tealDark,
    });
    doc.text(
      MARGIN_X + 10,
      sigBottom + 37,
      `RMP Reg. No.: ${input.doctor.registrationNo}  |  ${input.doctor.councilName}  |  Signed: ${input.signedAt}`,
      { font: "F1", size: 7.8, color: COLOR.muted },
    );
    doc.text(
      MARGIN_X + 10,
      sigBottom + 23,
      `Digitally Signed Clinical Record  |  Seal ID: ${sealId}  |  Tamper-Evident TPG 2020 Record`,
      { font: "F2", size: 7.2, color: COLOR.teal },
    );
    doc.text(
      MARGIN_X + 10,
      sigBottom + 10,
      `SHA-256: ${input.contentSha256}`,
      { font: "F1", size: 6.5, color: COLOR.muted },
    );
    doc.y = sigBottom - 6;
  }

  // -------------------------------------------------------------------------
  // Build valid PDF 1.4 object table & xref
  // -------------------------------------------------------------------------
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");

  const pageIds: number[] = [];
  const pagesPlaceholderId = addObj("");

  doc.pages.forEach((cmds, pageIndex) => {
    // Quiet hairline footer on every page
    cmds.push(
      `q 0.5 w ${COLOR.border} RG ${MARGIN_X} 44 m ${PAGE_W - MARGIN_X} 44 l S Q`,
    );
    cmds.push(
      `q ${COLOR.muted} rg BT /F1 7.5 Tf ${MARGIN_X} 30 Td (${pdfEscape(
        `Nivar Health Clinical Record | ${input.reportCode} | Seal ID: ${sealId} | Page ${pageIndex + 1} of ${doc.pages.length}`,
      )}) Tj ET Q`,
    );
    const content = cmds.join("\n");
    const contentId = addObj(`<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  });

  objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

  const chunks: string[] = ["%PDF-1.4\n"];
  const offsets: number[] = [0];
  let bytePos = Buffer.byteLength(chunks[0], "utf8");

  objects.forEach((body, idx) => {
    offsets.push(bytePos);
    const entry = `${idx + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(entry);
    bytePos += Buffer.byteLength(entry, "utf8");
  });

  const xrefPos = bytePos;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(...xrefLines, trailer);

  return Buffer.from(chunks.join(""), "utf8");
}
