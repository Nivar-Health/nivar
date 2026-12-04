// End-to-end API integration tests for Stage A Platform Upgrade (requires local Supabase + Next.js test server).
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import {
  BookingTracker,
  PHONES,
  STAFF,
  UUID_RE,
  anon,
  as,
  customerToken,
  daysFromToday,
  fakeEcg,
  sampleBooking,
  serviceClient,
  staffToken,
  type Client,
  type Session,
} from "./helpers.ts";

const bookings = new BookingTracker();
const createdLeadIds: string[] = [];
const createdFileIds: string[] = [];

let customer: Session, otherCustomer: Session, admin: Session, priya: Session, kavya: Session, ananya: Session, vikram: Session;
let c: Client, a: Client, nPriya: Client, dAnanya: Client, dVikram: Client;

before(async () => {
  customer = await customerToken(PHONES.rahul);
  otherCustomer = await customerToken(PHONES.spare1);
  admin = await staffToken(STAFF.admin);
  priya = await staffToken(STAFF.priya);
  kavya = await staffToken(STAFF.kavya);
  ananya = await staffToken(STAFF.ananya);
  vikram = await staffToken(STAFF.vikram);

  c = as(customer.token);
  a = as(admin.token);
  nPriya = as(priya.token);
  dAnanya = as(ananya.token);
  dVikram = as(vikram.token);
});

// Per test, not per file: a customer may hold at most 2 unpaid pay-at-visit bookings at a time.
afterEach(() => bookings.cleanup());

after(async () => {
  const sb = serviceClient();
  if (createdLeadIds.length) await sb.from("leads").delete().in("id", createdLeadIds);
  if (createdFileIds.length) await sb.from("file_objects").delete().in("id", createdFileIds);
  // Ensure staff duty_status restored
  await sb.from("profiles").update({ duty_status: "available" }).in("id", [priya.user.id, kavya.user.id, ananya.user.id, vikram.user.id]);
});

test("zones API & border pincode precision + checkout out-of-zone / quote-required guards", async () => {
  const zonesRes = await anon.get("/api/zones");
  assert.equal(zonesRes.status, 200);
  const hsrZones = zonesRes.body.zones.filter((z: { pincodes: string[] }) => z.pincodes.includes("560102"));
  assert.equal(hsrZones.length, 1);

  const hsrCheck = await anon.post("/api/zones/check", { pincode: "560102" });
  assert.equal(hsrCheck.status, 200);
  assert.equal(hsrCheck.body.serviceable, true);
  assert.equal(hsrCheck.body.mode, "instant");

  const panathurCheck = await anon.post("/api/zones/check", { pincode: "560103", lat: 12.9369, lng: 77.7052 });
  assert.equal(panathurCheck.status, 200);
  assert.equal(panathurCheck.body.serviceable, false);
  assert.equal(panathurCheck.body.mode, "waitlist");

  const iblurCheck = await anon.post("/api/zones/check", { pincode: "560103", locality: "Iblur" });
  assert.equal(iblurCheck.status, 200);
  assert.equal(iblurCheck.body.serviceable, true);
  assert.equal(iblurCheck.body.mode, "border_confirmed");

  // Out-of-zone booking rejected with 422
  const outOfZone = await c.post(
    "/api/bookings",
    sampleBooking({
      serviceCodes: ["BP"],
      address: { label: "Home", line1: "100 Feet Rd", area: "Indiranagar", city: "Bengaluru", pincode: "560038", lat: 12.9719, lng: 77.6412 },
    }),
  );
  assert.equal(outOfZone.status, 422);
  assert.equal(outOfZone.body.error.code, "out_of_service_area");

  // Quote-required service rejected from self-serve checkout with 400
  const quoteSvc = await c.post("/api/bookings", sampleBooking({ serviceCodes: ["INJECTION"] }));
  assert.equal(quoteSvc.status, 400);
  assert.equal(quoteSvc.body.error.code, "quote_required_service");
});

test("Pay-at-Visit: immediate confirmation, 2-booking cap, and RN collect-payment + audit log", async () => {
  const date = daysFromToday(8);
  const b1 = await bookings.create(c, sampleBooking({ scheduledDate: date, slot: "09:00-10:00", serviceCodes: ["BP"], paymentMode: "pay_at_visit" }));
  assert.equal(b1.status, "confirmed");
  assert.equal(b1.paymentMode, "pay_at_visit");
  assert.equal(b1.payment.status, "pending");

  const b2 = await bookings.create(c, sampleBooking({ scheduledDate: date, slot: "10:00-11:00", serviceCodes: ["BP"], paymentMode: "pay_at_visit" }));
  assert.equal(b2.status, "confirmed");

  // 3rd concurrent unpaid pay_at_visit blocked with 429
  const b3 = await c.post("/api/bookings", sampleBooking({ scheduledDate: date, slot: "11:00-12:00", serviceCodes: ["BP"], paymentMode: "pay_at_visit" }));
  assert.equal(b3.status, 429);
  assert.equal(b3.body.error.code, "pay_at_visit_limit");

  // Assign -> en_route -> arrived -> nurse collects payment via UPI
  assert.equal((await a.post(`/api/bookings/${b1.id}/assign`, { nurseId: priya.user.id, doctorId: vikram.user.id })).status, 200);
  assert.equal((await nPriya.post(`/api/bookings/${b1.id}/status`, { status: "en_route" })).status, 200);
  assert.equal((await nPriya.post(`/api/bookings/${b1.id}/status`, { status: "arrived" })).status, 200);
  const collected = await nPriya.post(`/api/bookings/${b1.id}/collect-payment`, { method: "upi", reference: "UPI12345" });
  assert.equal(collected.status, 200, JSON.stringify(collected.body));
  assert.equal(collected.body.booking.payment.status, "paid");
  assert.equal(collected.body.booking.payment.method, "upi");

  // Audit log recorded PAYMENT_COLLECTED
  const logs = await a.get(`/api/admin/audit-logs?action=PAYMENT_COLLECTED&resourceId=${b1.id}`);
  assert.equal(logs.status, 200);
  assert.ok(logs.body.logs.length >= 1);
});

test("Rx upload hardening (honeypot, MIME, auth gate) + lead-to-booking 1-click conversion", async () => {
  // Honeypot rejected
  const bot = await anon.post("/api/files/prescription", {
    filename: "rx.png",
    mimeType: "image/png",
    contentBase64: Buffer.from("fakeimg").toString("base64"),
    website: "https://spam.example",
  });
  assert.equal(bot.status, 400);

  // Bad MIME rejected
  const badMime = await anon.post("/api/files/prescription", {
    filename: "evil.svg",
    mimeType: "image/svg+xml",
    contentBase64: Buffer.from("<svg/>").toString("base64"),
  });
  assert.equal(badMime.status, 400);
  assert.equal(badMime.body.error.code, "unsupported_file_type");

  // Valid upload
  const uploaded = await anon.post("/api/files/prescription", {
    filename: "prescription.pdf",
    mimeType: "application/pdf",
    contentBase64: Buffer.from("%PDF-1.4\n%%EOF").toString("base64"),
  });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const fileId = uploaded.body.fileId as string;
  createdFileIds.push(fileId);
  assert.match(fileId, UUID_RE);

  // Unauthenticated download refused (401); unrelated customer refused (403); admin allowed (200)
  assert.equal((await anon.get(`/api/files/${fileId}`)).status, 401);
  assert.equal((await as(otherCustomer.token).get(`/api/files/${fileId}`)).status, 403);
  assert.equal((await a.get(`/api/files/${fileId}`)).status, 200);

  // Create rx_quote lead with attached file
  const leadRes = await anon.post("/api/leads", {
    name: "Meenakshi Rao",
    phone: PHONES.rahul,
    city: "Bengaluru",
    area: "HSR Layout Sector 3",
    pincode: "560102",
    leadType: "rx_quote",
    serviceCategory: "INJECTION",
    prescriptionFileId: fileId,
    message: "Vitamin B12 injection prescribed",
  });
  assert.equal(leadRes.status, 201, JSON.stringify(leadRes.body));
  const leadId = leadRes.body.lead.id as string;
  createdLeadIds.push(leadId);

  // Admin updates status and converts lead to booking in 1 click
  const patched = await a.patch(`/api/admin/leads/${leadId}`, { status: "contacted", internalNotes: "Quoted Rs 499" });
  assert.equal(patched.status, 200);
  assert.ok(patched.body.lead.firstCalledAt);

  const converted = await a.post(`/api/admin/leads/${leadId}/convert`, {
    patient: { name: "Meenakshi Rao", age: 64, gender: "female", relation: "parent" },
    address: { line1: "#12, 19th Main, HSR Sector 3", area: "HSR Layout", pincode: "560102" },
    serviceCodes: ["INJECTION"],
    quotedAmount: 499,
    scheduledDate: daysFromToday(9),
    slot: "10:00-11:00",
    paymentMode: "pay_at_visit",
  });
  assert.equal(converted.status, 201, JSON.stringify(converted.body));
  bookings.track(converted.body.booking.id);
  assert.equal(converted.body.lead.status, "converted");
  assert.equal(converted.body.lead.convertedBookingId, converted.body.booking.id);
  assert.equal(converted.body.booking.amount, 499);
});

test("Duty status decoupling, slot-conflict check, critical NEWS2 alerts, Admin 2-tier PHI + Break-Glass", async () => {
  // Off-duty doctor stays logged in (no 403 inactive)
  const offDuty = await dVikram.patch("/api/me/duty", { dutyStatus: "off_duty" });
  assert.equal(offDuty.status, 200);
  assert.equal(offDuty.body.user.dutyStatus, "off_duty");
  assert.equal((await dVikram.get("/api/auth/me")).status, 200);
  await dVikram.patch("/api/me/duty", { dutyStatus: "available" });

  // Two bookings in same slot -> conflict on second assign
  const date = daysFromToday(10);
  const slot = "11:00-12:00";
  const bA = await bookings.create(c, sampleBooking({ scheduledDate: date, slot, serviceCodes: ["BP", "ECG", "CONSULT"], paymentMode: "pay_at_visit" }));
  const bB = await bookings.create(c, sampleBooking({ scheduledDate: date, slot, serviceCodes: ["BP"], paymentMode: "pay_at_visit" }));

  assert.equal((await a.post(`/api/bookings/${bA.id}/assign`, { nurseId: priya.user.id, doctorId: vikram.user.id })).status, 200);
  const conflictRes = await a.post(`/api/bookings/${bB.id}/assign`, { nurseId: priya.user.id, doctorId: vikram.user.id });
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictRes.body.error.code, "slot_conflict");

  // Reschedule bB to next slot
  const resched = await a.post(`/api/bookings/${bB.id}/reschedule`, { scheduledDate: date, slot: "12:00-13:00", reason: "Avoid conflict" });
  assert.equal(resched.status, 200, JSON.stringify(resched.body));
  assert.equal(resched.body.booking.rescheduledCount, 1);

  // Move bA to testing and record critical vitals -> triggers NEWS2 red-flag alerts
  for (const s of ["en_route", "arrived", "testing"]) {
    assert.equal((await nPriya.post(`/api/bookings/${bA.id}/status`, { status: s })).status, 200);
  }
  const critVitals = await nPriya.put(`/api/bookings/${bA.id}/vitals`, { bpSystolic: 194, bpDiastolic: 122, spo2: 89, heartRate: 136 });
  assert.equal(critVitals.status, 200, JSON.stringify(critVitals.body));
  assert.equal(critVitals.body.highestAlertSeverity, "critical");
  assert.ok(critVitals.body.alerts.length >= 2);

  // Admin default GET masks Tier 2 PHI while exposing Tier 1 safety fields
  const adminView = await a.get(`/api/bookings/${bA.id}`);
  assert.equal(adminView.status, 200);
  assert.equal(adminView.body.booking.phiMasked, true);
  assert.equal(adminView.body.booking.vitals, null);
  assert.equal(adminView.body.booking.highestAlertSeverity, "critical");

  // Break-Glass unlocks Tier 2 PHI with mandatory reason & audit log
  const shortReason = await a.post(`/api/admin/bookings/${bA.id}/break-glass`, { reason: "ok" });
  assert.equal(shortReason.status, 400);
  const bg = await a.post(`/api/admin/bookings/${bA.id}/break-glass`, { reason: "Clinical QA check on critical hypertension alert" });
  assert.equal(bg.status, 200, JSON.stringify(bg.body));
  assert.ok(bg.body.unlockToken);
  assert.equal(bg.body.clinical.vitals.bpSystolic, 194);

  const unlockedView = await a.get(`/api/bookings/${bA.id}?breakGlassToken=${encodeURIComponent(bg.body.unlockToken)}`);
  assert.equal(unlockedView.status, 200);
  assert.equal(unlockedView.body.booking.phiMasked, false);
  assert.equal(unlockedView.body.booking.vitals.bpSystolic, 194);

  // Doctor acknowledges alert
  const firstAlertId = critVitals.body.alerts[0].id as string;
  const ack = await dVikram.post(`/api/bookings/${bA.id}/alerts/${firstAlertId}/ack`, {
    resolutionNote: "Spoke with bedside RN, starting acute review and ER triage",
    action: "acknowledged",
  });
  assert.equal(ack.status, 200);

  // MBBS-only Dr. Vikram initiates consult, sends cue, tests TPG guardrails, publishes signed PDF + addendum + DPDP share
  const docStartConsult = await dVikram.post(`/api/bookings/${bA.id}/status`, { status: "consult" });
  assert.equal(docStartConsult.status, 200);

  const cue = await dVikram.post(`/api/bookings/${bA.id}/cues`, { message: "Please reposition lead II electrode" });
  assert.equal(cue.status, 201);
  assert.equal((await c.get(`/api/bookings/${bA.id}/cues`)).status, 403, "customer cannot read private clinical cues");

  await nPriya.put(`/api/bookings/${bA.id}/ecg`, { samples: fakeEcg(136), sampleRate: 250, heartRate: 136 });

  // Publish without consent -> 400
  const noConsent = await dVikram.put(`/api/bookings/${bA.id}/report`, { diagnosis: "Hypertensive crisis", publish: true });
  assert.equal(noConsent.status, 400);
  assert.equal(noConsent.body.error.code, "telemed_consent_required");

  // Record consent -> publish without ECG sign-off -> 400
  assert.equal((await dVikram.post(`/api/bookings/${bA.id}/consent`, { granted: true, consentedBy: "patient" })).status, 200);
  const noEcgSign = await dVikram.put(`/api/bookings/${bA.id}/report`, { diagnosis: "Hypertensive crisis", publish: true });
  assert.equal(noEcgSign.status, 400);
  assert.equal(noEcgSign.body.error.code, "ecg_signoff_required");

  // Schedule X drug -> 422 prohibited_medication
  const schedX = await dVikram.put(`/api/bookings/${bA.id}/report`, {
    diagnosis: "Hypertensive crisis",
    ecgRhythm: "Sinus tachycardia",
    ecgInterpretation: "Sinus tachycardia at 136 bpm; urgent ER evaluation advised.",
    ecgSignedOff: true,
    prescription: [{ medicine: "Alprazolam 0.5 mg", dosage: "1 tab", frequency: "HS", duration: "3 days" }],
    publish: true,
  });
  assert.equal(schedX.status, 422);
  assert.equal(schedX.body.error.code, "prohibited_medication");

  // Valid MBBS-only doctor publish succeeds -> immutable clinical_report + PDF + SHA-256
  const published = await dVikram.put(`/api/bookings/${bA.id}/report`, {
    diagnosis: "Hypertensive urgency",
    summary: "Patient evaluated via bedside RN video consult.",
    ecgRhythm: "Sinus tachycardia",
    ecgInterpretation: "Sinus tachycardia at 136 bpm, no acute ST elevation.",
    ecgSignedOff: true,
    prescription: [{ medicine: "Amlodipine 5 mg", dosage: "1 tablet", frequency: "OD", duration: "14 days" }],
    advice: ["Monitor BP twice daily"],
    followUp: "Review in 48 hours",
    publish: true,
  });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const reportId = published.body.clinicalReport.id as string;
  assert.equal(published.body.clinicalReport.doctorQualificationSnapshot, "MBBS");

  // Direct DB UPDATE on signed clinical_report is blocked by Postgres immutability trigger!
  const { error: mutErr } = await serviceClient().from("clinical_reports").update({ diagnosis_text: "Tampered" }).eq("id", reportId);
  assert.ok(mutErr, "Postgres trigger must block UPDATE on signed clinical_reports");

  // Signed addendum v2 preserves v1
  const addendum = await dVikram.post(`/api/bookings/${bA.id}/report/addendum`, {
    addendumReason: "Added follow-up lab panel order",
    advice: ["Monitor BP twice daily", "Complete renal panel within 3 days"],
  });
  assert.equal(addendum.status, 201, JSON.stringify(addendum.body));
  assert.equal(addendum.body.clinicalReport.version, 2);
  assert.equal(addendum.body.clinicalReport.parentReportId, reportId);

  // DPDP expiring report share link + birth year verification
  const shared = await dVikram.post(`/api/bookings/${bA.id}/report/share`);
  assert.equal(shared.status, 201, JSON.stringify(shared.body));
  assert.ok(!shared.body.copyMessage.includes("Hypertensive"), "WhatsApp/copy share message must contain zero PHI");

  const token = shared.body.token as string;
  const prompt = await anon.get(`/api/reports/shared/${token}`);
  assert.equal(prompt.status, 200);
  assert.equal(prompt.body.requiresVerification, true);

  const wrongYear = await anon.post(`/api/reports/shared/${token}`, { birthYear: 1950 });
  assert.equal(wrongYear.status, 403);

  const expectedBirthYear = new Date().getUTCFullYear() - 42;
  const verified = await anon.post(`/api/reports/shared/${token}`, { birthYear: expectedBirthYear });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.verified, true);
  assert.equal(verified.body.booking.report.diagnosis, "Hypertensive urgency");

  // Cross-doctor longitudinal history: Dr. Ananya sees visit completed by Dr. Vikram!
  const history = await dAnanya.get(`/api/patients/${bA.id}/history`);
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.ok(history.body.pastVisits.some((v: { id: string }) => v.id === bA.id));

  // Doctor 4-lane triage queue
  const queue = await dVikram.get("/api/doctor/queue");
  assert.equal(queue.status, 200);
  assert.ok(Array.isArray(queue.body.lane0Stat));
  assert.ok(Array.isArray(queue.body.lane1LiveWaiting));
  assert.ok(Array.isArray(queue.body.lane2PreWarm));
  assert.ok(Array.isArray(queue.body.lane3AsyncSignoff));
});
