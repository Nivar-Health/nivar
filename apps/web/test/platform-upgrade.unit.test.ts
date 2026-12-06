// Pure unit tests for Stage A platform upgrade domain logic (runs with zero DB dependency).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FALLBACK_SERVICES, FALLBACK_PACKAGES } from "../src/lib/fallback-catalog.ts";
import { FALLBACK_SERVICE_ZONES, evaluateServiceZone, haversineKm } from "../src/lib/zones.ts";
import { computeNews2, evaluateClinicalAlerts, resolveRedFlagBannerState } from "../src/lib/clinical-alerts.ts";
import { mergeBooking } from "../src/lib/booking-merge.ts";
import { classifyPrescriptionItem, validatePrescriptionList } from "../src/lib/tpg-formulary.ts";
import { generateClinicalReportPdf, formatDosageSchedule, formatSealId } from "../src/lib/pdf-report.ts";
import {
  checkBpVariance,
  computeVitalsAverages,
  formatBpReadingsBreakdown,
  formatScalarReadingsBreakdown,
  getPeakBpReading,
} from "../src/lib/vitals-avg.ts";
import { BEDSIDE_ACTION_PRESETS, getBedsideAction } from "../src/lib/bedside-actions.ts";
import {
  isClinicalPhiRoute,
  sanitizeRoutePath,
  scrubPhiObject,
  scrubPhiString,
} from "../src/lib/phi-scrubber.ts";
import { buildSentryEnvelope, parseSentryDsn } from "../src/lib/analytics.ts";
import { sanitizePostHogEvent } from "../src/lib/analytics-privacy.ts";
import {
  decodeDigipin,
  encodeDigipin,
  fallbackBengaluruSuggestions,
  fallbackRouteEta,
  isValidDigipin,
} from "../src/lib/maps.ts";
import {
  groupNotifications,
  inferNotificationHref,
  inferNotificationPriority,
  sortNotificationsByClinicalPriority,
} from "../src/lib/notifications.ts";
import { classifyNetworkQuality } from "../src/lib/video-config.ts";
import { assertTransition } from "../src/server/booking-status.ts";
import { canonicalJson, sha256Canonical, validateClinicalPublish } from "../src/server/clinical-publish.ts";
import { createBreakGlassToken, maskBookingForAdmin, verifyBreakGlassToken } from "../src/server/phi-masking.ts";
import {
  MAX_RX_IMAGE_BYTES,
  MAX_RX_PDF_BYTES,
  checkSlidingRateLimit,
  resetRateLimitsForTest,
  validateRxFile,
} from "../src/server/rx-security.ts";
import { countsTowardSlotCapacity } from "../src/server/slot-rules.ts";
import {
  buildFallbackSlots,
  isLocalSupabaseUrl,
  isSupabaseUnreachableError,
  resetOfflineCooldownForTest,
} from "../src/server/offline-fallback.ts";
import { isNewSupabaseApiKey, realtimeBroadcastHeaders } from "../src/lib/supabase-keys.ts";
import { SLOTS } from "../src/server/time.ts";
import { SERVICES, DOCTORS } from "../scripts/seed/data.ts";
import type { Booking } from "../src/lib/types.ts";

// Note: avoid importing `server-only` modules directly in pure unit test if `server-only` throws in Node.
// `booking-status.ts`, `clinical-publish.ts`, `phi-masking.ts` do not import `server-only`.

test("Tweak #1: border pincode precision & canonical single HSR 560102 zone", () => {
  const zonesWith560102 = FALLBACK_SERVICE_ZONES.filter((z) => z.pincodes.includes("560102"));
  assert.equal(zonesWith560102.length, 1, "560102 must never be duplicated across rows");
  assert.equal(zonesWith560102[0].slug, "hsr-layout-core");
  assert.equal(zonesWith560102[0].matchMode, "pincode_instant");

  // HSR Layout core 560102 -> instant
  const hsr = evaluateServiceZone({ pincode: "560102" }, FALLBACK_SERVICE_ZONES);
  assert.equal(hsr.serviceable, true);
  assert.equal(hsr.mode, "instant");
  assert.equal(hsr.zone?.slug, "hsr-layout-core");

  // Border pincode 560103 (Bellandur) WITHOUT locality or coordinates -> border_needs_location
  const bellandurBare = evaluateServiceZone({ pincode: "560103" }, FALLBACK_SERVICE_ZONES);
  assert.equal(bellandurBare.serviceable, false);
  assert.equal(bellandurBare.mode, "border_needs_location");
  assert.ok((bellandurBare.approvedLocalities?.length ?? 0) >= 3);

  // Distant Panathur in 560103 (~7.5 km from HSR center) -> rejected as waitlist!
  const panathur = evaluateServiceZone({ pincode: "560103", lat: 12.9369, lng: 77.7052, area: "Panathur" }, FALLBACK_SERVICE_ZONES);
  assert.equal(panathur.serviceable, false);
  assert.equal(panathur.mode, "waitlist");
  assert.ok((panathur.distanceKm ?? 0) > 4.0);

  // Iblur / Bellandur Gate in 560103 (~2.2 km from HSR center) -> border_confirmed!
  const iblur = evaluateServiceZone({ pincode: "560103", lat: 12.9212, lng: 77.6615 }, FALLBACK_SERVICE_ZONES);
  assert.equal(iblur.serviceable, true);
  assert.equal(iblur.mode, "border_confirmed");

  // Approved border locality selection (Koramangala 1st Block, 560034) -> border_confirmed!
  const kora1 = evaluateServiceZone({ pincode: "560034", locality: "Koramangala 1st Block" }, FALLBACK_SERVICE_ZONES);
  assert.equal(kora1.serviceable, true);
  assert.equal(kora1.mode, "border_confirmed");

  // Distant Begur / Garvebhavipalya in 560068 (~6 km south) -> rejected as waitlist!
  const begur = evaluateServiceZone({ pincode: "560068", lat: 12.874, lng: 77.624, area: "Begur" }, FALLBACK_SERVICE_ZONES);
  assert.equal(begur.serviceable, false);
  assert.equal(begur.mode, "waitlist");

  // Haralur Road locality in 560068 -> border_confirmed!
  const haralur = evaluateServiceZone({ pincode: "560068", locality: "Haralur Road" }, FALLBACK_SERVICE_ZONES);
  assert.equal(haralur.serviceable, true);
  assert.equal(haralur.mode, "border_confirmed");

  // Inactive Bengaluru zone (Indiranagar 560038) -> waitlist
  const indiranagar = evaluateServiceZone({ pincode: "560038" }, FALLBACK_SERVICE_ZONES);
  assert.equal(indiranagar.serviceable, false);
  assert.equal(indiranagar.mode, "waitlist");
  assert.equal(indiranagar.zone?.slug, "indiranagar");

  assert.ok(haversineKm(12.9121, 77.6446, 12.9121, 77.6446) === 0);
});

test("Tweak #5: fallback catalog & seed catalog parity for nursing/quote_required services", () => {
  const seedCodes = SERVICES.map((s) => s.code);
  const fallbackCodes = FALLBACK_SERVICES.map((s) => s.code);
  assert.deepEqual(fallbackCodes, seedCodes);

  for (const code of ["INJECTION", "IV_DRIP", "WOUND_CARE", "BLOOD_TEST"]) {
    const svc = FALLBACK_SERVICES.find((s) => s.code === code);
    assert.ok(svc, `${code} present in FALLBACK_SERVICES`);
    assert.equal(svc.pricingMode, "quote_required");
    assert.equal(svc.requiresRx, true);
    assert.equal(svc.price, 0);
  }
  assert.equal(FALLBACK_PACKAGES.length, 4);
  assert.equal(FALLBACK_SERVICE_ZONES.filter((z) => z.isActive).length, 5);
  assert.equal(FALLBACK_SERVICE_ZONES.filter((z) => !z.isActive).length, 6);
});

test("Tweak #4 & TPG 2020: MBBS-only doctor accepted; missing creds/consent/ECG/Schedule X hard-blocked", () => {
  // Seed has at least one MBBS-only doctor and one MBBS+MD doctor
  assert.ok(DOCTORS.some((d) => d.qualifications === "MBBS" && Boolean(d.registrationNo)));
  assert.ok(DOCTORS.some((d) => d.qualifications?.includes("MD") && Boolean(d.registrationNo)));

  const mbbsDoctor = {
    name: "Dr. Vikram Shetty",
    qualifications: "MBBS",
    registrationNo: "KMC-91402",
    councilName: "Karnataka Medical Council",
  };
  const validConsent = { granted: true, consentedBy: "patient" as const, capturedAt: new Date().toISOString() };

  // MBBS alone PASSES publish validation!
  const ok = validateClinicalPublish({
    doctor: mbbsDoctor,
    telemedConsent: validConsent,
    hasCapturedEcg: true,
    ecgSignedOff: true,
    ecgInterpretation: "Normal sinus rhythm at 74 bpm reviewed by physician.",
    diagnosis: "Essential hypertension",
    prescription: [{ medicine: "Telmisartan 40 mg", dosage: "1 tab", frequency: "OD", duration: "30 days" }],
  });
  assert.equal(ok.annotatedPrescription[0].schedule, "list_b");

  // Missing registrationNo blocked
  assert.throws(
    () =>
      validateClinicalPublish({
        doctor: { ...mbbsDoctor, registrationNo: "" },
        telemedConsent: validConsent,
        hasCapturedEcg: false,
        diagnosis: "Viral fever",
      }),
    (err: { code?: string }) => err.code === "doctor_credentials_incomplete",
  );

  // Missing telemedConsent blocked
  assert.throws(
    () =>
      validateClinicalPublish({
        doctor: mbbsDoctor,
        telemedConsent: null,
        hasCapturedEcg: false,
        diagnosis: "Viral fever",
      }),
    (err: { code?: string }) => err.code === "telemed_consent_required",
  );

  // Captured ECG without doctor sign-off blocked
  assert.throws(
    () =>
      validateClinicalPublish({
        doctor: mbbsDoctor,
        telemedConsent: validConsent,
        hasCapturedEcg: true,
        ecgSignedOff: false,
        ecgInterpretation: "",
        diagnosis: "Palpitations",
      }),
    (err: { code?: string }) => err.code === "ecg_signoff_required",
  );

  // Schedule X / NDPS hard-blocked
  assert.throws(
    () =>
      validateClinicalPublish({
        doctor: mbbsDoctor,
        telemedConsent: validConsent,
        hasCapturedEcg: false,
        diagnosis: "Insomnia",
        prescription: [{ medicine: "Alprazolam 0.5 mg", dosage: "1 tab", frequency: "HS", duration: "5 days" }],
      }),
    (err: { code?: string; status?: number }) => err.code === "prohibited_medication" && err.status === 422,
  );

  // Formulary classifications
  assert.equal(classifyPrescriptionItem({ medicine: "Morphine 10 mg", dosage: "1 tab" }).schedule, "prohibited");
  assert.equal(classifyPrescriptionItem({ medicine: "Paracetamol 650 mg", dosage: "1 tab" }).schedule, "list_o");
  assert.equal(classifyPrescriptionItem({ medicine: "Azithromycin 500 mg", dosage: "1 tab" }).schedule, "list_a");
  assert.equal(classifyPrescriptionItem({ medicine: "Inj Ceftriaxone 1g", route: "IV", dosage: "1 vial" }).schedule, "injectable");
  assert.equal(validatePrescriptionList([{ medicine: "Tramadol 50 mg", dosage: "1 tab", frequency: "SOS", duration: "3 days" }]).valid, false);
});

test("Bug #11: NEWS2 calculation & critical clinical red-flag thresholds", () => {
  const normal = evaluateClinicalAlerts({ bpSystolic: 118, bpDiastolic: 76, heartRate: 72, spo2: 98, sugar: 95, temperatureF: 98.4, respiratoryRate: 16 });
  assert.equal(normal.news2Score, 0);
  assert.equal(normal.highestSeverity, "none");
  assert.equal(normal.alerts.length, 0);

  const crisis = evaluateClinicalAlerts({
    bpSystolic: 196,
    bpDiastolic: 124,
    spo2: 88,
    sugar: 52,
    heartRate: 138,
    temperatureF: 103.1,
    respiratoryRate: 28,
  });
  assert.equal(crisis.highestSeverity, "critical");
  assert.ok(crisis.news2Score >= 7, `expected NEWS2 >= 7, got ${crisis.news2Score}`);
  const codes = new Set(crisis.alerts.map((a) => a.code));
  assert.ok(codes.has("BP_HYPERTENSIVE_CRISIS"));
  assert.ok(codes.has("SPO2_CRITICAL_HYPOXIA"));
  assert.ok(codes.has("SUGAR_CRITICAL_HYPOGLYCEMIA"));
  assert.ok(codes.has("HR_SEVERE_TACHYCARDIA"));
  assert.ok(codes.has("TEMP_HIGH_PYREXIA"));
  assert.ok(codes.has("RR_CRITICAL_HIGH"));
  assert.ok(codes.has("NEWS2_HIGH_RISK"));

  const shock = evaluateClinicalAlerts({ bpSystolic: 84, bpDiastolic: 54, heartRate: 40, sugar: 390 });
  const shockCodes = new Set(shock.alerts.map((a) => a.code));
  assert.ok(shockCodes.has("BP_HYPOTENSION"));
  assert.ok(shockCodes.has("HR_SEVERE_BRADYCARDIA"));
  assert.ok(shockCodes.has("SUGAR_CRITICAL_HYPERGLYCEMIA"));

  assert.equal(computeNews2({ consciousness: "confusion" }).hasSingleParameter3, true);
});

test("Bug #2 & #5: status machine enforces doctor-only report completion, doctor consult start, and en_route reassign", () => {
  const baseBooking = {
    id: "00000000-0000-0000-0000-000000000001",
    customer: "cust-1",
    nurse: "nurse-1",
    doctor: "doc-1",
    status: "reporting",
  } as unknown as Booking;

  // Admin cannot complete from reporting
  assert.throws(
    () => assertTransition({ booking: baseBooking, to: "completed", user: { id: "admin-1", role: "admin" }, via: "status" }),
    (err: { status?: number; code?: string }) => err.status === 403 && err.code === "role_not_allowed",
  );
  // Doctor cannot complete via bare /status; must use /report
  assert.throws(
    () => assertTransition({ booking: baseBooking, to: "completed", user: { id: "doc-1", role: "doctor" }, via: "status" }),
    (err: { status?: number; code?: string }) => err.status === 409 && err.code === "invalid_transition",
  );
  // Doctor completing via report succeeds
  assert.doesNotThrow(() =>
    assertTransition({ booking: baseBooking, to: "completed", user: { id: "doc-1", role: "doctor" }, via: "report" }),
  );
  // Doctor can transition testing -> consult
  assert.doesNotThrow(() =>
    assertTransition({ booking: { ...baseBooking, status: "testing" }, to: "consult", user: { id: "doc-1", role: "doctor" }, via: "status" }),
  );
  // Admin can reassign during en_route
  assert.doesNotThrow(() =>
    assertTransition({ booking: { ...baseBooking, status: "en_route" }, to: "assigned", user: { id: "admin-1", role: "admin" }, via: "assign" }),
  );
  // Admin cannot reassign after arrived
  assert.throws(
    () => assertTransition({ booking: { ...baseBooking, status: "arrived" }, to: "assigned", user: { id: "admin-1", role: "admin" }, via: "assign" }),
    (err: { status?: number }) => err.status === 409,
  );
});

test("Decision D6: 2-tier Admin PHI masking & 15-minute Break-Glass token verification", () => {
  const fullBooking = {
    id: "booking-123",
    code: "NV-1099",
    customer: { id: "c1", name: "Rahul Mehta", role: "customer" },
    patient: { name: "Rahul Mehta", age: 42, gender: "male", relation: "self" },
    address: { id: "a1", label: "Home", line1: "27th Main", area: "HSR Layout", city: "Bengaluru", pincode: "560102", lat: 12.9121, lng: 77.6446 },
    serviceCodes: ["BP", "ECG", "CONSULT"],
    scheduledDate: "2026-11-29",
    slot: "09:00-10:00",
    amount: 1499,
    payment: { status: "paid", method: "upi" },
    status: "completed",
    timeline: [],
    vitals: { bpSystolic: 192, bpDiastolic: 122, spo2: 90, heartRate: 112 },
    ecg: { samples: [0.1, 0.2, 0.3], sampleRate: 250, heartRate: 112, rhythm: "Sinus tachycardia", interpretation: "Reviewed", capturedAt: "2026-11-29T04:00:00Z" },
    stethoscope: { heartRate: 112, findings: "S1 S2 normal", samples: [0.1, 0.5], capturedAt: "2026-11-29T04:05:00Z" },
    report: {
      diagnosis: "Hypertensive urgency",
      summary: "Private clinical SOAP note",
      prescription: [{ medicine: "Amlodipine 5 mg", dosage: "1 tab", frequency: "OD", duration: "14 days" }],
      advice: ["Low salt"],
      followUpNeeded: true,
      publishedAt: "2026-11-29T04:30:00Z",
    },
    highestAlertSeverity: "critical",
    news2Score: 8,
    followUpNeeded: true,
    createdAt: "2026-11-28T10:00:00Z",
    updatedAt: "2026-11-29T04:30:00Z",
  } as unknown as Booking;

  const masked = maskBookingForAdmin(fullBooking, { activeAlertsCount: 2 });
  assert.equal(masked.phiMasked, true);
  assert.equal(masked.highestAlertSeverity, "critical");
  assert.equal(masked.news2Score, 8);
  assert.equal(masked.activeAlertsCount, 2);
  assert.equal(masked.reportStatus, "published");
  assert.equal(masked.followUpNeeded, true);
  assert.equal(masked.vitals, null, "vitals PHI stripped");
  assert.equal(masked.ecg?.captured, true);
  assert.equal(masked.ecg?.samples, undefined, "ECG samples stripped");
  assert.equal(masked.ecg?.interpretation, undefined, "ECG interpretation stripped");
  assert.equal(masked.stethoscope?.captured, true);
  assert.equal(masked.stethoscope?.findings, undefined, "Stethoscope findings stripped");
  assert.equal(masked.report?.diagnosis, undefined, "Diagnosis stripped");
  assert.equal(masked.report?.prescription, undefined, "Prescription stripped");
  assert.equal(masked.report?.publishedAt, "2026-11-29T04:30:00Z");

  const now = 1_700_000_000_000;
  const { unlockToken } = createBreakGlassToken({ adminId: "admin-1", bookingId: "booking-123", now });
  assert.equal(verifyBreakGlassToken(unlockToken, { adminId: "admin-1", bookingId: "booking-123", now: now + 5 * 60_000 }), true);
  assert.equal(verifyBreakGlassToken(unlockToken, { adminId: "admin-2", bookingId: "booking-123", now }), false);
  assert.equal(verifyBreakGlassToken(unlockToken, { adminId: "admin-1", bookingId: "booking-999", now }), false);
  assert.equal(verifyBreakGlassToken(unlockToken, { adminId: "admin-1", bookingId: "booking-123", now: now + 16 * 60_000 }), false);
  assert.equal(verifyBreakGlassToken(`${unlockToken}tampered`, { adminId: "admin-1", bookingId: "booking-123", now }), false);
});

test("PDF report generator & SHA-256 canonical sealing produce a valid, uncluttered prescription PDF", () => {
  const hash1 = sha256Canonical({ b: 2, a: 1 });
  const hash2 = sha256Canonical({ a: 1, b: 2 });
  assert.equal(hash1, hash2);
  assert.equal(canonicalJson({ z: 1, a: 2 }), '{"a":2,"z":1}');

  const pdf = generateClinicalReportPdf({
    reportCode: "NV-2042",
    version: 1,
    signedAt: "2026-11-28T12:00:00.000Z",
    contentSha256: hash1,
    doctor: {
      name: "Dr. Vikram Shetty",
      qualifications: "MBBS",
      registrationNo: "KMC-91402",
      councilName: "Karnataka Medical Council",
      specialization: "General Physician",
    },
    nurse: { name: "Kavya Reddy", qualifications: "GNM, BLS certified" },
    patient: { name: "Rahul Mehta", age: 42, gender: "male", relation: "self", phone: "9876543210" },
    visit: { scheduledDate: "2026-11-28", slot: "09:00-10:00", addressSummary: "HSR Layout, Bengaluru, 560102", telemedConsentAt: "2026-11-28T09:20:00Z" },
    vitals: { bpSystolic: 132, bpDiastolic: 84, heartRate: 76, spo2: 98, sugar: 102, sugarType: "fasting" },
    ecg: { heartRate: 76, rhythm: "Normal sinus rhythm", interpretation: "Normal sinus rhythm reviewed by doctor." },
    diagnosis: "Mild essential hypertension",
    icd10Codes: ["I10"],
    summary: "Patient stable, BP mildly elevated.",
    prescription: [{ medicine: "Telmisartan 40 mg", dosage: "1 tablet", frequency: "Once daily", duration: "30 days", schedule: "list_b" }],
    advice: ["Limit dietary salt", "Daily brisk walk"],
    followUp: "Review in 4 weeks",
  });

  // WinAnsi text: one byte per character, so latin1 decoding reads "·" and "½" back exactly.
  const text = pdf.toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
  assert.ok(text.includes("/Encoding /WinAnsiEncoding"));
  assert.ok(text.includes("(Nivar Health)"));
  assert.ok(text.includes("(Dr. Vikram Shetty)"));
  assert.ok(text.includes("Reg. No. KMC-91402"));
  assert.ok(text.includes("Karnataka Medical Council"));
  assert.ok(text.includes("Sugar \\(fasting\\)"), "parentheses are escaped once in the PDF stream");
  assert.ok(!text.includes("\\\\\\("), "parentheses must not be double-escaped in PDF stream");
  assert.ok(text.includes("(Telmisartan 40 mg)"), "medicine names keep their normal case");
  assert.ok(!text.includes("TELMISARTAN"));
  assert.ok(text.includes("(1-0-0-0)"), "legacy 'Once daily' reads as the four-slot pattern");
  assert.ok(text.includes("(Morning)"), "plain-words schedule sits under the pattern");
  assert.ok(text.includes("1-0-0-1 = Morning · Afternoon · Evening · Night"), "one legend under the table");
  assert.ok(text.includes(`Seal ${formatSealId(hash1)}`), "quiet Seal ID must appear in footer");
  assert.ok(text.includes(`sha256:${hash1}`), "full digest is kept in the document metadata");
  assert.ok(text.includes("Home visit nurse: Kavya Reddy"));
  for (const clutter of ["TPG", "Annexure", "WHEN TO SEEK EMERGENCY CARE", "Consent", "list_b", "LIST_B", "Urgent:"]) {
    assert.ok(!text.includes(clutter), `prescription must not print "${clutter}"`);
  }
});

test("Prescription PDF: emergency line, SOS / legacy BD dosing, hidden PO route and repeated table header on page 2", () => {
  const base = {
    reportCode: "SHC-4K7Q2-RX2",
    version: 2,
    isAddendum: true,
    addendumReason: "Post-Test Review Rx",
    signedAt: "2026-12-06T05:12:00.000Z",
    contentSha256: "9f4c2a1b8e7d6c5a00112233445566778899aabbccddeeff001122334f1b2e3d",
    doctor: { name: "Dr. Ananya Nair", qualifications: "MBBS, MD", registrationNo: "KMC-82419", councilName: "State Medical Council" },
    patient: { name: "Sunita Gupta", age: 62, gender: "female" },
    visit: { scheduledDate: "2026-12-06", slot: "Society Health Camp", addressSummary: "Prestige Lakeside, Bengaluru" },
    soap: { chiefComplaint: "Headache for 2 weeks", assessment: "Essential hypertension", plan: "Start BP tablet." },
    diagnosis: "Essential hypertension",
    summary: "Post-Test Review Rx issued during Prestige Lakeside Health Camp.",
    advice: [],
  };

  const one = generateClinicalReportPdf({
    ...base,
    emergencyReferral: true,
    prescription: [
      { medicine: "Metformin 500 mg", dosage: "1 tablet", frequency: "BD", timing: "With food", duration: "1 month", route: "PO" },
      { medicine: "Paracetamol 650 mg", dosage: "1 tablet", frequency: "SOS", timing: "After food", duration: "5 days" },
      { medicine: "Spironolactone 25 mg", dosage: "1 tablet", frequency: "1/2-0-0-1/2", duration: "30 days" },
    ],
  }).toString("latin1");
  assert.ok(one.includes("Urgent: go to the nearest hospital emergency now. Call 108 or 112."));
  assert.ok(one.includes("(1-0-0-1)") && one.includes("(Morning and night)"), "legacy BD reads as 1-0-0-1, morning and night");
  assert.ok(one.includes("(SOS)") && one.includes("(Only when needed)"));
  assert.ok(one.includes("(½-0-0-½)"), "half doses print as the WinAnsi one-half glyph");
  assert.ok(one.includes("(With food)") && one.includes("(1 month)"));
  assert.ok(!/\(PO\)|\bPO\b/.test(one), "route codes are never printed");
  assert.ok(one.includes("(Post-Test Review)"), "camp Rx stage shows under the Rx number");
  assert.ok(!one.includes("issued during"), "generated camp placeholder summary is not printed");
  assert.ok(!one.includes("State Medical Council"), "generic council fallback is not printed");
  assert.ok(one.includes("(Start BP tablet.)"), "a distinct plan is kept");
  assert.equal((one.match(/\(Diagnosis\)/g) ?? []).length, 1);
  assert.ok(!one.includes("(Assessment)"), "assessment equal to the diagnosis is not repeated");
  assert.ok(one.includes("/Count 1"));

  const many = generateClinicalReportPdf({
    ...base,
    prescription: Array.from({ length: 16 }, (_, i) => ({
      medicine: `Medicine number ${i + 1} with a fairly long brand and strength name 500 mg`,
      dosage: "1 tablet",
      frequency: i % 2 ? "1-0-0-1" : "0-0-0-1",
      timing: "After food",
      duration: "30 days",
    })),
  }).toString("latin1");
  assert.ok(many.includes("/Count 2"), "many medicines flow onto a second page");
  assert.equal((many.match(/\(Medicine\)/g) ?? []).length, 2, "table header repeats on the continuation page");
  assert.ok(many.includes("Page 2 of 2"));
  assert.ok(many.includes("Sunita Gupta · SHC-4K7Q2-RX2 · continued"));
});

test("Tweak #3: Rx upload MIME/size validation, rate limiter, and 15-min slot hold TTL exclusion", () => {
  assert.equal(validateRxFile("image/jpeg", 1024).ok, true);
  assert.equal(validateRxFile("image/png", MAX_RX_IMAGE_BYTES).ok, true);
  assert.equal(validateRxFile("application/pdf", MAX_RX_PDF_BYTES).ok, true);

  const badType = validateRxFile("image/svg+xml", 256);
  assert.equal(badType.ok, false);
  assert.equal(!badType.ok && badType.code, "unsupported_file_type");

  const bigImg = validateRxFile("image/jpeg", MAX_RX_IMAGE_BYTES + 1);
  assert.equal(bigImg.ok, false);
  assert.equal(!bigImg.ok && bigImg.code, "file_too_large");

  const bigPdf = validateRxFile("application/pdf", MAX_RX_PDF_BYTES + 1);
  assert.equal(bigPdf.ok, false);
  assert.equal(!bigPdf.ok && bigPdf.code, "file_too_large");

  resetRateLimitsForTest();
  const t0 = 1_700_000_000_000;
  assert.equal(checkSlidingRateLimit("rx:1.2.3.4", { limit: 2, windowMs: 60_000, now: t0 }).allowed, true);
  assert.equal(checkSlidingRateLimit("rx:1.2.3.4", { limit: 2, windowMs: 60_000, now: t0 + 1000 }).allowed, true);
  assert.equal(checkSlidingRateLimit("rx:1.2.3.4", { limit: 2, windowMs: 60_000, now: t0 + 2000 }).allowed, false);
  assert.equal(checkSlidingRateLimit("rx:1.2.3.4", { limit: 2, windowMs: 60_000, now: t0 + 61_000 }).allowed, true);

  // 15-min prepaid hold TTL
  const nowMs = Date.parse("2026-11-28T12:00:00.000Z");
  assert.equal(countsTowardSlotCapacity({ status: "cancelled" }, nowMs), false);
  assert.equal(
    countsTowardSlotCapacity({ status: "pending_payment", payment_expires_at: "2026-11-28T11:59:00.000Z" }, nowMs),
    false,
    "expired pending_payment hold must not block slot capacity",
  );
  assert.equal(
    countsTowardSlotCapacity({ status: "pending_payment", payment_expires_at: "2026-11-28T12:14:00.000Z" }, nowMs),
    true,
    "active pending_payment hold counts toward slot capacity",
  );
  assert.equal(countsTowardSlotCapacity({ status: "confirmed", payment_expires_at: null }, nowMs), true);
});

test("Stage C regressions: SingleChecks/JSON-LD fixed-price filter, border pincode without synthetic coords, Realtime mergeBooking, and RedFlagBanner resolution", () => {
  // #1 & #2: Fixed-price single checks never include ₹0 quote_required nursing/lab services
  const fixedChecks = FALLBACK_SERVICES.filter(
    (s) => s.code !== "CONSULT" && s.pricingMode !== "quote_required" && s.price > 0,
  );
  assert.equal(fixedChecks.length, 6);
  assert.equal(Math.min(...fixedChecks.map((s) => s.price)), 99);
  assert.ok(fixedChecks.every((s) => !["INJECTION", "IV_DRIP", "WOUND_CARE", "BLOOD_TEST"].includes(s.code)));

  // #7: Editing pincode to a border pincode (560103/560068) with area "HSR Layout" and NO GPS coords must NOT auto-pass
  const border560103 = evaluateServiceZone({ pincode: "560103", area: "HSR Layout" }, FALLBACK_SERVICE_ZONES);
  assert.equal(border560103.serviceable, false);
  assert.equal(border560103.mode, "border_needs_location");
  const border560068 = evaluateServiceZone({ pincode: "560068", area: "HSR Layout" }, FALLBACK_SERVICE_ZONES);
  assert.equal(border560068.serviceable, false);
  assert.equal(border560068.mode, "border_needs_location");

  // #3: mergeBooking preserves ECG/stethoscope samples, alerts, and clinicalReport across lite broadcasts
  const capturedAt = "2026-11-28T10:00:00.000Z";
  const prevBooking = {
    id: "b-merge-1",
    customer: { id: "c-1", name: "Rahul Mehta", role: "customer" },
    ecg: { samples: [0.1, 0.8, -0.2], sampleRate: 250, heartRate: 78, rhythm: null, interpretation: null, capturedAt },
    stethoscope: { samples: [0.2, 0.6], heartRate: 78, findings: "S1 S2 normal", capturedAt },
    alerts: [
      {
        id: "al-1",
        bookingId: "b-merge-1",
        source: "vitals",
        severity: "critical",
        code: "BP_HYPERTENSIVE_CRISIS",
        message: "Critical BP 192/122",
        createdAt: capturedAt,
        resolvedAt: null,
      },
    ],
    activeAlertsCount: 1,
    highestAlertSeverity: "critical",
    news2Score: 6,
  } as unknown as Booking;

  const liteBroadcast = {
    id: "b-merge-1",
    customer: "c-1",
    ecg: { sampleRate: 250, heartRate: 78, rhythm: null, interpretation: null, capturedAt },
    stethoscope: { heartRate: 78, findings: "S1 S2 normal", capturedAt },
    highestAlertSeverity: "critical",
    news2Score: 6,
  } as unknown as Booking;

  const { booking: merged, stale } = mergeBooking(prevBooking, liteBroadcast);
  assert.equal(stale, false);
  assert.deepEqual(merged.ecg?.samples, [0.1, 0.8, -0.2], "ECG samples preserved across lite broadcast");
  assert.deepEqual(merged.stethoscope?.samples, [0.2, 0.6], "Stethoscope samples preserved across lite broadcast");
  assert.equal(merged.alerts?.length, 1, "open alerts preserved across SOAP autosave broadcast");
  assert.equal(merged.activeAlertsCount, 1);

  // When severity changes on a lite broadcast without alerts, stale=true triggers reload
  const severityChanged = mergeBooking(prevBooking, { ...liteBroadcast, highestAlertSeverity: "none", news2Score: 1 } as unknown as Booking);
  assert.equal(severityChanged.stale, true);

  // #4: PHI-masked broadcast to Admin must NEVER retain unmasked waveforms from prior state
  const adminMasked = mergeBooking(prevBooking, { ...liteBroadcast, phiMasked: true, ecg: { captured: true, capturedAt } } as unknown as Booking);
  assert.equal(adminMasked.booking.ecg?.samples, undefined);

  // #5: RedFlagBanner transitions cleanly from active STAT -> resolved once all server alerts are acknowledged
  const activeState = resolveRedFlagBannerState({
    vitals: { bpSystolic: 196, bpDiastolic: 124, spo2: 89 },
    ecg: null,
    highestAlertSeverity: "critical",
    news2Score: 8,
    alerts: prevBooking.alerts,
  });
  assert.equal(activeState.kind, "critical");

  const resolvedState = resolveRedFlagBannerState({
    vitals: { bpSystolic: 196, bpDiastolic: 124, spo2: 89 },
    ecg: null,
    highestAlertSeverity: "none",
    news2Score: 8,
    alerts: [
      {
        ...prevBooking.alerts![0],
        acknowledgedBy: "doc-1",
        acknowledgedAt: "2026-11-28T10:05:00.000Z",
        resolvedAt: "2026-11-28T10:05:00.000Z",
        resolutionNote: "[acknowledged] Reviewed on video, stable",
      },
    ],
  });
  assert.equal(resolvedState.kind, "resolved", "acknowledged alerts must not stay stuck in STAT critical state");
  if (resolvedState.kind === "resolved") {
    assert.equal(resolvedState.resolvedCount, 1);
    assert.match(resolvedState.lastResolved.resolutionNote ?? "", /Reviewed on video/);
  }
});

test("Live-QA polish: graceful offline fallback detection & IST-safe fallback slots", () => {
  resetOfflineCooldownForTest();
  assert.equal(isLocalSupabaseUrl("http://127.0.0.1:8000"), true);
  assert.equal(isLocalSupabaseUrl("http://localhost:54321"), true);
  assert.equal(isLocalSupabaseUrl(undefined), true);
  assert.equal(isLocalSupabaseUrl("https://abcxyz.supabase.co"), false);

  // Matches Error with cause, plain PostgrestError object, and missing env; never masks SQL/RLS errors
  assert.equal(
    isSupabaseUnreachableError(new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8000") })),
    true,
  );
  assert.equal(
    isSupabaseUnreachableError({ message: "TypeError: fetch failed", details: "ECONNREFUSED", hint: "", code: "" }),
    true,
  );
  assert.equal(
    isSupabaseUnreachableError({ message: "permission denied for table bookings", code: "42501" }),
    false,
  );

  // Future date returns all hourly slots (no express) all available
  const morningUtc = new Date("2026-11-28T04:30:00.000Z"); // 10:00 IST on 2026-11-28
  const tomorrowSlots = buildFallbackSlots("2026-11-29", morningUtc);
  assert.equal(tomorrowSlots.length, SLOTS.length);
  assert.equal(tomorrowSlots.every((s) => s.available && !s.express), true);

  // Today during operating hours (10:00 IST) includes Express slot with 35-55 min ETA
  const todayMorning = buildFallbackSlots("2026-11-28", morningUtc);
  assert.equal(todayMorning[0].slot, "express");
  assert.equal(todayMorning[0].express, true);
  assert.equal(todayMorning[0].available, true);
  assert.equal(todayMorning[0].expressEtaMin, 35);
  assert.equal(todayMorning[0].expressEtaMax, 55);

  // Today after 19:00 IST (20:30 IST = 15:00Z) disables Express with clear reason when not in demo mode
  const lateUtc = new Date("2026-11-28T15:00:00.000Z");
  const todayLate = buildFallbackSlots("2026-11-28", lateUtc, { demo: false });
  assert.equal(todayLate[0].slot, "express");
  assert.equal(todayLate[0].available, false);
  assert.match(todayLate[0].reason ?? "", /7:00 AM to 7:00 PM IST/);
});

test("Supabase API key format support: opaque sb_publishable_/sb_secret_ keys omit Bearer header while legacy JWTs keep it", () => {
  assert.equal(isNewSupabaseApiKey("sb_publishable_abc123"), true);
  assert.equal(isNewSupabaseApiKey("sb_secret_xyz789"), true);
  assert.equal(isNewSupabaseApiKey("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig"), false);

  const secretHeaders = realtimeBroadcastHeaders("sb_secret_xyz789");
  assert.equal(secretHeaders.apikey, "sb_secret_xyz789");
  assert.equal("authorization" in secretHeaders, false);

  const legacyJwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig";
  const legacyHeaders = realtimeBroadcastHeaders(legacyJwt);
  assert.equal(legacyHeaders.apikey, legacyJwt);
  assert.equal(legacyHeaders.authorization, `Bearer ${legacyJwt}`);
});

test("V2 #4: multi-reading vitals auto-averaging (1, 2, 3 BP readings, discard toggle, multi-HR/SpO2/Temp)", () => {
  const t1 = "2026-11-29T04:00:00Z";
  const t2 = "2026-11-29T04:02:00Z";
  const t3 = "2026-11-29T04:04:00Z";

  // 1 reading fast path
  const bp1 = computeVitalsAverages({
    readings: { bp: [{ systolic: 126, diastolic: 82, arm: "left", posture: "seated", recordedAt: t1 }] },
  });
  assert.equal(bp1.bpSystolic, 126);
  assert.equal(bp1.bpDiastolic, 82);
  assert.equal(bp1.bpReadingCount, 1);
  assert.equal(formatBpReadingsBreakdown(bp1), null);

  // 2 readings + AHA/ESH variance alert (>=10 mmHg systolic diff)
  const bp2Input = [
    { systolic: 146, diastolic: 92, recordedAt: t1 },
    { systolic: 132, diastolic: 84, recordedAt: t2 },
  ];
  const variance = checkBpVariance(bp2Input);
  assert.equal(variance.flagged, true);
  assert.equal(variance.diffSystolic, 14);
  const bp2 = computeVitalsAverages({ readings: { bp: bp2Input } });
  assert.equal(bp2.bpSystolic, 139);
  assert.equal(bp2.bpDiastolic, 88);
  assert.equal(bp2.bpReadingCount, 2);

  // 3 readings rounded average + breakdown string
  const bp3 = computeVitalsAverages({
    readings: {
      bp: [
        { systolic: 138, diastolic: 88, recordedAt: t1 },
        { systolic: 134, diastolic: 84, recordedAt: t2 },
        { systolic: 132, diastolic: 82, recordedAt: t3 },
      ],
      heartRate: [
        { value: 78, recordedAt: t1 },
        { value: 74, recordedAt: t2 },
      ],
      spo2: [
        { value: 97, recordedAt: t1 },
        { value: 99, recordedAt: t2 },
      ],
      temperatureF: [
        { value: 98.4, recordedAt: t1 },
        { value: 98.7, recordedAt: t2 },
      ],
    },
  });
  assert.equal(bp3.bpSystolic, 135); // (138+134+132)/3 = 134.67 -> 135
  assert.equal(bp3.bpDiastolic, 85); // (88+84+82)/3 = 84.67 -> 85
  assert.equal(bp3.bpReadingCount, 3);
  assert.equal(bp3.heartRate, 76);
  assert.equal(bp3.spo2, 98);
  assert.equal(bp3.temperatureF, 98.6); // 98.55 -> 98.6
  assert.equal(formatBpReadingsBreakdown(bp3), "avg of 3: 138/88, 134/84, 132/82");
  assert.equal(formatScalarReadingsBreakdown(bp3.readings?.spo2), "avg of 2: 97, 99");

  // Discard toggle excludes R1 white-coat spike from average while preserving auditability
  const bpDiscarded = computeVitalsAverages({
    readings: {
      bp: [
        { systolic: 184, diastolic: 112, recordedAt: t1, discarded: true },
        { systolic: 132, diastolic: 84, recordedAt: t2 },
        { systolic: 130, diastolic: 82, recordedAt: t3 },
      ],
    },
  });
  assert.equal(bpDiscarded.bpSystolic, 131);
  assert.equal(bpDiscarded.bpDiastolic, 83);
  assert.equal(bpDiscarded.bpReadingCount, 2);
  assert.equal(bpDiscarded.readings?.bp?.length, 3, "discarded reading preserved for audit");

  // Peak reading detection preserves transient crisis spike note in Stage 2 alert
  const transientSpike = computeVitalsAverages({
    readings: {
      bp: [
        { systolic: 184, diastolic: 112, recordedAt: t1 },
        { systolic: 162, diastolic: 98, recordedAt: t2 },
      ],
    },
  });
  assert.equal(transientSpike.bpSystolic, 173);
  assert.equal(getPeakBpReading(transientSpike)?.systolic, 184);
  const evalSpike = evaluateClinicalAlerts(transientSpike);
  assert.ok(evalSpike.alerts.some((a) => a.code === "BP_STAGE2_ELEVATED" && a.message.includes("184/112")));
});

test("V2 #3 & #7: bedside-actions presets cover all 12 clinical actions with lookup & urgencies", () => {
  assert.equal(BEDSIDE_ACTION_PRESETS.length, 12);
  const requiredCodes = [
    "REPEAT_BP_5M",
    "POSTURAL_BP",
    "RECHECK_SPO2",
    "CHECK_GRBS",
    "REPEAT_ECG",
    "LUNG_AUSCULTATION",
    "PEDAL_EDEMA_JVP",
    "NEURO_PUPIL_CHECK",
    "VERIFY_MED_STRIPS",
    "TEMP_RECHECK",
    "HYDRATION_ORAL",
    "ER_108_HANDOVER",
  ];
  for (const code of requiredCodes) {
    const preset = getBedsideAction(code);
    assert.ok(preset, `preset ${code} must exist`);
    assert.ok(preset.title.length >= 6);
    assert.ok(preset.rnInstruction.length >= 20);
  }
  assert.equal(getBedsideAction("ER_108_HANDOVER")?.urgency, "stat");
  assert.equal(getBedsideAction("NEURO_PUPIL_CHECK")?.urgency, "stat");
  assert.equal(getBedsideAction("UNKNOWN_CODE"), null);
});

test("V2 #14: DPDP PHI scrubber redacts phones, Aadhaar, ABHA, vitals, SOAP, tokens & sanitizes routes", () => {
  const dirtyText =
    "Patient +91 9876543210 email rahul@example.com ABHA 12-3456-7890-1234 Aadhaar 2345 6789 0123 token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.abcdefgh12345 url /reports/shared/secretToken99";
  const cleaned = scrubPhiString(dirtyText);
  assert.ok(!cleaned.includes("9876543210"));
  assert.ok(!cleaned.includes("rahul@example.com"));
  assert.ok(!cleaned.includes("12-3456-7890-1234"));
  assert.ok(!cleaned.includes("2345 6789 0123"));
  assert.ok(!cleaned.includes("eyJhbGci"));
  assert.ok(!cleaned.includes("secretToken99"));
  assert.ok(cleaned.includes("[REDACTED_PHONE]"));
  assert.ok(cleaned.includes("[REDACTED_EMAIL]"));
  assert.ok(cleaned.includes("[REDACTED_ABHA]"));
  assert.ok(cleaned.includes("[REDACTED_AADHAAR]"));
  assert.ok(cleaned.includes("[REDACTED_JWT]"));
  assert.ok(cleaned.includes("/reports/shared/:token"));

  const scrubbedObj = scrubPhiObject({
    bookingStatus: "consult",
    zoneSlug: "hsr-layout-core",
    patientName: "Rahul Mehta",
    vitals: { bpSystolic: 142, spo2: 96 },
    soap: { chiefComplaint: "Chest tightness" },
    authorization: "Bearer superSecretTokenValue12345",
    nested: { diagnosis: "Hypertension", safeCount: 3 },
  });
  assert.equal(scrubbedObj.bookingStatus, "consult");
  assert.equal(scrubbedObj.zoneSlug, "hsr-layout-core");
  assert.equal(scrubbedObj.patientName, "[REDACTED]");
  assert.equal(scrubbedObj.vitals, "[REDACTED]");
  assert.equal(scrubbedObj.soap, "[REDACTED]");
  assert.equal(scrubbedObj.authorization, "[REDACTED]");
  assert.equal(scrubbedObj.nested.diagnosis, "[REDACTED]");
  assert.equal(scrubbedObj.nested.safeCount, 3);

  assert.equal(
    sanitizeRoutePath("/doctor/consults/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03?token=abc#top"),
    "/doctor/consults/:id",
  );
  assert.equal(sanitizeRoutePath("/reports/shared/abcDEF12345?foo=1"), "/reports/shared/:token");
  assert.equal(isClinicalPhiRoute("/doctor/consults/123"), true);
  assert.equal(isClinicalPhiRoute("/nurse/visits/123"), true);
  assert.equal(isClinicalPhiRoute("/admin/bookings/123"), true);
  assert.equal(isClinicalPhiRoute("/reports/shared/tok"), true);
  assert.equal(isClinicalPhiRoute("/book"), false);

  // Analytics & Sentry builders scrub PHI deterministically
  const ph = sanitizePostHogEvent({
    event: "booking_confirmed",
    properties: {
      zone_slug: "hsr-layout-core",
      phone: "9876543210",
      diagnosis: "Fever",
      $pathname: "/app/bookings/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03",
    },
  });
  const props = ph?.properties as Record<string, unknown>;
  assert.equal(props.zone_slug, "hsr-layout-core");
  assert.equal(props.phone, "[REDACTED]");
  assert.equal(props.diagnosis, "[REDACTED]");
  assert.equal(props.$pathname, "/app/bookings/:id");

  const dsn = parseSentryDsn("https://pub123@o456.ingest.de.sentry.io/789");
  assert.ok(dsn);
  assert.equal(dsn.endpoint, "https://o456.ingest.de.sentry.io/api/789/envelope/");
  const envStr = buildSentryEnvelope(new Error("Failed for +91 9876543210"), dsn, {
    pathname: "/doctor/consults/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03",
    extra: { soap: "secret clinical note" },
  });
  assert.ok(!envStr.includes("9876543210"));
  assert.ok(!envStr.includes("secret clinical note"));
  assert.ok(envStr.includes("/doctor/consults/:id"));
});

test("V2 #15A & #15B: India Post DIGIPIN codec, Bengaluru maps fallback & video network quality", () => {
  // HSR Layout Bengaluru round-trip accuracy (< 0.0002 deg ~ 20m, spec is ~3.8m)
  const hsrLat = 12.9121;
  const hsrLng = 77.6446;
  const digipin = encodeDigipin(hsrLat, hsrLng);
  assert.ok(digipin, "HSR coordinates must produce a DIGIPIN");
  assert.match(digipin, /^[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{4}$/);
  assert.equal(isValidDigipin(digipin), true);

  const decoded = decodeDigipin(digipin);
  assert.ok(decoded);
  assert.ok(Math.abs(decoded.lat - hsrLat) < 0.0002, `lat drift too large: ${decoded.lat}`);
  assert.ok(Math.abs(decoded.lng - hsrLng) < 0.0002, `lng drift too large: ${decoded.lng}`);

  // Out-of-India bounds and malformed codes rejected
  assert.equal(encodeDigipin(51.5074, -0.1278), null); // London
  assert.equal(isValidDigipin("INVALID-CODE"), false);
  assert.equal(decodeDigipin("000-000-0000"), null);

  // Autocomplete & ETA fallbacks
  const hsrSuggestions = fallbackBengaluruSuggestions("560102");
  assert.ok(hsrSuggestions.length >= 3);
  assert.equal(hsrSuggestions[0].pincode, "560102");
  const digipinSuggestion = fallbackBengaluruSuggestions(digipin);
  assert.equal(digipinSuggestion.length, 1);
  assert.ok(digipinSuggestion[0].primaryText.includes(digipin));

  const eta2w = fallbackRouteEta({ lat: 12.9121, lng: 77.6446 }, { lat: 12.9352, lng: 77.6245 }, "two_wheeler");
  const etaCar = fallbackRouteEta({ lat: 12.9121, lng: 77.6446 }, { lat: 12.9352, lng: 77.6245 }, "drive");
  assert.ok(eta2w.distanceKm > 2 && eta2w.durationMin > 0);
  assert.ok(etaCar.durationMin >= eta2w.durationMin);

  // Video network quality tiers
  assert.equal(classifyNetworkQuality({ rttMs: 65, packetLossPct: 0.2 }), "good");
  assert.equal(classifyNetworkQuality({ rttMs: 260, packetLossPct: 1.0 }), "fair");
  assert.equal(classifyNetworkQuality({ rttMs: 520, packetLossPct: 1.0 }), "poor");
  assert.equal(classifyNetworkQuality({ rttMs: 110, packetLossPct: 9.5 }), "poor");
});

test("V2 #5 & #6: prescription PDF renders plain four-slot dosing, averaged vitals & quiet Seal ID", () => {
  assert.equal(formatDosageSchedule("BD").pattern, "1 - 0 - 1");
  assert.equal(formatDosageSchedule("TDS").pattern, "1 - 1 - 1");
  assert.equal(formatDosageSchedule("OD").pattern, "1 - 0 - 0");
  assert.equal(formatDosageSchedule("HS").pattern, "0 - 0 - 1");
  assert.equal(formatDosageSchedule("1-0-1").pattern, "1 - 0 - 1");
  assert.equal(formatDosageSchedule("SOS").pattern, "SOS");
  assert.equal(formatSealId("9f4c2a1b8e7d6c5a00112233445566778899aabbccddeeff001122334f1b2e3d"), "NV-9F4C-2E3D");

  const vitalsAvg = computeVitalsAverages({
    readings: {
      bp: [
        { systolic: 138, diastolic: 88, recordedAt: "2026-11-29T04:00:00Z" },
        { systolic: 134, diastolic: 84, recordedAt: "2026-11-29T04:02:00Z" },
        { systolic: 132, diastolic: 82, recordedAt: "2026-11-29T04:04:00Z" },
      ],
    },
    heartRate: 76,
    spo2: 98,
  });

  const sha = "9f4c2a1b8e7d6c5a00112233445566778899aabbccddeeff001122334f1b2e3d";
  const pdf = generateClinicalReportPdf({
    reportCode: "NV-3011",
    version: 1,
    signedAt: "2026-11-29T05:00:00.000Z",
    contentSha256: sha,
    doctor: {
      name: "Dr. Ananya Nair",
      qualifications: "MBBS, MD",
      registrationNo: "KMC-82419",
      councilName: "Karnataka Medical Council",
      specialization: "Internal Medicine",
    },
    patient: { name: "Sunita Gupta", age: 62, gender: "female", relation: "parent" },
    visit: { scheduledDate: "2026-11-29", slot: "09:00-10:00", addressSummary: "HSR Layout, Bengaluru, 560102" },
    vitals: vitalsAvg,
    diagnosis: "Essential hypertension",
    icd10Codes: ["I10"],
    summary: "Stable on antihypertensive therapy.",
    prescription: [
      {
        medicine: "Metformin 500 mg",
        genericName: "Metformin Hydrochloride",
        dosage: "1 tab",
        frequency: "BD",
        timing: "After food",
        route: "Oral",
        duration: "30 days",
      },
    ],
    advice: ["Low-salt diet"],
    followUp: "Review in 4 weeks",
  });

  const raw = pdf.toString("latin1");
  assert.ok(raw.startsWith("%PDF-1.4\n"));
  assert.ok(raw.trimEnd().endsWith("%%EOF"));
  assert.ok(raw.includes("0.004 0.298 0.369 rg"), "Nivar teal is used for headings");
  assert.ok(raw.includes("(Metformin 500 mg)"), "medicine name keeps its normal case");
  assert.ok(raw.includes("(Metformin Hydrochloride)"), "generic name sits under the brand");
  assert.ok(raw.includes("(1-0-0-1)"), "legacy BD renders as the four-slot pattern");
  assert.ok(raw.includes("(Morning and night)"), "plain words sit under the pattern");
  assert.ok(raw.includes("(After food)"));
  assert.ok(!raw.includes("Oral"), "oral route is implied, never printed");
  assert.ok(raw.includes("135/85 mmHg \\(avg of 3\\)"), "averaged BP with its reading count");
  assert.ok(raw.includes("Seal NV-9F4C-2E3D"), "quiet Seal ID in the footer");
  assert.ok(!raw.includes("WHEN TO SEEK EMERGENCY CARE"), "no guideline block at the bottom");
});

test("V2 #1: notification priority inference, role-aware hrefs, and STAT-first clinical sorting", () => {
  assert.equal(inferNotificationPriority({ category: "clinical_alert", title: "Alert" }), "stat");
  assert.equal(inferNotificationPriority({ title: "CRITICAL ALERT · NV-1001" }), "stat");
  assert.equal(inferNotificationPriority({ category: "consult", title: "Ready" }), "action");
  assert.equal(inferNotificationPriority({ category: "payment", title: "Payment receipt confirmed" }), "info");

  assert.equal(inferNotificationHref("doctor", { bookingId: "b1" }), "/doctor/consults/b1");
  assert.equal(inferNotificationHref("nurse", { bookingId: "b1" }), "/nurse/visits/b1");
  assert.equal(inferNotificationHref("customer", { bookingId: "b1" }), "/app/bookings/b1");
  assert.equal(inferNotificationHref("admin", { bookingId: "b1" }), "/admin/bookings/b1");
  assert.equal(inferNotificationHref("admin", { leadId: "l1" }), "/admin/callbacks?status=new");
  assert.equal(inferNotificationHref("admin", { category: "feedback" }), "/admin/analytics?tab=feedback");

  const sorted = sortNotificationsByClinicalPriority([
    {
      id: "n1",
      userId: "u1",
      role: "doctor",
      priority: "info",
      category: "booking",
      title: "Routine update",
      body: "",
      readAt: null,
      createdAt: "2026-11-29T10:05:00Z",
    },
    {
      id: "n2",
      userId: "u1",
      role: "doctor",
      priority: "stat",
      category: "clinical_alert",
      title: "STAT BP crisis",
      body: "",
      readAt: null,
      createdAt: "2026-11-29T10:00:00Z",
    },
    {
      id: "n3",
      userId: "u1",
      role: "doctor",
      priority: "action",
      category: "consult",
      title: "Patient waiting",
      body: "",
      readAt: null,
      createdAt: "2026-11-29T10:02:00Z",
    },
  ]);
  assert.deepEqual(
    sorted.map((n) => n.id),
    ["n2", "n3", "n1"],
  );

  const grouped = groupNotifications(sorted);
  assert.equal(grouped.unreadCount, 3);
  assert.equal(grouped.statUnreadCount, 1);
  assert.equal(grouped.stat.length, 1);
  assert.equal(grouped.action.length, 1);
  assert.equal(grouped.info.length, 1);
});
