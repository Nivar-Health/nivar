// Row <-> API payload mappers. The API keeps the camelCase shapes from the MVP spec + Platform Upgrade.
import type {
  AuditLog,
  Booking,
  BookingCue,
  ClinicalAlert,
  ClinicalReport,
  DutyStatus,
  Lead,
  LeadStatus,
  LeadType,
  Package,
  PatientProfile,
  PaymentMode,
  PricingMode,
  Service,
  ServiceCategory,
  User,
  UserSummary,
} from "@/lib/types";

export interface ProfileRow {
  id: string;
  role: User["role"];
  name: string;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  gender: User["gender"] | null;
  dob: string | null;
  addresses: unknown;
  specialization: string | null;
  qualifications: string | null;
  years_experience: number | null;
  registration_no: string | null;
  council_name?: string | null;
  hpr_id?: string | null;
  duty_status?: DutyStatus | null;
  zone_ids?: string[] | null;
  base_location: User["baseLocation"] | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

const clean = <T extends object>(o: T): T => {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === null || o[k] === undefined) delete o[k];
  return o;
};

export function profileToUser(p: ProfileRow): User {
  return clean({
    id: p.id,
    name: p.name ?? "",
    role: p.role,
    phone: p.phone,
    email: p.email,
    avatarUrl: p.avatar_url,
    gender: p.gender,
    dob: p.dob,
    addresses: Array.isArray(p.addresses) ? (p.addresses as User["addresses"]) : undefined,
    specialization: p.specialization,
    qualifications: p.qualifications,
    yearsExperience: p.years_experience,
    registrationNo: p.registration_no,
    councilName: p.council_name,
    hprId: p.hpr_id,
    dutyStatus: p.duty_status ?? "available",
    zoneIds: Array.isArray(p.zone_ids) ? p.zone_ids : undefined,
    baseLocation: p.base_location,
    isActive: p.is_active,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  }) as User;
}

/** Public fields only, as embedded on bookings. */
export function profileToSummary(p: ProfileRow | null | undefined): UserSummary | undefined {
  if (!p) return undefined;
  return clean({
    id: p.id,
    name: p.name ?? "",
    role: p.role,
    phone: p.phone,
    email: p.email,
    avatarUrl: p.avatar_url,
    gender: p.gender,
    specialization: p.specialization,
    qualifications: p.qualifications,
    yearsExperience: p.years_experience,
    registrationNo: p.registration_no,
    councilName: p.council_name,
    hprId: p.hpr_id,
    dutyStatus: p.duty_status ?? "available",
    baseLocation: p.base_location,
  }) as UserSummary;
}

export interface ServiceRow {
  code: Service["code"];
  name: string;
  short_name: string;
  description: string;
  price: number;
  duration_min: number;
  requires_device: Service["requiresDevice"];
  icon: string | null;
  category?: ServiceCategory | null;
  pricing_mode?: PricingMode | null;
  requires_rx?: boolean | null;
  is_active?: boolean | null;
  sort_order: number;
}

export const serviceToApi = (s: ServiceRow): Service & { sortOrder: number } => ({
  code: s.code,
  name: s.name,
  shortName: s.short_name,
  description: s.description,
  price: s.price,
  durationMin: s.duration_min,
  requiresDevice: s.requires_device,
  icon: s.icon ?? "",
  category: s.category ?? "diagnostic",
  pricingMode: s.pricing_mode ?? "fixed",
  requiresRx: Boolean(s.requires_rx),
  isActive: s.is_active ?? true,
  sortOrder: s.sort_order,
});

export interface PackageRow {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  service_codes: string[];
  price: number;
  mrp: number;
  popular: boolean;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export const packageToApi = (p: PackageRow): Package => ({
  id: p.id,
  slug: p.slug,
  name: p.name,
  tagline: p.tagline,
  description: p.description,
  serviceCodes: p.service_codes as Package["serviceCodes"],
  price: p.price,
  mrp: p.mrp,
  popular: p.popular,
  isActive: p.is_active,
  sortOrder: p.sort_order,
});

export interface BookingRow {
  id: string;
  code: string;
  customer_id: string;
  patient_id?: string | null;
  zone_id?: string | null;
  patient: Booking["patient"];
  address: Booking["address"];
  package_id: string | null;
  service_codes: string[];
  scheduled_date: string;
  slot: string;
  amount: number;
  payment: Booking["payment"];
  payment_mode?: PaymentMode | null;
  payment_expires_at?: string | null;
  prescription_file_id?: string | null;
  status: Booking["status"];
  nurse_id: string | null;
  doctor_id: string | null;
  timeline: Booking["timeline"];
  nurse_location: Booking["nurseLocation"] | null;
  vitals: Booking["vitals"] | null;
  ecg: Booking["ecg"] | null;
  stethoscope: Booking["stethoscope"] | null;
  report: Booking["report"] | null;
  rating: Booking["rating"] | null;
  notes: string;
  cancel_reason: string | null;
  follow_up_needed?: boolean | null;
  highest_alert_severity?: Booking["highestAlertSeverity"] | null;
  news2_score?: number | null;
  telemed_consent?: Booking["telemedConsent"] | null;
  version?: number | null;
  sla_assign_due_at?: string | null;
  sla_arrival_due_at?: string | null;
  sla_report_due_at?: string | null;
  rescheduled_count?: number | null;
  created_at: string;
  updated_at: string;
  customer?: ProfileRow | null;
  nurse?: ProfileRow | null;
  doctor?: ProfileRow | null;
}

/** The booking JSON shared by REST responses and `booking:updated` broadcasts. */
export function bookingToApi(b: BookingRow, { lite = false } = {}): Booking {
  const ecg = b.ecg && lite ? { ...b.ecg, samples: undefined } : b.ecg;
  const steth = b.stethoscope && lite ? { ...b.stethoscope, samples: undefined } : b.stethoscope;
  const reportStatus = b.report?.publishedAt || b.status === "completed" ? "published" : "pending";
  return clean({
    id: b.id,
    code: b.code,
    customer: profileToSummary(b.customer) ?? b.customer_id,
    patient: b.patient,
    patientId: b.patient_id,
    zoneId: b.zone_id,
    address: b.address,
    packageId: b.package_id,
    serviceCodes: b.service_codes,
    scheduledDate: b.scheduled_date,
    slot: b.slot,
    amount: b.amount,
    payment: b.payment,
    paymentMode: b.payment_mode ?? "prepaid",
    paymentExpiresAt: b.payment_expires_at,
    prescriptionFileId: b.prescription_file_id,
    status: b.status,
    nurse: profileToSummary(b.nurse) ?? b.nurse_id,
    doctor: profileToSummary(b.doctor) ?? b.doctor_id,
    timeline: b.timeline ?? [],
    nurseLocation: b.nurse_location,
    vitals: b.vitals,
    ecg: ecg ? clean({ ...ecg }) : undefined,
    stethoscope: steth ? clean({ ...steth }) : undefined,
    report: b.report,
    rating: b.rating,
    notes: b.notes ?? "",
    cancelReason: b.cancel_reason,
    followUpNeeded: Boolean(b.follow_up_needed ?? b.report?.followUpNeeded),
    highestAlertSeverity: b.highest_alert_severity ?? "none",
    news2Score: b.news2_score,
    reportStatus,
    telemedConsent: b.telemed_consent,
    version: b.version ?? 1,
    slaAssignDueAt: b.sla_assign_due_at,
    slaArrivalDueAt: b.sla_arrival_due_at,
    slaReportDueAt: b.sla_report_due_at,
    rescheduledCount: b.rescheduled_count ?? 0,
    createdAt: b.created_at,
    updatedAt: b.updated_at,
  }) as unknown as Booking;
}

export interface LeadRow {
  id: string;
  name: string;
  phone: string;
  city: string;
  message: string;
  status?: LeadStatus | null;
  lead_type?: LeadType | null;
  assigned_to?: string | null;
  service_category?: string | null;
  who_for?: string | null;
  preferred_language?: string | null;
  area?: string | null;
  pincode?: string | null;
  prescription_file_id?: string | null;
  internal_notes?: string | null;
  first_called_at?: string | null;
  sla_due_at?: string | null;
  converted_booking_id?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export const leadToApi = (l: LeadRow): Lead =>
  clean({
    id: l.id,
    name: l.name,
    phone: l.phone,
    city: l.city,
    message: l.message,
    status: l.status ?? "new",
    leadType: l.lead_type ?? "callback",
    assignedTo: l.assigned_to,
    serviceCategory: l.service_category,
    whoFor: l.who_for,
    preferredLanguage: l.preferred_language,
    area: l.area,
    pincode: l.pincode,
    prescriptionFileId: l.prescription_file_id,
    internalNotes: l.internal_notes ?? "",
    firstCalledAt: l.first_called_at,
    slaDueAt: l.sla_due_at,
    convertedBookingId: l.converted_booking_id,
    createdAt: l.created_at,
    updatedAt: l.updated_at ?? l.created_at,
  }) as Lead;

export interface ClinicalAlertRow {
  id: string;
  booking_id: string;
  patient_id: string | null;
  source: ClinicalAlert["source"];
  severity: ClinicalAlert["severity"];
  code: string;
  news2_score: number | null;
  message: string;
  reading_snapshot: Record<string, unknown>;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
}

export const clinicalAlertToApi = (a: ClinicalAlertRow): ClinicalAlert => ({
  id: a.id,
  bookingId: a.booking_id,
  patientId: a.patient_id,
  source: a.source,
  severity: a.severity,
  code: a.code,
  news2Score: a.news2_score,
  message: a.message,
  readingSnapshot: a.reading_snapshot ?? {},
  acknowledgedBy: a.acknowledged_by,
  acknowledgedAt: a.acknowledged_at,
  resolutionNote: a.resolution_note,
  resolvedAt: a.resolved_at,
  createdAt: a.created_at,
});

export interface ClinicalReportRow {
  id: string;
  booking_id: string;
  version: number;
  parent_report_id: string | null;
  addendum_reason: string | null;
  status: "draft" | "signed";
  soap: ClinicalReport["soap"];
  diagnosis_text: string;
  icd10_codes: string[];
  ecg_interpretation: string | null;
  ecg_rhythm: string | null;
  ecg_signed_off: boolean;
  steth_interpretation: string | null;
  prescription: ClinicalReport["prescription"];
  diagnostic_orders: ClinicalReport["diagnosticOrders"];
  rn_orders: ClinicalReport["rnOrders"];
  advice: string[];
  follow_up_text: string | null;
  follow_up_needed: boolean;
  emergency_referral: boolean;
  doctor_id: string | null;
  doctor_reg_no_snapshot: string | null;
  doctor_qualification_snapshot: string | null;
  doctor_council_snapshot: string | null;
  content_sha256: string | null;
  pdf_file_id: string | null;
  signed_at: string | null;
  created_at: string;
  updated_at: string;
}

export const clinicalReportToApi = (r: ClinicalReportRow): ClinicalReport => ({
  id: r.id,
  bookingId: r.booking_id,
  version: r.version,
  parentReportId: r.parent_report_id,
  addendumReason: r.addendum_reason,
  status: r.status,
  soap: r.soap ?? {},
  diagnosisText: r.diagnosis_text,
  icd10Codes: r.icd10_codes ?? [],
  ecgInterpretation: r.ecg_interpretation,
  ecgRhythm: r.ecg_rhythm,
  ecgSignedOff: r.ecg_signed_off,
  stethInterpretation: r.steth_interpretation,
  prescription: r.prescription ?? [],
  diagnosticOrders: r.diagnostic_orders ?? [],
  rnOrders: r.rn_orders ?? [],
  advice: r.advice ?? [],
  followUpText: r.follow_up_text,
  followUpNeeded: r.follow_up_needed,
  emergencyReferral: r.emergency_referral,
  doctorId: r.doctor_id,
  doctorRegNoSnapshot: r.doctor_reg_no_snapshot,
  doctorQualificationSnapshot: r.doctor_qualification_snapshot,
  doctorCouncilSnapshot: r.doctor_council_snapshot,
  contentSha256: r.content_sha256,
  pdfFileId: r.pdf_file_id,
  signedAt: r.signed_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface PatientRow {
  id: string;
  account_user_id: string;
  full_name: string;
  dob: string | null;
  age: number | null;
  gender: PatientProfile["gender"];
  relation: PatientProfile["relation"];
  phone: string | null;
  abha_number: string | null;
  abha_address: string | null;
  blood_group: string | null;
  allergies: PatientProfile["allergies"];
  chronic_conditions: string[];
  current_medications: PatientProfile["currentMedications"];
  created_at: string;
  updated_at: string;
}

export const patientToApi = (p: PatientRow): PatientProfile => ({
  id: p.id,
  accountUserId: p.account_user_id,
  fullName: p.full_name,
  dob: p.dob,
  age: p.age,
  gender: p.gender,
  relation: p.relation,
  phone: p.phone,
  abhaNumber: p.abha_number,
  abhaAddress: p.abha_address,
  bloodGroup: p.blood_group,
  allergies: Array.isArray(p.allergies) ? p.allergies : [],
  chronicConditions: Array.isArray(p.chronic_conditions) ? p.chronic_conditions : [],
  currentMedications: Array.isArray(p.current_medications) ? p.current_medications : [],
  createdAt: p.created_at,
  updatedAt: p.updated_at,
});

export interface BookingCueRow {
  id: string;
  booking_id: string;
  sender_id: string;
  sender_role: BookingCue["senderRole"];
  sender_name: string;
  message: string;
  created_at: string;
}

export const bookingCueToApi = (c: BookingCueRow): BookingCue => ({
  id: c.id,
  bookingId: c.booking_id,
  senderId: c.sender_id,
  senderRole: c.sender_role,
  senderName: c.sender_name,
  message: c.message,
  createdAt: c.created_at,
});

export interface AuditLogRow {
  id: string;
  actor_id: string | null;
  actor_role: string;
  action: string;
  resource_type: string;
  resource_id: string;
  reason: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export const auditLogToApi = (a: AuditLogRow): AuditLog => ({
  id: a.id,
  actorId: a.actor_id,
  actorRole: a.actor_role,
  action: a.action,
  resourceType: a.resource_type,
  resourceId: a.resource_id,
  reason: a.reason,
  metadata: a.metadata ?? {},
  createdAt: a.created_at,
});
