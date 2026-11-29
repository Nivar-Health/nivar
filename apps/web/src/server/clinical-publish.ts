// Pure TPG 2020 publish guardrail validator + cryptographic SHA-256 sealing & PDF storage.
import crypto from "node:crypto";
import { generateClinicalReportPdf } from "@/lib/pdf-report";
import { validatePrescriptionList } from "@/lib/tpg-formulary";
import type {
  Booking,
  ClinicalReport,
  DiagnosticOrder,
  PrescriptionItem,
  RnOrder,
  SoapNotes,
  TelemedConsent,
  User,
} from "@/lib/types";
import { badRequest, unprocessable } from "./http-error";
import { populated } from "@/lib/types";

export interface PublishValidationInput {
  doctor: Pick<User, "name" | "registrationNo" | "qualifications" | "councilName" | "specialization">;
  telemedConsent?: TelemedConsent | null;
  hasCapturedEcg: boolean;
  ecgSignedOff?: boolean;
  ecgInterpretation?: string | null;
  diagnosis?: string | null;
  prescription?: PrescriptionItem[];
}

export interface PublishValidationResult {
  annotatedPrescription: PrescriptionItem[];
  tpgWarnings: Array<{ index: number; medicine: string; schedule: string; reason: string }>;
}

/**
 * Hard TPG 2020 + Clinical Safety blocks before signing & publishing a clinical report:
 *  (a) Doctor must have valid RMP registrationNo AND qualifications (accepting "MBBS" alone — Tweak #4!)
 *  (b) Explicit TPG 2020 §4.3 telemedConsent must be granted
 *  (c) If ECG was captured on booking, doctor MUST explicitly sign off with interpretation (Bug #1 fix)
 *  (d) Zero prohibited / Schedule X / NDPS drugs in prescription
 *  (e) Diagnosis is required (especially when prescribing)
 */
export function validateClinicalPublish(input: PublishValidationInput): PublishValidationResult {
  const regNo = (input.doctor.registrationNo ?? "").trim();
  const quals = (input.doctor.qualifications ?? "").trim();
  if (!regNo || !quals) {
    throw badRequest(
      "Your RMP registration number and medical qualification (e.g. MBBS) must be on file before signing a report.",
      "doctor_credentials_incomplete",
    );
  }

  if (!input.telemedConsent?.granted) {
    throw badRequest(
      "Explicit telemedicine informed consent (TPG 2020 §4.3) must be recorded before publishing this report.",
      "telemed_consent_required",
    );
  }

  if (input.hasCapturedEcg) {
    const ecgInterp = (input.ecgInterpretation ?? "").trim();
    if (!input.ecgSignedOff || !ecgInterp) {
      throw badRequest(
        "Review and explicitly sign off the captured ECG interpretation before publishing the report.",
        "ecg_signoff_required",
      );
    }
  }

  const rx = input.prescription ?? [];
  const rxValidation = validatePrescriptionList(rx);
  if (!rxValidation.valid) {
    const names = rxValidation.blockedItems.map((b) => b.medicine).join(", ");
    throw unprocessable(
      `Prohibited medication under Telemedicine Practice Guidelines 2020 (Schedule X / NDPS): ${names}`,
      "prohibited_medication",
      { blockedItems: rxValidation.blockedItems },
    );
  }

  const diagnosis = (input.diagnosis ?? "").trim();
  if (!diagnosis) {
    throw badRequest("Add a diagnosis before publishing the report.", "diagnosis_required");
  }

  return {
    annotatedPrescription: rxValidation.annotated,
    tpgWarnings: rxValidation.warnings,
  };
}

/** Recursive key-sorted canonical JSON serialization for deterministic SHA-256 sealing. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function sha256Canonical(payload: unknown): string {
  return crypto.createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

export function buildSignedReportPdfBuffer(params: {
  booking: Booking;
  doctor: Pick<User, "name" | "registrationNo" | "qualifications" | "councilName" | "specialization" | "hprId">;
  version: number;
  isAddendum?: boolean;
  addendumReason?: string | null;
  signedAt: string;
  contentSha256: string;
  soap: SoapNotes;
  diagnosis: string;
  icd10Codes: string[];
  summary: string;
  ecgRhythm?: string | null;
  ecgInterpretation?: string | null;
  stethInterpretation?: string | null;
  prescription: PrescriptionItem[];
  diagnosticOrders: DiagnosticOrder[];
  rnOrders: RnOrder[];
  advice: string[];
  followUp?: string | null;
  emergencyReferral: boolean;
}): Buffer {
  const nurse = populated(params.booking.nurse);
  const customer = populated(params.booking.customer);
  const addr = params.booking.address;
  const addressSummary = [addr.area, addr.city, addr.pincode].filter(Boolean).join(", ");

  return generateClinicalReportPdf({
    reportCode: params.booking.code,
    version: params.version,
    isAddendum: params.isAddendum,
    addendumReason: params.addendumReason,
    signedAt: params.signedAt,
    contentSha256: params.contentSha256,
    doctor: {
      name: params.doctor.name,
      qualifications: params.doctor.qualifications || "MBBS",
      registrationNo: params.doctor.registrationNo || "",
      councilName: params.doctor.councilName || "State Medical Council",
      specialization: params.doctor.specialization,
      hprId: params.doctor.hprId,
    },
    nurse: nurse ? { name: nurse.name, qualifications: nurse.qualifications } : null,
    patient: {
      name: params.booking.patient.name,
      age: params.booking.patient.age,
      gender: params.booking.patient.gender,
      relation: params.booking.patient.relation,
      phone: customer?.phone ?? null,
    },
    visit: {
      scheduledDate: params.booking.scheduledDate,
      slot: params.booking.slot,
      addressSummary,
      telemedConsentAt: params.booking.telemedConsent?.capturedAt ?? null,
    },
    vitals: params.booking.vitals ?? null,
    ecg: params.booking.ecg
      ? {
          heartRate: params.booking.ecg.heartRate,
          rhythm: params.ecgRhythm ?? params.booking.ecg.rhythm,
          interpretation: params.ecgInterpretation ?? params.booking.ecg.interpretation,
          capturedAt: params.booking.ecg.capturedAt,
        }
      : null,
    stethoscope: params.booking.stethoscope
      ? {
          heartRate: params.booking.stethoscope.heartRate,
          findings: params.booking.stethoscope.findings,
          doctorInterpretation: params.stethInterpretation,
        }
      : null,
    soap: params.soap,
    diagnosis: params.diagnosis,
    icd10Codes: params.icd10Codes,
    summary: params.summary,
    prescription: params.prescription,
    diagnosticOrders: params.diagnosticOrders,
    rnOrders: params.rnOrders,
    advice: params.advice,
    followUp: params.followUp,
    emergencyReferral: params.emergencyReferral,
  });
}

export type SignedClinicalReportResult = {
  clinicalReport: ClinicalReport;
  pdfFileId: string;
  contentSha256: string;
};
