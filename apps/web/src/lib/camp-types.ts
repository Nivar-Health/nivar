/**
 * Canonical shared TypeScript types, status machine constants, patient-safe copy,
 * QR payload encoder/decoder, and DTO contracts for Nivar Society Health Camps.
 *
 * ZERO-QXL BOUNDARY:
 * No patient-facing constant, description, or PatientCampRegistrationDto field
 * may EVER contain partner lab names, batch codes, or internal portal references.
 */

import type { Gender, ISODate, PrescriptionItem, Relation, SugarType } from "./types";

// ---------------------------------------------------------------------------
// Canonical Camp Registration Status State Machine (Locked Contract #8)
// ---------------------------------------------------------------------------
export const CAMP_REGISTRATION_STATUSES = [
  "confirmed",
  "checked_in",
  "vitals_done",
  "doctor_consulted",
  "blood_drawn",
  "samples_in_lab",
  "report_ready",
  "completed",
  "no_show",
  "cancelled",
] as const;

export type CampRegistrationStatus = (typeof CAMP_REGISTRATION_STATUSES)[number];

/** Ordered happy-path progression (excluding terminal `no_show` / `cancelled`). */
export const CAMP_STATUS_ORDER: readonly CampRegistrationStatus[] = [
  "confirmed",
  "checked_in",
  "vitals_done",
  "doctor_consulted",
  "blood_drawn",
  "samples_in_lab",
  "report_ready",
  "completed",
] as const;

export const CAMP_STATUS_LABELS: Record<CampRegistrationStatus, string> = {
  confirmed: "Confirmed",
  checked_in: "Checked In",
  vitals_done: "Vitals Recorded",
  doctor_consulted: "Doctor Consulted",
  blood_drawn: "Blood Drawn",
  samples_in_lab: "Samples Taken to Lab",
  report_ready: "Report Ready",
  completed: "Completed",
  no_show: "No-Show",
  cancelled: "Cancelled",
};

/** Strictly patient-safe lifecycle copy (ZERO internal lab/partner names). */
export const CAMP_STATUS_PATIENT_DESCRIPTIONS: Record<CampRegistrationStatus, string> = {
  confirmed: "Your slot is reserved. Show your Booking ID or QR pass at the Nivar camp desk when you arrive.",
  checked_in: "You are checked in at the Nivar camp desk. Please proceed for your free basic vitals screening.",
  vitals_done: "Your free vitals check is complete and saved to your Nivar Health Pass.",
  doctor_consulted: "Your free pre-test doctor consultation is complete. Proceed to the phlebotomy desk for sample collection.",
  blood_drawn: "Blood draw successful! Your report will be sent on WhatsApp and appear right here in your Nivar account within 12–24 hours.",
  samples_in_lab: "Your samples have been taken to our NABL-accredited partner lab for processing.",
  report_ready: "Your diagnostic report is ready to view and download securely right here.",
  completed: "Your camp screening and digital report are complete. Thank you for choosing Nivar Health.",
  no_show: "You missed your scheduled slot. Visit the Nivar canopy desk if you'd still like to be screened.",
  cancelled: "This camp registration was cancelled.",
};

export function isTerminalCampStatus(status: CampRegistrationStatus): boolean {
  return status === "completed" || status === "no_show" || status === "cancelled";
}

export function campStatusRank(status: CampRegistrationStatus): number {
  const idx = CAMP_STATUS_ORDER.indexOf(status);
  return idx === -1 ? -1 : idx;
}

// ---------------------------------------------------------------------------
// QR Verification Payload Contract: `NV-CAMP:<booking_code>:<pass_code_short>`
// ---------------------------------------------------------------------------
export const CAMP_QR_PREFIX = "NV-CAMP";

export interface ParsedCampQrPayload {
  bookingCode: string;
  passCodeShort: string | null;
}

/** Build the canonical QR string encoded on every Digital Camp Pass. */
export function formatCampQrPayload(bookingCode: string, passCodeShort: string): string {
  return `${CAMP_QR_PREFIX}:${bookingCode.trim().toUpperCase()}:${passCodeShort.trim().toUpperCase()}`;
}

/**
 * Parse a scanned QR payload OR a manually typed Booking ID (`NV-SS-0042`).
 * Returns null if the input does not look like a camp QR payload or Booking ID.
 */
export function parseCampQrPayload(raw: string): ParsedCampQrPayload | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;

  const qrMatch = /^NV-CAMP:([A-Z0-9-]+):([A-Z0-9]{4,12})$/i.exec(trimmed);
  if (qrMatch) {
    return {
      bookingCode: qrMatch[1].toUpperCase(),
      passCodeShort: qrMatch[2].toUpperCase(),
    };
  }

  const codeMatch = /^(NV-[A-Z0-9]{2,6}-\d{3,6})$/i.exec(trimmed);
  if (codeMatch) {
    return {
      bookingCode: codeMatch[1].toUpperCase(),
      passCodeShort: null,
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Catalog, Society, Camp & Slot DTOs
// ---------------------------------------------------------------------------
export type CampStatus = "draft" | "open" | "live" | "paused" | "completed" | "cancelled";
export type CampPricingStatus = "provisional" | "finalized" | "coming_soon";
export type CampFreeCbcMode = "capped_fcfs" | "unlimited";
export type CampCatalogItemType = "free_vital" | "free_lab" | "subsidized_test" | "subsidized_package";
export type CampItemAddedVia = "pre_reg" | "walk_in_desk" | "doctor_consult" | "desk_upsell";
export type CampFastingPlan = "fasting" | "after_breakfast" | "not_sure";
export type CampPaymentStatus = "not_required" | "pending" | "paid" | "partial" | "refunded" | "waived";
export type CampPaymentMethod = "upi" | "bank_transfer" | "cash" | "card" | "netbanking";
export const CAMP_PAYMENT_METHOD_LABELS: Record<CampPaymentMethod, string> = {
  upi: "UPI (Bank QR)",
  bank_transfer: "Bank Transfer (IMPS/NEFT)",
  cash: "Cash",
  card: "Card",
  netbanking: "Net Banking",
};
export type DynamicQrTargetType = "whatsapp" | "camp_registration" | "url";
export type CampLabBatchStatus = "open" | "dispatched" | "received_at_lab" | "reports_complete";
export type CampLabSampleStatus = "drawn" | "batched" | "dispatched" | "received_at_lab" | "report_uploaded" | "rejected_redraw";
export type CampDoctorReviewStatus = "pending" | "reviewed" | "follow_up_needed";
export type CampPrescriptionStage = "initial" | "post_test" | "follow_up" | "addendum";

export const CAMP_PRESCRIPTION_STAGE_LABELS: Record<CampPrescriptionStage, string> = {
  initial: "Initial Consultation Rx",
  post_test: "Post-Test Review Rx",
  follow_up: "Follow-Up Rx",
  addendum: "Clinical Addendum",
};

export interface CampTrustPillar {
  title: string;
  sub: string;
}

export interface CampPublicMetadata {
  fastingRequiredNote?: string;
  noFastingNote?: string;
  slotQueueNote?: string;
  trustPillars?: CampTrustPillar[];
}

export interface CampSocietyPublicDto {
  id: string;
  slug: string;
  code: string;
  name: string;
  locality: string;
  city: string;
  pincode: string;
  towers: string[];
}

export interface CampPublicDto {
  id: string;
  slug: string;
  bookingCodePrefix: string;
  title: string;
  subtitle: string;
  missionStatement: string;
  venue: string;
  campDate: string;
  dateTbd: boolean;
  startTime: string;
  endTime: string;
  slotIntervalMinutes: number;
  defaultSlotCapacity: number;
  freeCbcQuota: number;
  freeCbcClaimedCount: number;
  freeCbcRemaining: number;
  freeCbcMode: CampFreeCbcMode;
  oneFreeCbcPerPhone: boolean;
  allowMultiFamilyMembers: boolean;
  preTestConsultEnabled: boolean;
  preTestConsultLabel: string;
  pricingStatus: CampPricingStatus;
  pricingBannerNote: string;
  status: CampStatus;
  isFeaturedPilot: boolean;
  defaultMeetUrl?: string | null;
  defaultDoctorId?: string | null;
  publicMetadata: CampPublicMetadata;
  society: CampSocietyPublicDto;
  totalSlots?: number;
  availableSlots?: number;
}

export interface CampSlotDto {
  id: string;
  campId: string;
  slotDate: string;
  startTime: string;
  endTime: string;
  label: string;
  capacity: number;
  bookedCount: number;
  remaining: number;
  isFull: boolean;
  isActive: boolean;
}

/** Public / patient-visible catalog item — ZERO partner lab fields. */
export interface CampCatalogItemDto {
  id: string;
  campId: string;
  code: string;
  itemType: CampCatalogItemType;
  name: string;
  subtitle: string;
  description: string;
  includedTests: string[];
  requiresFasting: boolean;
  fastingHours: number | null;
  campPrice: number;
  mrpPrice: number;
  savings: number;
  isFree: boolean;
  isFeatured: boolean;
  badgeText: string | null;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
}

/** Admin-only catalog item enriched with internal QXL lab mapping & COGS. */
export interface AdminCampCatalogItemDto extends CampCatalogItemDto {
  labMapping: {
    labPartner: string;
    qxlTestCode: string;
    qxlTestName: string;
    sampleTubeTypes: string[];
    partnerCostPrice: number;
    internalNotes: string;
  } | null;
}

// ---------------------------------------------------------------------------
// Registration, Vitals, Consultation & Report DTOs
// ---------------------------------------------------------------------------
export interface CampTimelineEntry {
  status: CampRegistrationStatus;
  at: ISODate;
  by: string;
  note: string;
}

export interface CampRegistrationItemDto {
  id: string;
  catalogItemId: string;
  code: string;
  name: string;
  itemType: CampCatalogItemType;
  unitPrice: number;
  customUnitPrice: number | null;
  mrp: number;
  addedVia: CampItemAddedVia;
  createdAt: ISODate;
}

export type CampBpRiskBucket = "normal" | "elevated" | "stage1" | "stage2" | "crisis";
export type CampSugarRiskBucket = "low" | "normal" | "prediabetic" | "elevated" | "diabetic_range" | "critical";
export type CampSpo2RiskBucket = "normal" | "borderline" | "hypoxic";
export type CampBmiRiskBucket = "underweight" | "normal" | "overweight" | "obese";

export interface CampBmiResult {
  bmi: number;
  bucket: CampBmiRiskBucket;
  label: string;
}

export const CAMP_BMI_LABELS: Record<CampBmiRiskBucket, string> = {
  underweight: "Underweight",
  normal: "Normal",
  overweight: "Overweight",
  obese: "Obese",
};

/**
 * Computes BMI (rounded to 1 decimal, matching Postgres `camp_vitals.bmi`) and classifies
 * using South Asian / Indian clinical consensus cutoffs (ICMR / WHO Asia-Pacific):
 *   < 18.5  -> Underweight
 *   18.5–22.9 -> Normal
 *   23.0–24.9 -> Overweight
 *   >= 25.0   -> Obese
 */
export function computeBmiAndCategory(
  weightKg: number | null | undefined,
  heightCm: number | null | undefined,
): CampBmiResult | null {
  if (
    weightKg == null ||
    heightCm == null ||
    !Number.isFinite(weightKg) ||
    !Number.isFinite(heightCm) ||
    weightKg <= 0 ||
    heightCm <= 0
  ) {
    return null;
  }
  const heightM = heightCm / 100;
  const bmi = Math.round((weightKg / (heightM * heightM)) * 10) / 10;
  if (!Number.isFinite(bmi) || bmi <= 0) return null;

  let bucket: CampBmiRiskBucket;
  if (bmi < 18.5) bucket = "underweight";
  else if (bmi < 23.0) bucket = "normal";
  else if (bmi < 25.0) bucket = "overweight";
  else bucket = "obese";

  return { bmi, bucket, label: CAMP_BMI_LABELS[bucket] };
}

function normalizeClinicalTestToken(raw: string): string {
  const s = (raw || "")
    .toLowerCase()
    .replace(/\(free\)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!s) return "";
  if (s.includes("hba1c") || s.includes("glycated")) return "hba1c";
  if (s.includes("lipid") || s.includes("cholesterol")) return "lipid";
  if (s === "fbs" || s.includes("fasting blood sugar") || s.includes("fasting glucose") || s.includes(" fbs")) {
    return "fbs";
  }
  if (s === "lft" || s.includes("liver function") || s.includes(" lft")) return "lft";
  if (s === "kft" || s.includes("kidney function") || s.includes(" kft") || s.includes("renal")) return "kft";
  if (s.includes("thyroid") || s === "tft" || s.includes("t3 t4 tsh")) return "thyroid";
  if (s.includes("vitamin d") || s.includes("vit d") || s.includes("25 oh")) return "vit_d";
  if (s.includes("vitamin b12") || s.includes("vit b12") || s === "b12" || s.endsWith(" b12")) return "vit_b12";
  if (s.includes("iron profile") || s.includes("iron studies") || s === "iron") return "iron";
  if (s.includes("uric acid")) return "uric_acid";
  if (s === "cbc" || s.includes("complete blood count")) return "cbc";
  return s;
}

/**
 * Detects individual subsidized tests already covered by any selected subsidized package so
 * residents and staff never double-select or double-pay.
 *
 * Returns a map of `individualItem.code -> coveringPackage.name`.
 */
export function findOverlappingCatalogTestCodes(
  selectedCatalogIds: readonly string[],
  catalog: readonly Pick<CampCatalogItemDto, "id" | "code" | "name" | "itemType" | "includedTests">[],
): Record<string, string> {
  if (!selectedCatalogIds.length || !catalog.length) return {};
  const selectedSet = new Set(selectedCatalogIds);
  const selectedPackages = catalog.filter(
    (item) => item.itemType === "subsidized_package" && (selectedSet.has(item.id) || selectedSet.has(item.code)),
  );
  if (selectedPackages.length === 0) return {};

  const coveredTokenToPkgName = new Map<string, string>();
  for (const pkg of selectedPackages) {
    for (const included of pkg.includedTests ?? []) {
      const token = normalizeClinicalTestToken(included);
      if (token && !coveredTokenToPkgName.has(token)) {
        coveredTokenToPkgName.set(token, pkg.name);
      }
    }
  }

  const overlaps: Record<string, string> = {};
  for (const item of catalog) {
    if (item.itemType !== "subsidized_test") continue;
    const nameToken = normalizeClinicalTestToken(item.name);
    const codeToken = normalizeClinicalTestToken(item.code.replace(/^TEST_/i, ""));
    const coveringPkg = coveredTokenToPkgName.get(nameToken) ?? coveredTokenToPkgName.get(codeToken);
    if (coveringPkg) {
      overlaps[item.code] = coveringPkg;
    }
  }

  return overlaps;
}

export interface CampVitalsDto {
  id: string;
  registrationId: string;
  spo2: number | null;
  weightKg: number | null;
  heightCm: number | null;
  bmi: number | null;
  bmiRiskBucket: CampBmiRiskBucket | null;
  bpSystolic: number | null;
  bpDiastolic: number | null;
  heartRateBpm: number | null;
  temperatureF: number | null;
  sugarMgDl: number | null;
  sugarType: SugarType | null;
  bpRiskBucket: CampBpRiskBucket | null;
  sugarRiskBucket: CampSugarRiskBucket | null;
  spo2RiskBucket: CampSpo2RiskBucket | null;
  hasRedFlag: boolean;
  redFlagCodes: string[];
  nurseNotes: string;
  recordedAt: ISODate;
}

export interface CampConsultationDto {
  id: string;
  registrationId: string;
  doctorName: string;
  consultTiming: "pre_test" | "post_test" | "both";
  chiefComplaints: string;
  clinicalSummary: string;
  fastingGuidanceNote: string;
  recommendedCatalogItemIds: string[];
  followUpRecommended: boolean;
  followUpNote: string | null;
  consultedAt: ISODate;
}

/** Patient-safe report metadata (NEVER contains internal storage paths or QXL filenames). */
export interface CampReportPublicDto {
  id: string;
  registrationId: string;
  version: number;
  displayFilename: string;
  mimeType: string;
  sizeBytes: number;
  doctorReviewStatus: CampDoctorReviewStatus;
  doctorReviewNote: string | null;
  uploadedAt: ISODate;
  firstViewedAt: ISODate | null;
  viewCount: number;
  downloadUrl: string;
}

/** Patient-safe separately uploaded ECG strip/report metadata (PDF or image). */
export interface CampEcgUploadDto {
  id: string;
  registrationId: string;
  version: number;
  displayFilename: string;
  mimeType: string;
  sizeBytes: number;
  heartRateBpm: number | null;
  rhythmNote: string;
  adminNotes: string;
  uploadedAt: ISODate;
  downloadUrl: string;
}

/** Signed or draft digital prescription issued during or after a health camp Google Meet consult. */
export interface CampPrescriptionDto {
  id: string;
  registrationId: string;
  campId: string;
  version: number;
  rxStage: CampPrescriptionStage;
  parentPrescriptionId: string | null;
  status: "draft" | "signed";
  meetUrl: string | null;
  chiefComplaints: string;
  clinicalFindings: string;
  diagnosisText: string;
  icd10Codes: string[];
  medications: PrescriptionItem[];
  recommendedTests: string[];
  recommendedCatalogItemIds: string[];
  advice: string[];
  followUpText: string | null;
  followUpNeeded: boolean;
  emergencyReferral: boolean;
  notesForPatient: string;
  doctorId: string | null;
  doctorName: string;
  doctorRegNo: string | null;
  doctorQualification: string | null;
  doctorCouncil: string | null;
  contentSha256: string | null;
  pdfDownloadUrl: string | null;
  signedAt: ISODate | null;
  createdAt: ISODate;
}

/**
 * Strictly allowlisted patient-facing Camp Registration / Digital Pass DTO.
 * NEVER includes QXL codes, lab batch IDs, courier info, or staff-only metadata.
 */
export interface PatientCampRegistrationDto {
  id: string;
  campId: string;
  campSlug: string;
  campTitle: string;
  societyName: string;
  venue: string;
  campDate: string;
  dateTbd: boolean;
  bookingCode: string;
  customerCode: string;
  passCodeShort: string;
  qrPayload: string;
  status: CampRegistrationStatus;
  statusLabel: string;
  statusDescription: string;
  patientName: string;
  patientAge: number;
  patientGender: Gender;
  familyMemberRelation: Relation;
  phone: string;
  email: string | null;
  towerBlock: string;
  flatNumber: string;
  isWalkIn: boolean;
  bookedSlot: {
    id: string;
    label: string;
    slotDate: string;
    startTime: string;
    endTime: string;
  } | null;
  includesFreeVitals: boolean;
  includesFreeCbc: boolean;
  freeCbcGranted: boolean;
  freeCbcQueueNumber: number | null;
  isVitalsOnly: boolean;
  wantsPreTestDoctorConsult: boolean;
  fastingPlan: CampFastingPlan;
  wantsHomeVisitLaunchNotify: boolean;
  initialAmount: number;
  addonAmount: number;
  originalTotalAmount: number;
  priceOverrideAmount: number | null;
  priceOverrideReason: string;
  totalAmount: number;
  paidAmount: number;
  balanceDue: number;
  paymentStatus: CampPaymentStatus;
  paymentMethod: CampPaymentMethod | null;
  bankReceivedVerified: boolean;
  paidAt: ISODate | null;
  actualCheckinAt: ISODate | null;
  vitalsRecordedAt: ISODate | null;
  consultCompletedAt: ISODate | null;
  bloodDrawnAt: ISODate | null;
  labDispatchedAt: ISODate | null;
  reportUploadedAt: ISODate | null;
  reportViewedAt: ISODate | null;
  timeline: CampTimelineEntry[];
  items: CampRegistrationItemDto[];
  vitals: CampVitalsDto | null;
  consultation: CampConsultationDto | null;
  latestReport: CampReportPublicDto | null;
  latestEcg?: CampEcgUploadDto | null;
  prescriptions?: CampPrescriptionDto[];
  assignedDoctorId?: string | null;
  assignedDoctorName?: string | null;
  consultMeetUrl?: string | null;
  createdAt: ISODate;
}

/** Admin-only internal lab sample & batch types (NEVER imported into patient routes/components). */
export interface AdminCampLabSampleDto {
  id: string;
  registrationId: string;
  campId: string;
  batchId: string | null;
  batchCode: string | null;
  tubeId: string;
  tubeTypes: string[];
  qxlOrderRef: string | null;
  qxlTestCodes: string[];
  labPartner: string;
  sampleStatus: CampLabSampleStatus;
  drawnAt: ISODate;
  dispatchedAt: ISODate | null;
  reportUploadedAt: ISODate | null;
  internalNotes: string;
}

export interface AdminCampLabBatchDto {
  id: string;
  campId: string;
  batchCode: string;
  batchNumber: number;
  labPartner: string;
  pickupWindowLabel: string;
  scheduledPickupAt: ISODate | null;
  dispatchedAt: ISODate | null;
  receivedAtLabAt: ISODate | null;
  courierName: string | null;
  courierPhone: string | null;
  partnerManifestRef: string | null;
  sampleCount: number;
  status: CampLabBatchStatus;
  internalNotes: string;
  createdAt: ISODate;
}

/** Admin desk view of a camp registration (adds operational variance, source & QXL sample linkage). */
export interface AdminCampRegistrationDto extends PatientCampRegistrationDto {
  accountUserId: string | null;
  patientId: string | null;
  source: string;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  homeVisitInterests: string[];
  whatsappOptIn: boolean;
  emailOptIn: boolean;
  earlyArrivalOverride: boolean;
  arrivalVarianceMin: number | null;
  bookedSlotStartAt: ISODate | null;
  bankVerifiedAt: ISODate | null;
  bankReferenceUtr: string | null;
  paymentPayerName: string | null;
  paymentNotes: string;
  labSample: AdminCampLabSampleDto | null;
  version: number;
}

// ---------------------------------------------------------------------------
// Bank Payment Reconciliation & Dynamic Banner QR DTOs (Phase 5)
// ---------------------------------------------------------------------------
export interface CampPaymentReconciliationSummaryDto {
  totalBilled: number;
  totalCollected: number;
  bankVerifiedAmount: number;
  bankVerifiedCount: number;
  paidAwaitingBankAmount: number;
  paidAwaitingBankCount: number;
  unpaidAmount: number;
  unpaidCount: number;
  waivedCount: number;
  byMethod: Record<CampPaymentMethod, { count: number; amount: number; verifiedAmount: number }>;
}

export interface DynamicQrLinkDto {
  id: string;
  slug: string;
  title: string;
  description: string;
  campId: string | null;
  campSlug: string | null;
  campTitle: string | null;
  placement: string;
  targetType: DynamicQrTargetType;
  whatsappPhone: string | null;
  whatsappMessage: string;
  destinationUrl: string | null;
  resolvedDestination: string;
  isActive: boolean;
  totalScans: number;
  botScans: number;
  todayScans?: number;
  uniqueVisitors?: number;
  lastScannedAt: ISODate | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface DynamicQrAnalyticsDto {
  totalHumanScans: number;
  uniqueVisitors: number;
  todayScans: number;
  botScans: number;
  lastScannedAt: ISODate | null;
  byDay: Array<{ day: string; scans: number; uniqueVisitors: number }>;
  byHourToday: Array<{ hour: string; scans: number }>;
  byDevice: Array<{ device: string; scans: number }>;
  byOs: Array<{ os: string; scans: number }>;
  recentScans: Array<{
    id: string;
    scannedAt: ISODate;
    resolvedTargetType: string;
    deviceType: string;
    osFamily: string;
    refererHost: string | null;
    utmSource: string | null;
    utmCampaign: string | null;
  }>;
}

export interface ValidateSafeQrDestinationInput {
  targetType: DynamicQrTargetType;
  whatsappPhone?: string | null;
  whatsappMessage?: string | null;
  destinationUrl?: string | null;
  campSlug?: string | null;
  slug?: string | null;
  siteOrigin?: string | null;
}

export type ValidateSafeQrDestinationResult =
  | { ok: true; resolvedUrl: string; normalizedPhone?: string }
  | { ok: false; error: string };

const CTRL_CHARS_RE = /[\r\n\u0000-\u001f\u007f]/;
const SLUG_SAFE_RE = /^[a-z0-9][a-z0-9-]{1,64}$/;

/**
 * Pure security validator for Dynamic Banner QR destinations.
 * Strictly blocks XSS / open-redirect payloads (`javascript:`, `data:`, `vbscript:`,
 * non-localhost `http://`, protocol-relative `//`, backslash tricks, CRLF/control chars,
 * embedded URL credentials) and normalizes 10-digit Indian WhatsApp mobile numbers.
 */
export function validateSafeQrDestination(
  input: ValidateSafeQrDestinationInput,
): ValidateSafeQrDestinationResult {
  if (input.targetType === "whatsapp") {
    const rawPhone = String(input.whatsappPhone ?? "");
    if (CTRL_CHARS_RE.test(rawPhone)) {
      return { ok: false, error: "WhatsApp number contains invalid characters." };
    }
    let digits = rawPhone.replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
    if (!/^[6-9][0-9]{9}$/.test(digits)) {
      return { ok: false, error: "Enter a valid 10-digit Indian WhatsApp mobile number." };
    }

    const msgRaw = String(input.whatsappMessage ?? "");
    if (/[\r\u0000-\u0008\u000b-\u001f\u007f]/.test(msgRaw)) {
      return { ok: false, error: "WhatsApp message contains invalid control characters." };
    }
    const msg = msgRaw.trim();
    if (msg.length > 1000) {
      return { ok: false, error: "WhatsApp message must be 1000 characters or fewer." };
    }
    const resolvedUrl = msg
      ? `https://wa.me/91${digits}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/91${digits}`;
    return { ok: true, resolvedUrl, normalizedPhone: digits };
  }

  if (input.targetType === "camp_registration") {
    const rawCampSlug = String(input.campSlug || "salarpuria-sanctity").trim().toLowerCase();
    if (CTRL_CHARS_RE.test(rawCampSlug) || !SLUG_SAFE_RE.test(rawCampSlug)) {
      return { ok: false, error: "Invalid camp slug for QR destination." };
    }
    const rawQrSlug = input.slug ? String(input.slug).trim().toLowerCase() : "";
    const srcQuery = rawQrSlug && SLUG_SAFE_RE.test(rawQrSlug) ? `?src=qr_${rawQrSlug}` : "";
    const relativePath = `/camp/${rawCampSlug}${srcQuery}`;
    if (input.siteOrigin) {
      const originTrim = input.siteOrigin.trim().replace(/\/+$/, "");
      if (CTRL_CHARS_RE.test(originTrim)) {
        return { ok: false, error: "Invalid site origin." };
      }
      try {
        const parsedOrigin = new URL(originTrim);
        const isAllowedOrigin =
          parsedOrigin.protocol === "https:" ||
          (parsedOrigin.protocol === "http:" &&
            (parsedOrigin.hostname === "localhost" || parsedOrigin.hostname === "127.0.0.1"));
        if (!isAllowedOrigin) {
          return { ok: false, error: "Site origin must use HTTPS." };
        }
        return { ok: true, resolvedUrl: `${parsedOrigin.origin}${relativePath}` };
      } catch {
        return { ok: false, error: "Invalid site origin." };
      }
    }
    return { ok: true, resolvedUrl: relativePath };
  }

  // targetType === "url"
  const rawUrl = String(input.destinationUrl ?? "").trim();
  if (!rawUrl) {
    return { ok: false, error: "Destination URL is required." };
  }
  if (CTRL_CHARS_RE.test(rawUrl)) {
    return { ok: false, error: "Destination URL cannot contain line breaks or control characters." };
  }
  if (rawUrl.startsWith("//") || rawUrl.includes("\\")) {
    return { ok: false, error: "Protocol-relative or backslash URLs are not allowed." };
  }

  // Allow safe internal relative paths like `/camp/salarpuria-sanctity`
  if (rawUrl.startsWith("/")) {
    try {
      const probe = new URL(rawUrl, "https://www.nivarhealth.com");
      if (probe.origin !== "https://www.nivarhealth.com" || probe.username || probe.password) {
        return { ok: false, error: "Invalid relative destination path." };
      }
      return { ok: true, resolvedUrl: rawUrl };
    } catch {
      return { ok: false, error: "Invalid relative destination path." };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Enter a valid https:// URL or relative path starting with /." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Destination URLs cannot include embedded credentials." };
  }

  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (parsed.protocol !== "https:" && !isLocalHttp) {
    return {
      ok: false,
      error: "Only secure https:// URLs (or relative paths starting with /) are permitted.",
    };
  }

  return { ok: true, resolvedUrl: parsed.toString() };
}

// ---------------------------------------------------------------------------
// Admin WhatsApp Inbox DTOs
// ---------------------------------------------------------------------------
export interface AdminWhatsAppThreadDto {
  phone: string;
  displayName: string;
  customerCode: string | null;
  profileId: string | null;
  messageCount: number;
  unreadCount: number;
  lastMessageAt: ISODate;
  lastInboundAt: ISODate | null;
  within24hWindow: boolean;
  lastDirection: "inbound" | "outbound";
  lastStatus: string;
  lastMessageType: string;
  lastTemplateName: string | null;
  lastPreview: string;
  campRegistration: {
    id: string;
    campId: string;
    bookingCode: string;
    status: CampRegistrationStatus;
    towerBlock: string;
    flatNumber: string;
  } | null;
}

export interface AdminWhatsAppMessageDto {
  id: string;
  direction: "inbound" | "outbound";
  waMessageId: string | null;
  phone: string;
  messageType:
    | "text"
    | "template"
    | "document"
    | "image"
    | "audio"
    | "video"
    | "location"
    | "interactive"
    | "button"
    | "system"
    | "unknown";
  templateName: string | null;
  bodyText: string;
  bodyPreview: string;
  provider: string;
  status: string;
  mediaFilename: string | null;
  mediaMimeType: string | null;
  sentByAdminId: string | null;
  readByAdminAt: ISODate | null;
  campId: string | null;
  campRegistrationId: string | null;
  createdAt: ISODate;
}

// ---------------------------------------------------------------------------
// Camp Analytics Summary DTO (mirrors public.camp_analytics_summary RPC JSON)
// ---------------------------------------------------------------------------
export interface CampAnalyticsSummaryDto {
  camp: {
    id: string;
    slug: string;
    title: string;
    societyName: string;
    campDate: string;
    status: CampStatus;
  };
  quotaBurn: {
    quota: number;
    claimed: number;
    remaining: number;
    pctUsed: number;
    hourlySeries: Array<{
      hour: string;
      claimed: number;
      registrations: number;
      cumulativeClaimed: number;
    }>;
  };
  funnel: {
    totalRegistered: number;
    preRegistered: number;
    walkIns: number;
    checkedIn: number;
    vitalsDone: number;
    doctorConsultRequested: number;
    doctorConsulted: number;
    bloodDrawn: number;
    samplesInLab: number;
    reportReady: number;
    reportViewed: number;
    completed: number;
    noShow: number;
    cancelled: number;
  };
  slots: Array<{
    slotId: string;
    slotDate: string;
    label: string;
    capacity: number;
    booked: number;
    checkedIn: number;
    noShow: number;
    utilizationPct: number;
  }>;
  arrivalVariance: {
    sampleCount: number;
    earlyGt15Min: number;
    onTimeWithin15Min: number;
    lateGt15Min: number;
    earlyOverrideCount: number;
    avgVarianceMin: number | null;
  };
  consultLift: {
    optInCount: number;
    optInRatePct: number;
    consultedCount: number;
    withConsult: {
      count: number;
      paidCount: number;
      totalRevenue: number;
      addonRevenue: number;
      addonConversionPct: number;
      avgOrderValue: number;
    };
    withoutConsult: {
      count: number;
      paidCount: number;
      totalRevenue: number;
      addonConversionPct: number;
      avgOrderValue: number;
    };
    aovLiftAmount: number;
  };
  packageMix: {
    totalGrossRevenue: number;
    totalCollectedRevenue: number;
    pendingCollection: number;
    paidOrderCount: number;
    avgPaidTicket: number;
    upiCount: number;
    cashCount: number;
    priceOverridesCount?: number;
    totalDiscountGranted?: number;
    items: Array<{
      catalogItemId: string;
      code: string;
      name: string;
      itemType: CampCatalogItemType;
      units: number;
      preRegUnits: number;
      consultAddonUnits: number;
      deskUnits: number;
      grossRevenue: number;
      partnerCogs: number;
      netMargin: number;
    }>;
  };
  towerPenetration: {
    totalUnits: number | null;
    uniqueFlatsRegistered: number;
    penetrationPct: number | null;
    byTower: Array<{
      tower: string;
      registrations: number;
      uniqueFlats: number;
      checkedIn: number;
      revenue: number;
      rwaSafe: boolean;
    }>;
  };
  sourceAttribution: Array<{
    channel: string;
    registrations: number;
    checkedIn: number;
    showUpRatePct: number;
    revenue: number;
    avgOrderValue: number;
  }>;
  labTat: {
    batchCount: number;
    pendingPickupCount: number;
    awaitingReportCount: number;
    medianDrawToDispatchMin: number | null;
    p90DrawToDispatchMin: number | null;
    medianDispatchToReportHours: number | null;
    medianDrawToReportHours: number | null;
    p90DrawToReportHours: number | null;
    sla24hBreachCount: number;
  };
  healthVitals: {
    screenedCount: number;
    vitalsOnlyCount?: number;
    redFlagsTriaged: number;
    avgBpSystolic: number | null;
    avgBpDiastolic: number | null;
    avgSpo2: number | null;
    bpBuckets: {
      normal: number;
      elevated: number;
      stage1: number;
      stage2: number;
      crisis: number;
    };
    sugarBuckets: {
      low: number;
      normal: number;
      prediabetic: number;
      elevated: number;
      diabeticRange: number;
      critical: number;
    };
    spo2Buckets: {
      normal: number;
      borderline: number;
      hypoxic: number;
    };
    bmiBuckets?: {
      underweight: number;
      normal: number;
      overweight: number;
      obese: number;
    };
  };
  comms: {
    emailSent: number;
    emailFailed: number;
    whatsappSent: number;
    whatsappDelivered: number;
    whatsappRead: number;
    whatsappFailed: number;
    whatsappInboundMessages: number;
    whatsappUniqueRepliers: number;
    whatsappUnreadInbound: number;
    whatsappResponseRatePct: number;
  };
  waitlistDemand: {
    interestedCount: number;
    interestedPct: number;
    syncedLeadCount: number;
    byInterest: Array<{ interest: string; count: number }>;
  };
}
