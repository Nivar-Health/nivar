// TypeScript mirror of the API data model (spec section 4 + Platform Upgrade).
// API responses expose `id` (string) instead of `_id`, and timestamps as ISO strings.

export type ISODate = string;

export type Role = "customer" | "nurse" | "doctor" | "admin";
export type StaffRole = Exclude<Role, "customer">;
export type Gender = "male" | "female" | "other";
export type DutyStatus = "available" | "on_visit" | "in_consult" | "on_break" | "off_duty";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Address {
  id: string;
  label: string;
  line1: string;
  area: string;
  city: string;
  pincode: string;
  lat: number;
  lng: number;
  landmark?: string;
}

export interface User {
  id: string;
  name: string;
  role: Role;
  phone?: string;
  email?: string;
  avatarUrl?: string;
  gender?: Gender;
  dob?: ISODate;
  addresses?: Address[];
  specialization?: string;
  qualifications?: string;
  yearsExperience?: number;
  registrationNo?: string;
  councilName?: string;
  hprId?: string;
  dutyStatus?: DutyStatus;
  zoneIds?: string[];
  baseLocation?: GeoPoint & { label?: string };
  isActive?: boolean;
  phoneVerifiedAt?: ISODate | null;
  termsAcceptedAt?: ISODate | null;
  termsVersion?: string | null;
  privacyAcceptedAt?: ISODate | null;
  privacyVersion?: string | null;
  emailClinicalReminders?: boolean;
  marketingOptIn?: boolean;
  marketingOptInAt?: ISODate | null;
  whatsappOptIn?: boolean;
  whatsappOptInAt?: ISODate | null;
  lastSeenAt?: ISODate | null;
  createdAt?: ISODate;
  updatedAt?: ISODate;
}

/** Public profile of a user as populated on a booking (customer / nurse / doctor). */
export type UserSummary = Pick<User, "id" | "name" | "role"> &
  Partial<
    Pick<
      User,
      | "phone"
      | "email"
      | "avatarUrl"
      | "gender"
      | "specialization"
      | "qualifications"
      | "yearsExperience"
      | "registrationNo"
      | "councilName"
      | "hprId"
      | "dutyStatus"
      | "baseLocation"
    >
  >;

export type KnownServiceCode =
  | "BP"
  | "ECG"
  | "SUGAR"
  | "HR"
  | "SPO2"
  | "STETH"
  | "CONSULT"
  | "INJECTION"
  | "IV_DRIP"
  | "WOUND_CARE"
  | "BLOOD_TEST";

/** Dynamic service codes validated against active `public.services` rows. */
export type ServiceCode = string;
export type DeviceKind = "ecg" | "stethoscope";
export type ServiceCategory = "vital" | "diagnostic" | "nursing" | "lab" | "consult";
export type PricingMode = "fixed" | "quote_required";

export interface Service {
  id?: string;
  code: ServiceCode;
  name: string;
  shortName: string;
  description: string;
  price: number;
  durationMin: number;
  requiresDevice: DeviceKind | null;
  icon: string;
  category?: ServiceCategory;
  pricingMode?: PricingMode;
  requiresRx?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

export interface Package {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  serviceCodes: ServiceCode[];
  price: number;
  mrp: number;
  popular: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt?: ISODate;
  updatedAt?: ISODate;
}

// ---- Service Zones ----

export type ZoneMatchMode = "pincode_instant" | "radius_or_locality";
export type ZoneCheckMode = "instant" | "border_confirmed" | "border_needs_location" | "waitlist";

export interface ServiceZone {
  id: string;
  slug: string;
  name: string;
  city: string;
  pincodes: string[];
  matchMode: ZoneMatchMode;
  approvedLocalities: string[];
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  isActive: boolean;
  expressEnabled: boolean;
  sortOrder: number;
  updatedAt?: ISODate;
}

export interface ZoneCheckResult {
  serviceable: boolean;
  zone: ServiceZone | null;
  reason: string;
  mode: ZoneCheckMode;
  distanceKm?: number | null;
  approvedLocalities?: string[];
  fallback?: boolean;
}

// ---- Bookings & Clinical ----

export const BOOKING_STATUSES = [
  "pending_payment",
  "confirmed",
  "assigned",
  "en_route",
  "arrived",
  "testing",
  "consult",
  "reporting",
  "completed",
  "cancelled",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export type Relation = "self" | "parent" | "spouse" | "child" | "other";

export interface Patient {
  name: string;
  age: number;
  gender: Gender;
  relation: Relation;
}

export interface PatientProfile {
  id: string;
  accountUserId: string;
  fullName: string;
  dob?: ISODate | null;
  age?: number | null;
  gender?: Gender | null;
  relation: Relation;
  phone?: string | null;
  abhaNumber?: string | null;
  abhaAddress?: string | null;
  bloodGroup?: string | null;
  allergies: Array<{ substance: string; reaction?: string; severity?: "mild" | "moderate" | "severe" }>;
  chronicConditions: string[];
  currentMedications: Array<{ medicine: string; dosage?: string; frequency?: string }>;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export type PaymentStatus = "pending" | "paid" | "refunded";
export type PaymentMethod = "upi" | "card" | "netbanking" | "cash";
export type PaymentMode = "prepaid" | "pay_at_visit";

export interface Payment {
  status: PaymentStatus;
  method?: PaymentMethod;
  mode?: PaymentMode;
  txnId?: string;
  reference?: string;
  paidAt?: ISODate;
  collectedBy?: string;
}

export interface TimelineEntry {
  status: BookingStatus;
  at: ISODate;
  by?: string;
  note?: string;
}

export interface NurseLocation extends GeoPoint {
  updatedAt?: ISODate;
}

export type SugarType = "fasting" | "random" | "pp";

export type BpArm = "left" | "right";
export type BpPosture = "seated" | "standing" | "supine";

export interface BpReading {
  systolic: number;
  diastolic: number;
  arm?: BpArm;
  posture?: BpPosture;
  recordedAt: ISODate;
  discarded?: boolean;
}

export interface ScalarVitalReading {
  value: number;
  recordedAt: ISODate;
  note?: string;
  discarded?: boolean;
}

export interface VitalsReadings {
  bp?: BpReading[];
  heartRate?: ScalarVitalReading[];
  spo2?: ScalarVitalReading[];
  sugar?: ScalarVitalReading[];
  temperatureF?: ScalarVitalReading[];
  respiratoryRate?: ScalarVitalReading[];
}

export interface Vitals {
  bpSystolic?: number;
  bpDiastolic?: number;
  sugar?: number;
  sugarType?: SugarType;
  heartRate?: number;
  spo2?: number;
  temperatureF?: number;
  respiratoryRate?: number;
  consciousness?: "alert" | "confusion" | "voice" | "pain" | "unresponsive";
  weightKg?: number;
  recordedAt?: ISODate;
  /** Additive multi-reading provenance (1-3 readings per vital); top-level fields hold clinical averages. */
  readings?: VitalsReadings;
  bpReadingCount?: number;
}

export interface Ecg {
  samples: number[];
  sampleRate: number;
  heartRate: number;
  rhythm: string | null;
  interpretation?: string | null;
  doctorSignedOff?: boolean;
  captured?: boolean;
  capturedAt?: ISODate;
}

export interface Stethoscope {
  heartRate: number;
  findings: string;
  samples: number[];
  captured?: boolean;
  capturedAt?: ISODate;
}

export type TpgDrugSchedule = "list_o" | "list_a" | "list_b" | "prohibited" | "injectable";

export interface PrescriptionItem {
  medicine: string;
  genericName?: string;
  dosage: string;
  frequency: string;
  duration: string;
  route?: string;
  timing?: string;
  notes?: string;
  schedule?: TpgDrugSchedule;
  rnAttested?: boolean;
}

export interface SoapNotes {
  chiefComplaint?: string;
  hpi?: string;
  examFindings?: string;
  assessment?: string;
  plan?: string;
}

export interface DiagnosticOrder {
  test: string;
  priority?: "routine" | "urgent";
  notes?: string;
}

export interface RnOrder {
  instruction: string;
  route?: string;
  dose?: string;
  postDoseObsMin?: number;
  attested?: boolean;
}

export interface Report {
  diagnosis: string;
  summary: string;
  prescription: PrescriptionItem[];
  advice: string[];
  followUp?: string;
  followUpNeeded?: boolean;
  publishedAt?: ISODate;
  status?: "pending" | "draft" | "published";
  soap?: SoapNotes;
  icd10Codes?: string[];
  ecgRhythm?: string;
  ecgInterpretation?: string;
  ecgSignedOff?: boolean;
  stethInterpretation?: string;
  diagnosticOrders?: DiagnosticOrder[];
  rnOrders?: RnOrder[];
  emergencyReferral?: boolean;
  contentSha256?: string;
  pdfFileId?: string;
  reportId?: string;
  version?: number;
}

export interface ClinicalReport {
  id: string;
  bookingId: string;
  version: number;
  parentReportId?: string | null;
  addendumReason?: string | null;
  status: "draft" | "signed";
  soap: SoapNotes;
  diagnosisText: string;
  icd10Codes: string[];
  ecgInterpretation?: string | null;
  ecgRhythm?: string | null;
  ecgSignedOff: boolean;
  stethInterpretation?: string | null;
  prescription: PrescriptionItem[];
  diagnosticOrders: DiagnosticOrder[];
  rnOrders: RnOrder[];
  advice: string[];
  followUpText?: string | null;
  followUpNeeded: boolean;
  emergencyReferral: boolean;
  doctorId?: string | null;
  doctorRegNoSnapshot?: string | null;
  doctorQualificationSnapshot?: string | null;
  doctorCouncilSnapshot?: string | null;
  contentSha256?: string | null;
  pdfFileId?: string | null;
  signedAt?: ISODate | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export type AlertSeverity = "none" | "warning" | "critical";

export interface ClinicalAlert {
  id: string;
  bookingId: string;
  patientId?: string | null;
  source: "vitals" | "ecg" | "nurse_flag" | "sla_breach";
  severity: "warning" | "critical";
  code: string;
  news2Score?: number | null;
  message: string;
  readingSnapshot?: Record<string, unknown>;
  acknowledgedBy?: string | null;
  acknowledgedAt?: ISODate | null;
  resolutionNote?: string | null;
  resolvedAt?: ISODate | null;
  createdAt: ISODate;
}

export interface TelemedConsent {
  granted: boolean;
  consentedBy: "patient" | "guardian_proxy";
  language?: string;
  method?: "in_app" | "rn_assisted_verbal" | "doctor_verbal";
  capturedById?: string;
  capturedByRole?: Role;
  capturedByName?: string;
  capturedAt: ISODate;
  notes?: string;
}

export type CueType = "chat" | "bedside_action";
export type CueActionStatus = "pending" | "done" | "dismissed";

export interface BookingCue {
  id: string;
  bookingId: string;
  senderId: string;
  senderRole: Role;
  senderName: string;
  message: string;
  cueType?: CueType;
  actionCode?: string | null;
  actionStatus?: CueActionStatus | null;
  completedAt?: ISODate | null;
  completedBy?: string | null;
  createdAt: ISODate;
}

export interface AuditLog {
  id: string;
  actorId?: string | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: ISODate;
}

export interface RatingSubScores {
  nurseCare?: number;
  doctorClarity?: number;
  smartDevice?: number;
  bookingEase?: number;
}

export interface Rating {
  score: number;
  comment?: string;
  npsScore?: number;
  subRatings?: RatingSubScores;
  tags?: string[];
  ratedAt?: ISODate;
}

export interface Booking {
  id: string;
  code: string;
  /** Populated on GET /bookings/:id; may be a bare id in list or socket payloads. */
  customer: UserSummary | string;
  patient: Patient;
  patientId?: string | null;
  zoneId?: string | null;
  address: Address;
  packageId?: string | null;
  serviceCodes: ServiceCode[];
  scheduledDate: string; // YYYY-MM-DD
  slot: string; // "09:00-10:00" or "express"
  amount: number;
  payment: Payment;
  paymentMode?: PaymentMode;
  paymentExpiresAt?: ISODate | null;
  prescriptionFileId?: string | null;
  status: BookingStatus;
  nurse?: UserSummary | string | null;
  doctor?: UserSummary | string | null;
  timeline: TimelineEntry[];
  nurseLocation?: NurseLocation | null;
  vitals?: Vitals | null;
  ecg?: Ecg | null;
  stethoscope?: Stethoscope | null;
  report?: Report | null;
  rating?: Rating | null;
  notes?: string;
  cancelReason?: string | null;
  followUpNeeded?: boolean;
  highestAlertSeverity?: AlertSeverity;
  news2Score?: number | null;
  activeAlertsCount?: number;
  reportStatus?: "pending" | "published";
  phiMasked?: boolean;
  telemedConsent?: TelemedConsent | null;
  version?: number;
  slaAssignDueAt?: ISODate | null;
  slaArrivalDueAt?: ISODate | null;
  slaReportDueAt?: ISODate | null;
  rescheduledCount?: number;
  alerts?: ClinicalAlert[];
  clinicalReport?: ClinicalReport | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface Slot {
  slot: string; // "09:00-10:00", or "express" (today only, nurse within 60 minutes)
  available: boolean;
  express?: boolean;
  expressEtaMin?: number;
  expressEtaMax?: number;
  reason?: string;
}

export interface SlotsResponse {
  date: string;
  slots: Slot[];
  fallback?: boolean;
}

export interface Catalog {
  services: Service[];
  packages: Package[];
}

export interface AdminStats {
  today: { bookings: number; completed: number; inProgress: number };
  liveNow?: number;
  revenue: { today: number; month: number; prevMonthMtd?: number; total: number };
  counts: { customers: number; nurses: number; doctors: number; nursesOnDuty?: number; doctorsOnDuty?: number };
  statusBreakdown: Partial<Record<BookingStatus, number>>;
  last7Days: { date: string; bookings: number; revenue: number }[];
  activeRedFlags?: number;
  callbacks?: {
    total: number;
    newCount: number;
    convertedCount: number;
    breachedCount: number;
    conversionRate: number;
  };
  slaBreaches?: {
    assignBreached: number;
    arrivalBreached: number;
    reportBreached: number;
    total: number;
  };
  feedback?: {
    avgRating: number | null;
    npsScore: number | null;
    lowScoreNewCount: number;
  };
}

export type StaffMember = User & { activeBookings: number };
export type CustomerRow = User & { bookingCount: number; lifetimeSpend?: number; lastBookingAt?: ISODate | null };

export type LeadStatus = "new" | "contacted" | "follow_up" | "converted" | "outside_area" | "closed";
export type LeadType = "callback" | "rx_quote" | "waitlist" | "nri";

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email?: string | null;
  city: string;
  message?: string;
  status?: LeadStatus;
  leadType?: LeadType;
  assignedTo?: string | null;
  serviceCategory?: string | null;
  whoFor?: string | null;
  preferredLanguage?: string | null;
  area?: string | null;
  pincode?: string | null;
  prescriptionFileId?: string | null;
  internalNotes?: string;
  firstCalledAt?: ISODate | null;
  slaDueAt?: ISODate | null;
  convertedBookingId?: string | null;
  waitlistNotifiedAt?: ISODate | null;
  createdAt: ISODate;
  updatedAt?: ISODate;
}

// ---- Persistent Notifications (#1) ----

export type NotificationPriority = "stat" | "action" | "info";
export type NotificationCategory =
  | "clinical_alert"
  | "consult"
  | "booking"
  | "cue"
  | "lead"
  | "payment"
  | "report"
  | "feedback"
  | "system";

export interface AppNotification {
  id: string;
  userId: string;
  role: Role | string;
  priority: NotificationPriority;
  category: NotificationCategory | string;
  title: string;
  body: string;
  href?: string | null;
  bookingId?: string | null;
  leadId?: string | null;
  metadata?: Record<string, unknown>;
  readAt?: ISODate | null;
  createdAt: ISODate;
}

// ---- Multi-Touchpoint Feedback (#14) ----

export type FeedbackSource =
  | "post_visit"
  | "patient_app"
  | "nurse_portal"
  | "doctor_portal"
  | "admin_portal"
  | "landing_footer";

export type FeedbackCategory =
  | "visit_care"
  | "app_ux"
  | "bug_report"
  | "doctor_consult"
  | "nurse_care"
  | "feature_request"
  | "general";

export type FeedbackStatus = "new" | "reviewed" | "resolved";

export interface FeedbackSubmission {
  id: string;
  userId?: string | null;
  bookingId?: string | null;
  role: Role | "guest";
  source: FeedbackSource;
  category: FeedbackCategory;
  rating?: number | null;
  npsScore?: number | null;
  subRatings?: RatingSubScores;
  tags?: string[];
  comment: string;
  contactName?: string | null;
  contactPhone?: string | null;
  allowFollowup?: boolean;
  pagePath?: string | null;
  status: FeedbackStatus;
  reviewedBy?: string | null;
  reviewedAt?: ISODate | null;
  adminNotes?: string;
  createdAt: ISODate;
  updatedAt: ISODate;
}

// ---- Admin Analytics (#9) ----

export type AnalyticsRange = "7d" | "30d" | "90d";

export interface AdminAnalyticsResponse {
  range: AnalyticsRange;
  rangeDays: number;
  fromDate: string;
  toDate: string;
  generatedAt: ISODate;
  summary: {
    totalBookings: number;
    completedBookings: number;
    cancelledBookings: number;
    paidBookings: number;
    grossRevenue: number;
    prevPeriodRevenue: number;
    avgOrderValue: number;
    completionRate: number;
    cancellationRate: number;
    avgRating: number | null;
    npsScore: number | null;
    totalFeedback: number;
    openRedFlags: number;
    lowScoreOpen: number;
  };
  dailySeries: Array<{
    date: string;
    bookings: number;
    completed: number;
    cancelled: number;
    revenue: number;
    leads: number;
  }>;
  funnel: {
    leads: number;
    leadsContacted: number;
    leadsConverted: number;
    bookingsCreated: number;
    confirmed: number;
    completed: number;
    rated: number;
  };
  zoneBreakdown: Array<{
    zoneId: string | null;
    zoneName: string;
    slug: string | null;
    isActive: boolean;
    bookings: number;
    completed: number;
    revenue: number;
    waitlistLeads: number;
  }>;
  packageBreakdown: Array<{
    packageId: string | null;
    name: string;
    count: number;
    revenue: number;
  }>;
  serviceBreakdown: Array<{
    code: string;
    name: string;
    category: string;
    count: number;
    revenue: number;
  }>;
  slaAdherence: {
    assignOnTimePct: number | null;
    assignSample: number;
    arrivalOnTimePct: number | null;
    arrivalSample: number;
    reportOnTimePct: number | null;
    reportSample: number;
    callbackOnTimePct: number | null;
    callbackSample: number;
    avgAssignMin: number | null;
    avgReportMin: number | null;
    avgCallbackMin: number | null;
  };
  staffPerformance: Array<{
    id: string;
    name: string;
    role: "nurse" | "doctor";
    completedVisits: number;
    activeNow: number;
    avgRating: number | null;
    ratingCount: number;
    dutyStatus: DutyStatus;
    isActive: boolean;
  }>;
  feedbackBreakdown: {
    total: number;
    avgRating: number | null;
    nps: number | null;
    promoters: number;
    passives: number;
    detractors: number;
    lowScoreOpen: number;
    dimensions: {
      nurseCare: number | null;
      doctorClarity: number | null;
      smartDevice: number | null;
      bookingEase: number | null;
    };
    byCategory: Array<{ category: string; count: number; avgRating: number | null }>;
  };
}

// ---- Auth payloads ----

export interface AuthResponse {
  token: string;
  user: User;
}

export interface OtpRequestResponse {
  ok: boolean;
  demoOtp?: string;
  isNewUser: boolean;
}

// ---- Realtime payloads (spec section 6) ----

export type DeviceState = "connecting" | "streaming" | "stopped";

export interface NurseLocationEvent extends GeoPoint {
  bookingId: string;
  at: ISODate | number;
}

export interface EcgChunkEvent {
  bookingId: string;
  samples: number[];
  sampleRate: number;
  heartRate: number;
  t: number;
}

export interface StethChunkEvent {
  bookingId: string;
  samples: number[];
  heartRate: number;
  t: number;
}

export interface DeviceStatusEvent {
  bookingId: string;
  device: DeviceKind;
  state: DeviceState;
}

export interface NotifyEvent {
  id?: string;
  title: string;
  body: string;
  bookingId?: string;
  leadId?: string;
  priority?: NotificationPriority;
  category?: NotificationCategory | string;
  href?: string | null;
}

export interface BookingRemovedEvent {
  bookingId: string;
  code?: string;
  reason?: string;
}

// ---- Helpers for refs that may or may not be populated ----

/** Returns the populated user for a booking ref, or null when it is missing or a bare id. */
export function populated(ref: UserSummary | string | null | undefined): UserSummary | null {
  return ref && typeof ref === "object" ? ref : null;
}

/** Returns the id of a ref whether or not it is populated. */
export function refId(ref: { id: string } | string | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}
