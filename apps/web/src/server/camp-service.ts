import "server-only";
import crypto from "node:crypto";
import {
  CAMP_STATUS_LABELS,
  CAMP_STATUS_PATIENT_DESCRIPTIONS,
  computeBmiAndCategory,
  findOverlappingCatalogTestCodes,
  formatCampQrPayload,
  type AdminCampCatalogItemDto,
  type AdminCampLabBatchDto,
  type AdminCampLabSampleDto,
  type AdminCampRegistrationDto,
  type CampBmiRiskBucket,
  type CampBpRiskBucket,
  type CampCatalogItemDto,
  type CampCatalogItemType,
  type CampConsultationDto,
  type CampDoctorReviewStatus,
  type CampEcgUploadDto,
  type CampFastingPlan,
  type CampFreeCbcMode,
  type CampItemAddedVia,
  type CampLabBatchStatus,
  type CampLabSampleStatus,
  type CampPaymentMethod,
  type CampPaymentStatus,
  type CampPrescriptionDto,
  type CampPrescriptionStage,
  type CampPricingStatus,
  type CampPublicDto,
  type CampPublicMetadata,
  type CampRegistrationItemDto,
  type CampRegistrationStatus,
  type CampReportPublicDto,
  type CampSlotDto,
  type CampSpo2RiskBucket,
  type CampStatus,
  type CampSugarRiskBucket,
  type CampTimelineEntry,
  type CampVitalsDto,
  type PatientCampRegistrationDto,
} from "@/lib/camp-types";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import type { Gender, PrescriptionItem, Relation, SugarType, Vitals } from "@/lib/types";
import { badRequest, conflict, notFound, type HttpError } from "./errors";
import { supabaseAdmin } from "./supabase";
import { normalizePhone } from "./validate";

// ---------------------------------------------------------------------------
// Core Primitives
// ---------------------------------------------------------------------------

/** Normalize any Indian mobile number input to strict 10-digit form (`6-9XXXXXXXXX`), or null. */
export function normalizePhone10(input: unknown): string | null {
  return normalizePhone(input);
}

const PASS_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // Ambiguity-free (no 0/O/1/I)

/** Generate a 6-character uppercase ambiguity-free short pass verification code. */
export function generatePassCodeShort(length = 6): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += PASS_ALPHABET[bytes[i] % PASS_ALPHABET.length];
  }
  return out;
}

/** SHA-256 hex digest for verification tokens and share links. */
export function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

/** Scrub any accidental internal lab partner mention from patient-visible text (defense in depth). */
function sanitizePatientText(text: string | null | undefined): string {
  if (!text) return "";
  return text.replace(/\bqxl\b/gi, "NABL partner lab");
}

/** Validate a Google Meet / live consultation HTTPS URL (rejects non-HTTPS, credentials, or control chars). */
export function validateSafeMeetUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  if (/[\r\n\u0000-\u001f\u007f]/.test(trimmed)) {
    throw badRequest("Google Meet link contains invalid characters.", "invalid_meet_url");
  }
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw badRequest("Enter a valid Google Meet link (e.g. https://meet.google.com/abc-defg-hij).", "invalid_meet_url");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw badRequest("Consultation link must be a valid https:// URL.", "invalid_meet_url");
  }
  return parsed.toString();
}

// ---------------------------------------------------------------------------
// Database Row Shapes (snake_case)
// ---------------------------------------------------------------------------
export interface CampSocietyRow {
  id: string;
  slug: string;
  code: string;
  name: string;
  locality: string;
  city: string;
  pincode: string;
  towers: string[] | null;
  total_units?: number | null;
}

export interface CampRow {
  id: string;
  society_id: string;
  slug: string;
  booking_code_prefix: string;
  title: string;
  subtitle: string;
  mission_statement: string;
  venue: string;
  camp_date: string;
  date_tbd: boolean;
  start_time: string;
  end_time: string;
  slot_interval_minutes: number;
  default_slot_capacity: number;
  free_cbc_quota: number;
  free_cbc_claimed_count: number;
  free_cbc_mode?: CampFreeCbcMode;
  one_free_cbc_per_phone: boolean;
  allow_multi_family_members: boolean;
  pre_test_consult_enabled: boolean;
  pre_test_consult_label: string;
  pricing_status: CampPricingStatus;
  pricing_banner_note: string;
  status: CampStatus;
  is_featured_pilot: boolean;
  default_meet_url?: string | null;
  default_doctor_id?: string | null;
  public_metadata: CampPublicMetadata | null;
}

export interface CampSlotRow {
  id: string;
  camp_id: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  label: string;
  capacity: number;
  booked_count: number;
  is_active: boolean;
}

export interface CampCatalogItemRow {
  id: string;
  camp_id: string;
  code: string;
  item_type: CampCatalogItemType;
  name: string;
  subtitle: string;
  description: string;
  included_tests: string[] | null;
  requires_fasting: boolean;
  fasting_hours: number | null;
  camp_price: number;
  mrp_price: number;
  is_free: boolean;
  is_featured: boolean;
  badge_text: string | null;
  icon: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface CampCatalogLabMappingRow {
  catalog_item_id: string;
  lab_partner: string;
  qxl_test_code: string;
  qxl_test_name: string;
  sample_tube_types: string[] | null;
  partner_cost_price: number;
  internal_notes: string;
}

export interface CampRegistrationRow {
  id: string;
  camp_id: string;
  booked_slot_id: string | null;
  booking_code: string;
  customer_code: string;
  pass_code_short: string;
  account_user_id: string | null;
  patient_id: string | null;
  family_member_relation: Relation;
  phone: string;
  patient_name: string;
  patient_age: number;
  patient_gender: Gender;
  email: string | null;
  tower_block: string;
  flat_number: string;
  is_walk_in: boolean;
  includes_free_vitals: boolean;
  includes_free_cbc: boolean;
  free_cbc_granted: boolean;
  free_cbc_queue_number: number | null;
  wants_pre_test_doctor_consult: boolean;
  fasting_plan: CampFastingPlan;
  source: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  wants_home_visit_launch_notify: boolean;
  home_visit_interests: string[] | null;
  whatsapp_opt_in: boolean;
  email_opt_in: boolean;
  initial_amount: number;
  addon_amount: number;
  original_total_amount?: number;
  price_override_amount?: number | null;
  price_override_reason?: string | null;
  price_overridden_by?: string | null;
  price_overridden_at?: string | null;
  total_amount: number;
  paid_amount: number;
  payment_status: CampPaymentStatus;
  payment_method: CampPaymentMethod | null;
  payment_reference?: string | null;
  bank_received_verified?: boolean;
  bank_verified_at?: string | null;
  bank_verified_by?: string | null;
  bank_reference_utr?: string | null;
  payment_payer_name?: string | null;
  payment_notes?: string | null;
  payment_collected_by?: string | null;
  paid_at: string | null;
  status: CampRegistrationStatus;
  booked_slot_start_at: string | null;
  actual_checkin_at: string | null;
  checked_in_by?: string | null;
  early_arrival_override: boolean;
  arrival_variance_min: number | null;
  vitals_recorded_at: string | null;
  consult_completed_at: string | null;
  blood_drawn_at: string | null;
  lab_dispatched_at: string | null;
  report_uploaded_at: string | null;
  report_viewed_at: string | null;
  assigned_doctor_id?: string | null;
  assigned_doctor_at?: string | null;
  assigned_doctor_by?: string | null;
  consult_meet_url?: string | null;
  timeline: CampTimelineEntry[] | null;
  version: number;
  created_at: string;
}

export interface CampRegistrationItemRow {
  id: string;
  catalog_item_id: string;
  item_code_snapshot: string;
  item_name_snapshot: string;
  item_type_snapshot: CampCatalogItemType;
  unit_price_snapshot: number;
  custom_unit_price?: number | null;
  mrp_snapshot: number;
  added_via: CampItemAddedVia;
  created_at: string;
}

export interface CampVitalsRow {
  id: string;
  registration_id: string;
  spo2: number | null;
  weight_kg: number | string | null;
  height_cm: number | string | null;
  bmi?: number | string | null;
  bmi_risk_bucket?: CampBmiRiskBucket | null;
  bp_systolic: number | null;
  bp_diastolic: number | null;
  heart_rate_bpm: number | null;
  temperature_f: number | string | null;
  sugar_mg_dl: number | null;
  sugar_type: SugarType | null;
  bp_risk_bucket: CampBpRiskBucket | null;
  sugar_risk_bucket: CampSugarRiskBucket | null;
  spo2_risk_bucket: CampSpo2RiskBucket | null;
  has_red_flag: boolean;
  red_flag_codes: string[] | null;
  nurse_notes: string;
  recorded_at: string;
}

export interface CampConsultationRow {
  id: string;
  registration_id: string;
  doctor_name_snapshot: string;
  consult_timing: "pre_test" | "post_test" | "both";
  chief_complaints: string;
  clinical_summary: string;
  fasting_guidance_note: string;
  recommended_catalog_item_ids: string[] | null;
  follow_up_recommended: boolean;
  follow_up_note: string | null;
  consulted_at: string;
}

export interface CampReportRow {
  id: string;
  registration_id: string;
  version: number;
  display_filename: string;
  mime_type: string;
  size_bytes: number;
  doctor_review_status: CampDoctorReviewStatus;
  doctor_review_note: string | null;
  uploaded_at: string;
  first_viewed_at: string | null;
  view_count: number;
}

export interface CampEcgUploadRow {
  id: string;
  registration_id: string;
  camp_id: string;
  version: number;
  display_filename: string;
  mime_type: string;
  size_bytes: number;
  heart_rate_bpm: number | null;
  rhythm_note: string;
  admin_notes: string;
  uploaded_at: string;
}

export interface CampPrescriptionRow {
  id: string;
  registration_id: string;
  camp_id: string;
  version: number;
  rx_stage: CampPrescriptionStage;
  parent_prescription_id: string | null;
  status: "draft" | "signed";
  meet_url: string | null;
  chief_complaints: string;
  clinical_findings: string;
  diagnosis_text: string;
  icd10_codes: string[] | null;
  medications: PrescriptionItem[] | null;
  recommended_tests: string[] | null;
  recommended_catalog_item_ids: string[] | null;
  advice: string[] | null;
  follow_up_text: string | null;
  follow_up_needed: boolean;
  emergency_referral: boolean;
  notes_for_patient: string;
  doctor_id: string | null;
  doctor_name_snapshot: string;
  doctor_reg_no_snapshot: string | null;
  doctor_qualification_snapshot: string | null;
  doctor_council_snapshot: string | null;
  content_sha256: string | null;
  pdf_file_id: string | null;
  signed_at: string | null;
  created_at: string;
}

export interface CampLabBatchRow {
  id: string;
  camp_id: string;
  batch_code: string;
  batch_number: number;
  lab_partner: string;
  pickup_window_label: string;
  scheduled_pickup_at: string | null;
  dispatched_at: string | null;
  received_at_lab_at: string | null;
  courier_name: string | null;
  courier_phone: string | null;
  partner_manifest_ref: string | null;
  sample_count: number;
  status: CampLabBatchStatus;
  internal_notes: string;
  created_at: string;
}

export interface CampLabSampleRow {
  id: string;
  registration_id: string;
  camp_id: string;
  batch_id: string | null;
  tube_id: string;
  tube_types: string[] | null;
  qxl_order_ref: string | null;
  qxl_test_codes: string[] | null;
  lab_partner: string;
  sample_status: CampLabSampleStatus;
  drawn_at: string;
  dispatched_at: string | null;
  report_uploaded_at: string | null;
  internal_notes: string;
}

export interface RegistrationMapperContext {
  camp: Pick<CampRow, "id" | "slug" | "title" | "venue" | "camp_date" | "date_tbd"> & {
    default_meet_url?: string | null;
  };
  societyName: string;
  slot?: CampSlotRow | null;
  items?: CampRegistrationItemRow[];
  vitals?: CampVitalsRow | null;
  consultation?: CampConsultationRow | null;
  latestReport?: CampReportRow | null;
  latestEcg?: CampEcgUploadRow | null;
  prescriptions?: CampPrescriptionRow[];
  assignedDoctorName?: string | null;
}

// ---------------------------------------------------------------------------
// Explicit Allowlist DTO Mappers
// ---------------------------------------------------------------------------

export function toCampPublicDto(
  camp: CampRow,
  society: CampSocietyRow,
  slotAgg?: { totalSlots?: number; availableSlots?: number },
): CampPublicDto {
  return {
    id: camp.id,
    slug: camp.slug,
    bookingCodePrefix: camp.booking_code_prefix,
    title: camp.title,
    subtitle: camp.subtitle,
    missionStatement: camp.mission_statement,
    venue: camp.venue,
    campDate: camp.camp_date,
    dateTbd: camp.date_tbd,
    startTime: camp.start_time,
    endTime: camp.end_time,
    slotIntervalMinutes: camp.slot_interval_minutes,
    defaultSlotCapacity: camp.default_slot_capacity,
    freeCbcQuota: camp.free_cbc_quota,
    freeCbcClaimedCount: camp.free_cbc_claimed_count,
    freeCbcRemaining: Math.max(camp.free_cbc_quota - camp.free_cbc_claimed_count, 0),
    freeCbcMode: camp.free_cbc_mode ?? "capped_fcfs",
    oneFreeCbcPerPhone: camp.one_free_cbc_per_phone,
    allowMultiFamilyMembers: camp.allow_multi_family_members,
    preTestConsultEnabled: camp.pre_test_consult_enabled,
    preTestConsultLabel: camp.pre_test_consult_label,
    pricingStatus: camp.pricing_status,
    pricingBannerNote: camp.pricing_banner_note,
    status: camp.status,
    isFeaturedPilot: camp.is_featured_pilot,
    defaultMeetUrl: camp.default_meet_url ?? null,
    defaultDoctorId: camp.default_doctor_id ?? null,
    publicMetadata: camp.public_metadata ?? {},
    society: {
      id: society.id,
      slug: society.slug,
      code: society.code,
      name: society.name,
      locality: society.locality,
      city: society.city,
      pincode: society.pincode,
      towers: Array.isArray(society.towers) ? society.towers : [],
    },
    ...(slotAgg?.totalSlots !== undefined ? { totalSlots: slotAgg.totalSlots } : {}),
    ...(slotAgg?.availableSlots !== undefined ? { availableSlots: slotAgg.availableSlots } : {}),
  };
}

export function toCampSlotDto(s: CampSlotRow): CampSlotDto {
  const remaining = Math.max(s.capacity - s.booked_count, 0);
  return {
    id: s.id,
    campId: s.camp_id,
    slotDate: s.slot_date,
    startTime: s.start_time,
    endTime: s.end_time,
    label: s.label,
    capacity: s.capacity,
    bookedCount: s.booked_count,
    remaining,
    isFull: remaining <= 0 || !s.is_active,
    isActive: s.is_active,
  };
}

export function toCampCatalogItemDto(item: CampCatalogItemRow): CampCatalogItemDto {
  return {
    id: item.id,
    campId: item.camp_id,
    code: item.code,
    itemType: item.item_type,
    name: item.name,
    subtitle: item.subtitle,
    description: item.description,
    includedTests: Array.isArray(item.included_tests) ? item.included_tests : [],
    requiresFasting: item.requires_fasting,
    fastingHours: item.fasting_hours,
    campPrice: item.camp_price,
    mrpPrice: item.mrp_price,
    savings: Math.max(item.mrp_price - item.camp_price, 0),
    isFree: item.is_free,
    isFeatured: item.is_featured,
    badgeText: item.badge_text,
    icon: item.icon,
    sortOrder: item.sort_order,
    isActive: item.is_active,
  };
}

export function toAdminCampCatalogItemDto(
  item: CampCatalogItemRow,
  mapping?: CampCatalogLabMappingRow | null,
): AdminCampCatalogItemDto {
  return {
    ...toCampCatalogItemDto(item),
    labMapping: mapping
      ? {
          labPartner: mapping.lab_partner,
          qxlTestCode: mapping.qxl_test_code,
          qxlTestName: mapping.qxl_test_name,
          sampleTubeTypes: Array.isArray(mapping.sample_tube_types) ? mapping.sample_tube_types : [],
          partnerCostPrice: mapping.partner_cost_price,
          internalNotes: mapping.internal_notes ?? "",
        }
      : null,
  };
}

const toNumOrNull = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function toCampVitalsDto(v: CampVitalsRow): CampVitalsDto {
  const weightKg = toNumOrNull(v.weight_kg);
  const heightCm = toNumOrNull(v.height_cm);
  const computedBmi = computeBmiAndCategory(weightKg, heightCm);
  return {
    id: v.id,
    registrationId: v.registration_id,
    spo2: v.spo2,
    weightKg,
    heightCm,
    bmi: toNumOrNull(v.bmi) ?? computedBmi?.bmi ?? null,
    bmiRiskBucket: v.bmi_risk_bucket ?? computedBmi?.bucket ?? null,
    bpSystolic: v.bp_systolic,
    bpDiastolic: v.bp_diastolic,
    heartRateBpm: v.heart_rate_bpm,
    temperatureF: toNumOrNull(v.temperature_f),
    sugarMgDl: v.sugar_mg_dl,
    sugarType: v.sugar_type,
    bpRiskBucket: v.bp_risk_bucket,
    sugarRiskBucket: v.sugar_risk_bucket,
    spo2RiskBucket: v.spo2_risk_bucket,
    hasRedFlag: Boolean(v.has_red_flag),
    redFlagCodes: Array.isArray(v.red_flag_codes) ? v.red_flag_codes : [],
    nurseNotes: sanitizePatientText(v.nurse_notes),
    recordedAt: v.recorded_at,
  };
}

export function toCampConsultationDto(c: CampConsultationRow): CampConsultationDto {
  return {
    id: c.id,
    registrationId: c.registration_id,
    doctorName: c.doctor_name_snapshot || "Nivar Consulting Doctor",
    consultTiming: c.consult_timing,
    chiefComplaints: sanitizePatientText(c.chief_complaints),
    clinicalSummary: sanitizePatientText(c.clinical_summary),
    fastingGuidanceNote: sanitizePatientText(c.fasting_guidance_note),
    recommendedCatalogItemIds: Array.isArray(c.recommended_catalog_item_ids) ? c.recommended_catalog_item_ids : [],
    followUpRecommended: Boolean(c.follow_up_recommended),
    followUpNote: c.follow_up_note ? sanitizePatientText(c.follow_up_note) : null,
    consultedAt: c.consulted_at,
  };
}

export function toCampReportPublicDto(r: CampReportRow): CampReportPublicDto {
  return {
    id: r.id,
    registrationId: r.registration_id,
    version: r.version,
    displayFilename: sanitizePatientText(r.display_filename),
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    doctorReviewStatus: r.doctor_review_status,
    doctorReviewNote: r.doctor_review_note ? sanitizePatientText(r.doctor_review_note) : null,
    uploadedAt: r.uploaded_at,
    firstViewedAt: r.first_viewed_at,
    viewCount: r.view_count,
    downloadUrl: `/api/camp/registrations/${r.registration_id}/report`,
  };
}

export function toCampEcgUploadDto(e: CampEcgUploadRow): CampEcgUploadDto {
  return {
    id: e.id,
    registrationId: e.registration_id,
    version: e.version,
    displayFilename: sanitizePatientText(e.display_filename),
    mimeType: e.mime_type,
    sizeBytes: e.size_bytes,
    heartRateBpm: e.heart_rate_bpm,
    rhythmNote: sanitizePatientText(e.rhythm_note),
    adminNotes: sanitizePatientText(e.admin_notes),
    uploadedAt: e.uploaded_at,
    downloadUrl: `/api/camp/registrations/${e.registration_id}/ecg`,
  };
}

export function toCampPrescriptionDto(rx: CampPrescriptionRow): CampPrescriptionDto {
  return {
    id: rx.id,
    registrationId: rx.registration_id,
    campId: rx.camp_id,
    version: rx.version,
    rxStage: rx.rx_stage,
    parentPrescriptionId: rx.parent_prescription_id,
    status: rx.status,
    meetUrl: rx.meet_url ?? null,
    chiefComplaints: sanitizePatientText(rx.chief_complaints),
    clinicalFindings: sanitizePatientText(rx.clinical_findings),
    diagnosisText: sanitizePatientText(rx.diagnosis_text),
    icd10Codes: Array.isArray(rx.icd10_codes) ? rx.icd10_codes : [],
    medications: Array.isArray(rx.medications) ? rx.medications : [],
    recommendedTests: Array.isArray(rx.recommended_tests)
      ? rx.recommended_tests.map((t) => sanitizePatientText(t))
      : [],
    recommendedCatalogItemIds: Array.isArray(rx.recommended_catalog_item_ids)
      ? rx.recommended_catalog_item_ids
      : [],
    advice: Array.isArray(rx.advice) ? rx.advice.map((a) => sanitizePatientText(a)) : [],
    followUpText: rx.follow_up_text ? sanitizePatientText(rx.follow_up_text) : null,
    followUpNeeded: Boolean(rx.follow_up_needed),
    emergencyReferral: Boolean(rx.emergency_referral),
    notesForPatient: sanitizePatientText(rx.notes_for_patient),
    doctorId: rx.doctor_id,
    doctorName: rx.doctor_name_snapshot || "Nivar Consulting Doctor",
    doctorRegNo: rx.doctor_reg_no_snapshot,
    doctorQualification: rx.doctor_qualification_snapshot,
    doctorCouncil: rx.doctor_council_snapshot,
    contentSha256: rx.content_sha256,
    pdfDownloadUrl: rx.pdf_file_id
      ? `/api/camp/registrations/${rx.registration_id}/prescriptions/${rx.id}/pdf`
      : null,
    signedAt: rx.signed_at,
    createdAt: rx.created_at,
  };
}

export function toCampRegistrationItemDto(i: CampRegistrationItemRow): CampRegistrationItemDto {
  return {
    id: i.id,
    catalogItemId: i.catalog_item_id,
    code: i.item_code_snapshot,
    name: sanitizePatientText(i.item_name_snapshot),
    itemType: i.item_type_snapshot,
    unitPrice: i.unit_price_snapshot,
    customUnitPrice: i.custom_unit_price ?? null,
    mrp: i.mrp_snapshot,
    addedVia: i.added_via,
    createdAt: i.created_at,
  };
}

export function toAdminLabBatchDto(b: CampLabBatchRow): AdminCampLabBatchDto {
  return {
    id: b.id,
    campId: b.camp_id,
    batchCode: b.batch_code,
    batchNumber: b.batch_number,
    labPartner: b.lab_partner,
    pickupWindowLabel: b.pickup_window_label,
    scheduledPickupAt: b.scheduled_pickup_at,
    dispatchedAt: b.dispatched_at,
    receivedAtLabAt: b.received_at_lab_at,
    courierName: b.courier_name,
    courierPhone: b.courier_phone,
    partnerManifestRef: b.partner_manifest_ref,
    sampleCount: b.sample_count,
    status: b.status,
    internalNotes: b.internal_notes ?? "",
    createdAt: b.created_at,
  };
}

export function toAdminLabSampleDto(
  s: CampLabSampleRow,
  batchCode: string | null = null,
): AdminCampLabSampleDto {
  return {
    id: s.id,
    registrationId: s.registration_id,
    campId: s.camp_id,
    batchId: s.batch_id,
    batchCode,
    tubeId: s.tube_id,
    tubeTypes: Array.isArray(s.tube_types) ? s.tube_types : [],
    qxlOrderRef: s.qxl_order_ref,
    qxlTestCodes: Array.isArray(s.qxl_test_codes) ? s.qxl_test_codes : [],
    labPartner: s.lab_partner,
    sampleStatus: s.sample_status,
    drawnAt: s.drawn_at,
    dispatchedAt: s.dispatched_at,
    reportUploadedAt: s.report_uploaded_at,
    internalNotes: s.internal_notes ?? "",
  };
}

/**
 * STRICT PATIENT ALLOWLIST MAPPER:
 * Constructs `PatientCampRegistrationDto` containing ZERO QXL/partner lab/internal admin fields.
 */
export function toPatientRegistrationDto(
  row: CampRegistrationRow,
  ctx: RegistrationMapperContext,
): PatientCampRegistrationDto {
  const safeTimeline: CampTimelineEntry[] = (Array.isArray(row.timeline) ? row.timeline : []).map((entry) => ({
    status: entry.status,
    at: entry.at,
    by: sanitizePatientText(entry.by),
    note: sanitizePatientText(entry.note),
  }));

  const mappedItems = (ctx.items ?? []).map(toCampRegistrationItemDto);
  const hasBloodTestItem = mappedItems.some(
    (item) =>
      item.itemType === "free_lab" ||
      item.itemType === "subsidized_test" ||
      item.itemType === "subsidized_package",
  );
  const isVitalsOnly = !row.free_cbc_granted && !hasBloodTestItem;
  const originalTotalAmount = row.original_total_amount ?? row.initial_amount + row.addon_amount;
  const priceOverrideAmount = row.price_override_amount ?? null;
  const priceOverrideReason = sanitizePatientText(row.price_override_reason);
  const balanceDue =
    row.payment_status === "waived" || row.payment_status === "refunded"
      ? 0
      : Math.max(row.total_amount - row.paid_amount, 0);

  return {
    id: row.id,
    campId: row.camp_id,
    campSlug: ctx.camp.slug,
    campTitle: ctx.camp.title,
    societyName: ctx.societyName,
    venue: ctx.camp.venue,
    campDate: ctx.camp.camp_date,
    dateTbd: ctx.camp.date_tbd,
    bookingCode: row.booking_code,
    customerCode: row.customer_code,
    passCodeShort: row.pass_code_short,
    qrPayload: formatCampQrPayload(row.booking_code, row.pass_code_short),
    status: row.status,
    statusLabel: CAMP_STATUS_LABELS[row.status],
    statusDescription: CAMP_STATUS_PATIENT_DESCRIPTIONS[row.status],
    patientName: row.patient_name,
    patientAge: row.patient_age,
    patientGender: row.patient_gender,
    familyMemberRelation: row.family_member_relation,
    phone: row.phone,
    email: row.email,
    towerBlock: row.tower_block,
    flatNumber: row.flat_number,
    isWalkIn: row.is_walk_in,
    bookedSlot: ctx.slot
      ? {
          id: ctx.slot.id,
          label: ctx.slot.label,
          slotDate: ctx.slot.slot_date,
          startTime: ctx.slot.start_time,
          endTime: ctx.slot.end_time,
        }
      : null,
    includesFreeVitals: row.includes_free_vitals,
    includesFreeCbc: row.includes_free_cbc,
    freeCbcGranted: row.free_cbc_granted,
    freeCbcQueueNumber: row.free_cbc_queue_number,
    isVitalsOnly,
    wantsPreTestDoctorConsult: row.wants_pre_test_doctor_consult,
    fastingPlan: row.fasting_plan,
    wantsHomeVisitLaunchNotify: row.wants_home_visit_launch_notify,
    initialAmount: row.initial_amount,
    addonAmount: row.addon_amount,
    originalTotalAmount,
    priceOverrideAmount,
    priceOverrideReason,
    totalAmount: row.total_amount,
    paidAmount: row.paid_amount,
    balanceDue,
    paymentStatus: row.payment_status,
    paymentMethod: row.payment_method,
    bankReceivedVerified: Boolean(row.bank_received_verified),
    paidAt: row.paid_at,
    actualCheckinAt: row.actual_checkin_at,
    vitalsRecordedAt: row.vitals_recorded_at,
    consultCompletedAt: row.consult_completed_at,
    bloodDrawnAt: row.blood_drawn_at,
    labDispatchedAt: row.lab_dispatched_at,
    reportUploadedAt: row.report_uploaded_at,
    reportViewedAt: row.report_viewed_at,
    timeline: safeTimeline,
    items: mappedItems,
    vitals: ctx.vitals ? toCampVitalsDto(ctx.vitals) : null,
    consultation: ctx.consultation ? toCampConsultationDto(ctx.consultation) : null,
    latestReport: ctx.latestReport ? toCampReportPublicDto(ctx.latestReport) : null,
    latestEcg: ctx.latestEcg ? toCampEcgUploadDto(ctx.latestEcg) : null,
    prescriptions: (ctx.prescriptions ?? []).map(toCampPrescriptionDto),
    assignedDoctorId: row.assigned_doctor_id ?? null,
    assignedDoctorName: ctx.assignedDoctorName ?? null,
    consultMeetUrl: row.consult_meet_url ?? ctx.camp.default_meet_url ?? null,
    createdAt: row.created_at,
  };
}

/** Admin desk mapper extending patient pass fields with ops attribution, variance & internal QXL sample. */
export function toAdminRegistrationDto(
  row: CampRegistrationRow,
  ctx: RegistrationMapperContext & { labSample?: AdminCampLabSampleDto | null },
): AdminCampRegistrationDto {
  return {
    ...toPatientRegistrationDto(row, ctx),
    accountUserId: row.account_user_id,
    patientId: row.patient_id,
    source: row.source,
    utmSource: row.utm_source,
    utmMedium: row.utm_medium,
    utmCampaign: row.utm_campaign,
    homeVisitInterests: Array.isArray(row.home_visit_interests) ? row.home_visit_interests : [],
    whatsappOptIn: row.whatsapp_opt_in,
    emailOptIn: row.email_opt_in,
    earlyArrivalOverride: row.early_arrival_override,
    arrivalVarianceMin: row.arrival_variance_min,
    bookedSlotStartAt: row.booked_slot_start_at,
    bankVerifiedAt: row.bank_verified_at ?? null,
    bankReferenceUtr: row.bank_reference_utr ?? row.payment_reference ?? null,
    paymentPayerName: row.payment_payer_name ?? null,
    paymentNotes: row.payment_notes ?? "",
    labSample: ctx.labSample ?? null,
    version: row.version,
  };
}

// ---------------------------------------------------------------------------
// Clinical Red-Flag Evaluation (wraps existing `lib/clinical-alerts.ts`)
// ---------------------------------------------------------------------------
export interface CampVitalsInput {
  spo2?: number | null;
  weightKg?: number | null;
  bpSystolic?: number | null;
  bpDiastolic?: number | null;
  heartRateBpm?: number | null;
  temperatureF?: number | null;
  sugarMgDl?: number | null;
  sugarType?: SugarType | null;
}

export interface CampRedFlagResult {
  hasRedFlag: boolean;
  highestSeverity: "none" | "warning" | "critical";
  news2Score: number;
  redFlagCodes: string[];
  messages: string[];
}

/** Evaluate camp desk vitals using Nivar's canonical NEWS2 & critical red-flag rules. */
export function computeVitalsRedFlags(input: CampVitalsInput): CampRedFlagResult {
  const vitals: Vitals = {
    ...(input.spo2 != null ? { spo2: input.spo2 } : {}),
    ...(input.weightKg != null ? { weightKg: input.weightKg } : {}),
    ...(input.bpSystolic != null ? { bpSystolic: input.bpSystolic } : {}),
    ...(input.bpDiastolic != null ? { bpDiastolic: input.bpDiastolic } : {}),
    ...(input.heartRateBpm != null ? { heartRate: input.heartRateBpm } : {}),
    ...(input.temperatureF != null ? { temperatureF: input.temperatureF } : {}),
    ...(input.sugarMgDl != null ? { sugar: input.sugarMgDl } : {}),
    ...(input.sugarType != null ? { sugarType: input.sugarType } : {}),
  };

  const evalResult = evaluateClinicalAlerts(vitals, null);
  const criticalOrWarn = evalResult.alerts;
  const criticalAlerts = criticalOrWarn.filter((a) => a.severity === "critical");

  return {
    hasRedFlag: criticalAlerts.length > 0 || evalResult.highestSeverity === "critical",
    highestSeverity: evalResult.highestSeverity,
    news2Score: evalResult.news2Score,
    redFlagCodes: criticalOrWarn.map((a) => a.code),
    messages: criticalOrWarn.map((a) => a.message),
  };
}

// ---------------------------------------------------------------------------
// Post-Camp Home-Visit Waitlist Lead Sync
// ---------------------------------------------------------------------------

/**
 * Idempotently sync a resident who opted into post-camp Nivar Home Visits into `public.leads`
 * (`lead_type = 'waitlist'`, linked via `source_camp_id` & `source_camp_registration_id`).
 * Best-effort: never throws if lead sync fails during registration.
 */
export async function syncWaitlistLeadForCampRegistration(input: {
  campId: string;
  registrationId: string;
  patientName: string;
  phone: string;
  email?: string | null;
  societyName: string;
  locality?: string;
  city?: string;
  pincode?: string;
  towerBlock?: string;
  flatNumber?: string;
  interests?: string[];
}): Promise<{ leadId: string | null; created: boolean }> {
  try {
    const sb = supabaseAdmin();
    const { data: existing } = await sb
      .from("leads")
      .select("id")
      .eq("source_camp_registration_id", input.registrationId)
      .maybeSingle();

    if (existing?.id) {
      return { leadId: existing.id as string, created: false };
    }

    const addressTag = [input.societyName, input.towerBlock, input.flatNumber].filter(Boolean).join(" · ");
    const interestsText = input.interests?.length ? `Interested in: ${input.interests.join(", ")}.` : "";
    const message = `Camp attendee waitlist opt-in (${addressTag}). ${interestsText}`.trim();

    const { data: created, error } = await sb
      .from("leads")
      .insert({
        name: input.patientName,
        phone: input.phone,
        email: input.email ?? null,
        city: input.city || "Bengaluru",
        area: input.locality || input.societyName,
        pincode: input.pincode || "",
        lead_type: "waitlist",
        status: "new",
        service_category: input.interests?.[0] ?? "home_visit",
        message,
        source_camp_id: input.campId,
        source_camp_registration_id: input.registrationId,
      })
      .select("id")
      .single();

    if (error) {
      console.error("[camp-service] waitlist lead sync failed:", error.message);
      return { leadId: null, created: false };
    }

    return { leadId: (created as { id: string }).id, created: true };
  } catch (err) {
    console.error("[camp-service] waitlist lead sync unexpected error:", err);
    return { leadId: null, created: false };
  }
}

/**
 * Server-side overlap guard: strips individual `subsidized_test` IDs that are already
 * covered by any existing or newly requested `subsidized_package` in the same camp.
 */
export async function deduplicateOverlappingCampCatalogIds(
  campId: string,
  requestedIds: readonly string[],
  existingCatalogIds: readonly string[] = [],
): Promise<string[]> {
  const uniqueRequested = [...new Set(requestedIds)];
  if (uniqueRequested.length === 0) return [];

  const sb = supabaseAdmin();
  const { data: catalogRows } = await sb
    .from("camp_catalog_items")
    .select("id, code, name, item_type, included_tests")
    .eq("camp_id", campId)
    .eq("is_active", true);

  const catalog = (
    (catalogRows ?? []) as Array<{
      id: string;
      code: string;
      name: string;
      item_type: CampCatalogItemType;
      included_tests: string[] | null;
    }>
  ).map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    itemType: c.item_type,
    includedTests: Array.isArray(c.included_tests) ? c.included_tests : [],
  }));

  const byId = new Map(catalog.map((c) => [c.id, c]));
  const overlaps = findOverlappingCatalogTestCodes([...existingCatalogIds, ...uniqueRequested], catalog);

  return uniqueRequested.filter((id) => {
    const item = byId.get(id);
    if (!item) return true;
    if (item.itemType === "subsidized_test" && overlaps[item.code]) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Postgres RPC Error Translator (P0001 -> Clean HttpError for Stage 2B APIs)
// ---------------------------------------------------------------------------
export function mapCampRpcError(err: unknown): HttpError | null {
  const msg = typeof err === "object" && err !== null && "message" in err ? String((err as { message?: unknown }).message ?? "") : "";
  if (!msg) return null;

  if (msg.includes("FREE_CBC_ALREADY_CLAIMED_FOR_PHONE")) {
    const existingCode = msg.split("FREE_CBC_ALREADY_CLAIMED_FOR_PHONE:")[1]?.trim() || null;
    return conflict(
      "A free CBC registration already exists for this mobile number in this camp. During our pilot camp, 1 free CBC is allotted per mobile number.",
      "free_cbc_already_claimed",
      existingCode ? { existingBookingCode: existingCode } : undefined,
    );
  }
  if (msg.includes("FREE_CBC_QUOTA_EXHAUSTED")) {
    return conflict(
      "All 100 free CBC spots for this camp have been claimed! You can still register for Free Basic Vitals and subsidized tests.",
      "free_cbc_quota_exhausted",
    );
  }
  if (msg.includes("SLOT_FULL")) {
    return conflict(
      "That 30-minute slot just filled up (max 5 residents per slot). Please pick another available slot.",
      "slot_full",
    );
  }
  if (msg.includes("SLOT_NOT_FOUND") || msg.includes("SLOT_REQUIRED")) {
    return badRequest("Please select a valid available 30-minute slot.", "invalid_slot");
  }
  if (msg.includes("CAMP_NOT_FOUND")) {
    return notFound("Health camp not found.");
  }
  if (msg.includes("CAMP_CLOSED")) {
    return conflict("Registrations for this health camp are currently closed.", "camp_closed");
  }
  if (msg.includes("REGISTRATION_NOT_FOUND")) {
    return notFound("Camp registration not found.");
  }
  if (msg.includes("INVALID_PHONE")) {
    return badRequest("Enter a valid 10-digit Indian mobile number.", "invalid_phone");
  }
  if (msg.includes("CANNOT_CANCEL_AFTER_BLOOD_DRAW")) {
    return conflict("Cannot cancel or mark no-show after blood sample collection.", "invalid_state");
  }
  if (msg.includes("CANNOT_RESCHEDULE_IN_CURRENT_STATUS") || msg.includes("CANNOT_MODIFY_ITEMS_IN_STATUS")) {
    return conflict("This registration can no longer be modified in its current stage.", "invalid_state");
  }
  if (msg.includes("NO_SAMPLES_SELECTED") || msg.includes("NO_ELIGIBLE_SAMPLES")) {
    return badRequest("Select at least one blood-drawn sample waiting for lab dispatch.", "no_eligible_samples");
  }
  if (msg.includes("ITEM_NOT_FOUND")) {
    return notFound("Catalog item not found on this registration.");
  }
  if (msg.includes("CANNOT_REMOVE_FREE_CBC")) {
    return conflict("Free CBC cannot be removed directly.", "invalid_state");
  }
  if (msg.includes("FREE_CBC_ALREADY_GRANTED")) {
    return conflict("This registration already includes a complimentary CBC test.", "free_cbc_already_granted");
  }
  if (msg.includes("INVALID_PRICE_OVERRIDE")) {
    return badRequest("Enter a valid non-negative price override amount.", "invalid_price_override");
  }
  if (msg.includes("PRICE_OVERRIDE_REASON_REQUIRED")) {
    return badRequest("Enter a short reason for the custom price adjustment.", "reason_required");
  }
  if (msg.includes("CANNOT_MODIFY_PRICE_IN_STATUS")) {
    return conflict("Pricing cannot be modified on a cancelled or no-show registration.", "invalid_state");
  }
  return null;
}
