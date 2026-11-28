// Pure zero-dependency PDF 1.4 generator for TPG 2020 Annexure-2 compliant clinical reports.
// Produces a valid multi-page ASCII/WinAnsi PDF document buffer without requiring Puppeteer or native binaries.
import type { DiagnosticOrder, PrescriptionItem, RnOrder, SoapNotes, Vitals } from "@/lib/types";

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

/** Normalize text to printable ASCII for standard Helvetica Type1 encoding. */
function pdfNormalize(input: string): string {
  return String(input ?? "")
    .replace(/₹/g, "Rs. ")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/°/g, " deg ")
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

interface TextOp {
  font: "F1" | "F2";
  size: number;
  text: string;
  indent?: number;
  gapAfter?: number;
  ruleAfter?: boolean;
}

/**
 * Generates a valid binary PDF 1.4 Buffer containing all TPG 2020 Annexure-2 fields,
 * vitals, doctor-signed ECG/stethoscope findings, SOAP/diagnosis, prescription table,
 * advice, follow-up, and cryptographic SHA-256 verification stamp.
 */
export function generateClinicalReportPdf(input: PdfReportInput): Buffer {
  const ops: TextOp[] = [];
  const addHeading = (title: string) => {
    ops.push({ font: "F2", size: 11, text: title.toUpperCase(), gapAfter: 4, ruleAfter: true });
  };
  const addLine = (text: string, opts: { bold?: boolean; size?: number; indent?: number; gapAfter?: number } = {}) => {
    const size = opts.size ?? 9.5;
    const indent = opts.indent ?? 0;
    const maxChars = Math.max(40, Math.floor((495 - indent) / (size * 0.52)));
    const lines = wrapLines(text, maxChars);
    lines.forEach((line, idx) => {
      ops.push({
        font: opts.bold ? "F2" : "F1",
        size,
        text: line,
        indent,
        gapAfter: idx === lines.length - 1 ? (opts.gapAfter ?? 3) : 2,
      });
    });
  };

  // Header / Letterhead
  ops.push({ font: "F2", size: 16, text: "NIVAR HEALTH", gapAfter: 2 });
  ops.push({
    font: "F1",
    size: 9,
    text: "At-Home Clinical Nursing, Smart Diagnostics & Telemedicine (HSR Layout, Bengaluru)",
    gapAfter: 6,
    ruleAfter: true,
  });

  const docTitle = input.isAddendum
    ? `CLINICAL CONSULTATION ADDENDUM (v${input.version}) - ${input.reportCode}`
    : `CLINICAL CONSULTATION REPORT & e-PRESCRIPTION - ${input.reportCode}`;
  addLine(docTitle, { bold: true, size: 11, gapAfter: 4 });
  if (input.isAddendum && input.addendumReason) {
    addLine(`Addendum Reason: ${input.addendumReason}`, { bold: true, size: 9.5, gapAfter: 4 });
  }

  // Doctor & Compliance Header (TPG 2020 Annexure 2)
  addHeading("Registered Medical Practitioner (TPG 2020 Annexure-2)");
  addLine(`Doctor: ${input.doctor.name} (${input.doctor.qualifications})`, { bold: true });
  addLine(
    `RMP Registration No.: ${input.doctor.registrationNo} | Council: ${input.doctor.councilName}${input.doctor.specialization ? ` | Specialty: ${input.doctor.specialization}` : ""}`,
  );
  if (input.nurse?.name) {
    addLine(`Bedside Registered Nurse (RN): ${input.nurse.name}${input.nurse.qualifications ? ` (${input.nurse.qualifications})` : ""}`);
  }
  addLine(
    `Consultation Mode: Video Consultation facilitated by Bedside RN (TPG 2020 Sec 4.3) | Signed: ${input.signedAt}`,
    { gapAfter: 6 },
  );

  // Patient Details
  addHeading("Patient & Visit Information");
  addLine(
    `Patient: ${input.patient.name} | Age/Sex: ${input.patient.age} yrs / ${input.patient.gender}${input.patient.relation ? ` (${input.patient.relation})` : ""}`,
    { bold: true },
  );
  if (input.patient.phone || input.patient.abhaNumber) {
    addLine(
      `${input.patient.phone ? `Contact: +91 ${input.patient.phone}` : ""}${input.patient.phone && input.patient.abhaNumber ? " | " : ""}${input.patient.abhaNumber ? `ABHA: ${input.patient.abhaNumber}` : ""}`,
    );
  }
  addLine(`Visit Date & Slot: ${input.visit.scheduledDate} (${input.visit.slot}) | Location: ${input.visit.addressSummary}`);
  if (input.visit.telemedConsentAt) {
    addLine(`Explicit Telemedicine Informed Consent Captured: ${input.visit.telemedConsentAt}`, { gapAfter: 6 });
  }

  // Emergency Referral Banner
  if (input.emergencyReferral) {
    addHeading("URGENT EMERGENCY REFERRAL ADVISED");
    addLine("Physician has advised immediate Emergency Room (ER) evaluation / call 108 or 112 without delay.", {
      bold: true,
      gapAfter: 6,
    });
  }

  // Vitals
  if (input.vitals) {
    addHeading("Recorded Vital Signs");
    const parts: string[] = [];
    if (input.vitals.bpSystolic || input.vitals.bpDiastolic) {
      parts.push(`BP: ${input.vitals.bpSystolic ?? "-"}/${input.vitals.bpDiastolic ?? "-"} mmHg`);
    }
    if (input.vitals.heartRate) parts.push(`HR: ${Math.round(input.vitals.heartRate)} bpm`);
    if (input.vitals.spo2) parts.push(`SpO2: ${input.vitals.spo2}%`);
    if (input.vitals.sugar) parts.push(`Blood Sugar: ${input.vitals.sugar} mg/dL (${input.vitals.sugarType ?? "measured"})`);
    if (input.vitals.temperatureF) parts.push(`Temp: ${input.vitals.temperatureF.toFixed(1)} F`);
    if (input.vitals.respiratoryRate) parts.push(`RR: ${input.vitals.respiratoryRate}/min`);
    if (input.vitals.weightKg) parts.push(`Weight: ${input.vitals.weightKg} kg`);
    if (parts.length) addLine(parts.join("  |  "), { gapAfter: 6 });
  }

  // ECG & Stethoscope
  if (input.ecg || input.stethoscope) {
    addHeading("Smart Diagnostics (Doctor Reviewed)");
    if (input.ecg) {
      addLine(
        `Smart ECG: HR ${input.ecg.heartRate ? `${Math.round(input.ecg.heartRate)} bpm` : "N/A"} | Rhythm: ${input.ecg.rhythm || "Reviewed by Doctor"}`,
        { bold: true },
      );
      if (input.ecg.interpretation) addLine(`ECG Interpretation: ${input.ecg.interpretation}`, { indent: 8 });
    }
    if (input.stethoscope) {
      addLine(
        `Digital Stethoscope: ${input.stethoscope.doctorInterpretation || input.stethoscope.findings || "Reviewed by Doctor"}`,
        { indent: 0, gapAfter: 6 },
      );
    }
  }

  // Diagnosis & Clinical Assessment (SOAP)
  addHeading("Diagnosis & Clinical Assessment");
  addLine(
    `Diagnosis: ${input.diagnosis}${input.icd10Codes?.length ? ` [ICD-10: ${input.icd10Codes.join(", ")}]` : ""}`,
    { bold: true },
  );
  if (input.soap?.chiefComplaint) addLine(`Chief Complaint: ${input.soap.chiefComplaint}`, { indent: 8 });
  if (input.soap?.hpi) addLine(`History (HPI): ${input.soap.hpi}`, { indent: 8 });
  if (input.soap?.examFindings) addLine(`Examination: ${input.soap.examFindings}`, { indent: 8 });
  if (input.summary) addLine(`Clinical Summary: ${input.summary}`, { gapAfter: 6 });

  // Prescription (Rx)
  addHeading("Rx - Medications Prescribed");
  if (!input.prescription.length) {
    addLine("No medications prescribed during this consultation.", { gapAfter: 6 });
  } else {
    input.prescription.forEach((rx, idx) => {
      const generic = rx.genericName ? ` [${rx.genericName}]` : "";
      const route = rx.route ? ` | Route: ${rx.route}` : "";
      const schedule = rx.schedule ? ` (${rx.schedule.toUpperCase()})` : "";
      addLine(`${idx + 1}. ${rx.medicine}${generic}${schedule}`, { bold: true });
      addLine(
        `Dose: ${rx.dosage || "-"} | Freq: ${rx.frequency || "-"} | Duration: ${rx.duration || "-"}${route}${rx.notes ? ` | Note: ${rx.notes}` : ""}`,
        { indent: 12, gapAfter: 4 },
      );
    });
  }

  // Diagnostic & RN Bedside Orders
  if (input.diagnosticOrders?.length) {
    addHeading("Diagnostic / Lab Orders");
    input.diagnosticOrders.forEach((o, i) => {
      addLine(`${i + 1}. ${o.test}${o.priority === "urgent" ? " (URGENT)" : ""}${o.notes ? ` - ${o.notes}` : ""}`, {
        indent: 8,
      });
    });
  }
  if (input.rnOrders?.length) {
    addHeading("Bedside Nursing Orders (TPG Sec 4.3)");
    input.rnOrders.forEach((o, i) => {
      addLine(
        `${i + 1}. ${o.instruction}${o.dose ? ` (${o.dose})` : ""}${o.route ? ` via ${o.route}` : ""}${o.postDoseObsMin ? ` | Observe ${o.postDoseObsMin} min post-dose` : ""}`,
        { indent: 8 },
      );
    });
  }

  // Advice & Follow-up
  if (input.advice.length || input.followUp) {
    addHeading("Advice, Return Precautions & Follow-Up");
    input.advice.forEach((a) => addLine(`- ${a}`, { indent: 8 }));
    if (input.followUp) addLine(`Follow-Up: ${input.followUp}`, { bold: true, gapAfter: 4 });
    addLine(
      "Emergency Precaution: Seek immediate emergency care (dial 108 / 112) for chest pain, severe breathlessness, fainting, sudden weakness, or worsening red-flag symptoms.",
      { size: 8.5, gapAfter: 8 },
    );
  }

  // Cryptographic Verification Footer
  addHeading("Digital Authentication & Verification");
  addLine(
    `Digitally authenticated by ${input.doctor.name} (${input.doctor.qualifications}, Reg # ${input.doctor.registrationNo}, ${input.doctor.councilName}) on ${input.signedAt}.`,
    { size: 8.5 },
  );
  addLine(`Document SHA-256: ${input.contentSha256}`, { size: 8 });
  addLine("This record is cryptographically sealed and immutable. Subsequent clinical updates are issued as signed addenda.", {
    size: 8,
  });

  // Paginate onto A4 pages (595 x 842 pt)
  const PAGE_W = 595;
  const PAGE_H = 842;
  const MARGIN_X = 50;
  const TOP_Y = 790;
  const BOTTOM_Y = 56;

  const pages: string[][] = [[]];
  let y = TOP_Y;

  for (const op of ops) {
    const lineHeight = op.size * 1.32 + (op.gapAfter ?? 2) + (op.ruleAfter ? 6 : 0);
    if (y - lineHeight < BOTTOM_Y) {
      pages.push([]);
      y = TOP_Y;
    }
    const stream = pages[pages.length - 1];
    const x = MARGIN_X + (op.indent ?? 0);
    stream.push(`BT /${op.font} ${op.size} Tf ${x} ${y.toFixed(1)} Td (${pdfEscape(op.text)}) Tj ET`);
    y -= op.size * 1.32;
    if (op.ruleAfter) {
      stream.push(`0.6 w 0.82 0.85 0.85 RG ${MARGIN_X} ${(y + 3).toFixed(1)} m ${PAGE_W - MARGIN_X} ${(y + 3).toFixed(1)} l S 0 0 0 RG`);
      y -= 6;
    }
    y -= op.gapAfter ?? 2;
  }

  // Build valid PDF 1.4 object table & xref
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");

  const pageIds: number[] = [];
  const pagesPlaceholderId = addObj(""); // replaced after pages are constructed

  pages.forEach((cmds, pageIndex) => {
    cmds.push(
      `BT /F1 8 Tf ${MARGIN_X} 32 Td (Nivar Health Clinical Record | ${pdfEscape(input.reportCode)} | Page ${pageIndex + 1} of ${pages.length}) Tj ET`,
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
