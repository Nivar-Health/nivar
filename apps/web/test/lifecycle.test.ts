import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Booking, Package } from "../src/lib/types.ts";
import {
  BookingTracker,
  PHONES,
  STAFF,
  UUID_RE,
  as,
  customerToken,
  fakeEcg,
  sampleBooking,
  staffToken,
  statuses,
  type Client,
  type Session,
} from "./helpers.ts";

const bookings = new BookingTracker();
let customer: Session, admin: Session, nurse: Session, doctor: Session;
let c: Client, a: Client, n: Client, d: Client;

before(async () => {
  customer = await customerToken(PHONES.rahul);
  admin = await staffToken(STAFF.admin);
  nurse = await staffToken(STAFF.priya);
  doctor = await staffToken(STAFF.ananya);
  c = as(customer.token);
  a = as(admin.token);
  n = as(nurse.token);
  d = as(doctor.token);
});

after(() => bookings.cleanup());

// Prepaid checkout sits behind NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT, which ships unset: bookings are then
// pay-at-visit, confirmed on creation, and the API refuses paymentMode "prepaid".
const ONLINE_PAYMENT = process.env.NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT === "true";

test("full booking lifecycle from booking to rating", async () => {
  // Rahul starts with nothing active.
  const active0 = await c.get("/api/bookings?scope=active");
  assert.equal(active0.status, 200, JSON.stringify(active0.body));
  assert.equal(active0.body.bookings.length, 0);
  const past0 = await c.get("/api/bookings?scope=past");
  assert.equal(past0.status, 200);
  assert.ok(past0.body.bookings.length >= 3);
  assert.ok((past0.body.bookings as Booking[]).every((b) => b.status === "completed" && b.report?.diagnosis));
  // The list omits the heavy device samples.
  for (const b of past0.body.bookings as Booking[]) {
    if (b.ecg) assert.equal(b.ecg.samples, undefined, "list omits ecg.samples");
    if (b.stethoscope) assert.equal(b.stethoscope.samples, undefined, "list omits stethoscope.samples");
  }

  const { body: catalog } = await c.get("/api/catalog");
  const heart = (catalog.packages as Package[]).find((p) => p.slug === "heart-check");
  assert.ok(heart);

  // 1. Book
  let b = await bookings.create(c, sampleBooking({ packageId: heart.id }));
  assert.match(b.id, UUID_RE);
  assert.match(b.code, /^NV-\d{4,}$/);
  assert.ok(Number(b.code.slice(3)) > 1001);
  assert.equal(b.status, "confirmed");
  assert.equal(b.paymentMode, "pay_at_visit");
  assert.equal(b.amount, 1499);
  assert.equal(b.payment.status, "pending");
  assert.equal(typeof b.customer, "object");
  const cust = b.customer as Record<string, unknown>;
  assert.equal(cust.name, "Rahul Mehta");
  assert.equal(cust.passwordHash, undefined);
  assert.equal(cust.addresses, undefined, "only public fields are populated");
  assert.deepEqual(statuses(b), ["pending_payment", "confirmed"]);
  assert.equal(b.timeline[0].note, "Booking placed");
  assert.equal(b.timeline[1].note, "Booking confirmed (Pay at visit)");
  const id = b.id;

  // 2. Pay at visit: the customer cannot mark it paid online, the nurse collects at the door (step 4)
  const online = await c.post(`/api/bookings/${id}/pay`, { method: "upi" });
  assert.equal(online.status, 409, JSON.stringify(online.body));
  assert.equal(online.body.error.code, "invalid_transition");

  // 3. Assign (and re-assign while assigned), staff ids come from the admin staff list.
  const nurses = await a.get("/api/admin/staff?role=nurse");
  const doctors = await a.get("/api/admin/staff?role=doctor");
  assert.equal(nurses.status, 200, JSON.stringify(nurses.body));
  assert.equal(doctors.status, 200, JSON.stringify(doctors.body));
  const kavya = nurses.body.staff.find((s: { email: string }) => s.email === STAFF.kavya);
  const vikram = doctors.body.staff.find((s: { email: string }) => s.email === STAFF.vikram);
  assert.match(kavya.id, UUID_RE);
  assert.match(vikram.id, UUID_RE);
  let res = await a.post(`/api/bookings/${id}/assign`, { nurseId: kavya.id, doctorId: vikram.id });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await a.post(`/api/bookings/${id}/assign`, { nurseId: nurse.user.id, doctorId: doctor.user.id });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  b = res.body.booking;
  assert.equal(b.status, "assigned");
  assert.equal((b.nurse as { name: string }).name, "Priya Nair");
  assert.equal((b.doctor as { name: string }).name, "Dr. Ananya Rao");
  assert.equal((b.doctor as { specialization: string }).specialization, "Cardiologist");
  assert.equal(b.timeline.at(-1)?.note, "Priya Nair assigned as your nurse, Dr. Ananya Rao as your doctor");

  // Nurse and doctor see it in their lists; the previously assigned nurse no longer does.
  assert.ok((await n.get("/api/bookings")).body.bookings.some((x: Booking) => x.id === id));
  assert.ok((await d.get("/api/bookings?scope=active")).body.bookings.some((x: Booking) => x.id === id));
  const kavyaSession = await staffToken(STAFF.kavya);
  assert.ok(!(await as(kavyaSession.token).get("/api/bookings")).body.bookings.some((x: Booking) => x.id === id));

  // 4. Nurse trip
  res = await n.post(`/api/bookings/${id}/status`, { status: "en_route" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  b = res.body.booking;
  assert.equal(b.status, "en_route");
  assert.equal(b.nurseLocation?.lat, 12.9634, "starts at the nurse hub");
  assert.equal(b.timeline.at(-1)?.note, "Nurse is on the way");

  // Vitals cannot be recorded, nor the payment collected, before arrival
  assert.equal((await n.put(`/api/bookings/${id}/vitals`, { bpSystolic: 120 })).status, 409);
  assert.equal((await n.post(`/api/bookings/${id}/collect-payment`, { method: "upi" })).status, 409);

  res = await n.post(`/api/bookings/${id}/status`, { status: "arrived" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await n.post(`/api/bookings/${id}/collect-payment`, { method: "upi" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  b = res.body.booking;
  assert.equal(b.status, "arrived");
  assert.equal(b.payment.status, "paid");
  assert.equal(b.payment.method, "upi");
  assert.ok(b.payment.txnId);
  assert.ok(b.payment.paidAt);
  const twice = await n.post(`/api/bookings/${id}/collect-payment`, { method: "upi" });
  assert.equal(twice.status, 409, "cannot collect twice");
  assert.equal(twice.body.error.code, "already_paid");
  res = await n.post(`/api/bookings/${id}/status`, { status: "testing" });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  // 5. Vitals (partial updates merge), ECG, stethoscope
  res = await n.put(`/api/bookings/${id}/vitals`, { bpSystolic: 148, bpDiastolic: 94 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await n.put(`/api/bookings/${id}/vitals`, { heartRate: 78, spo2: 98, sugar: 104, sugarType: "fasting", temperatureF: 98.4 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  b = res.body.booking;
  assert.equal(b.vitals?.bpSystolic, 148);
  assert.equal(b.vitals?.heartRate, 78);
  assert.equal(b.vitals?.sugarType, "fasting");
  assert.ok(b.vitals?.recordedAt);
  assert.equal((await n.put(`/api/bookings/${id}/vitals`, { spo2: 140 })).status, 400);

  const samples = fakeEcg(78);
  assert.equal(samples.length, 2500);
  res = await n.put(`/api/bookings/${id}/ecg`, { samples, sampleRate: 250, heartRate: 78 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.booking.ecg.samples.length, 2500);
  // Bug #1 fix: nurse ECG capture never fabricates rhythm or interpretation before doctor review
  assert.equal(res.body.booking.ecg.rhythm, undefined);
  assert.equal(res.body.booking.ecg.interpretation, undefined);
  assert.equal(res.body.booking.ecg.doctorSignedOff, false);

  res = await n.put(`/api/bookings/${id}/stethoscope`, { heartRate: 78, findings: "S1 S2 normal", samples: [0, 0.5, 1, 0.4] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.booking.stethoscope.findings, "S1 S2 normal");

  // Doctor cannot write vitals
  assert.equal((await d.put(`/api/bookings/${id}/vitals`, { heartRate: 80 })).status, 403);

  // Record explicit TPG 2020 §4.3 telemedicine consent before doctor publish
  res = await n.post(`/api/bookings/${id}/consent`, { granted: true, consentedBy: "patient", language: "English" });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  // 6. Consult; doctor drafts the report
  res = await n.post(`/api/bookings/${id}/status`, { status: "consult" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await d.put(`/api/bookings/${id}/report`, { diagnosis: "Stage 1 hypertension", summary: "BP elevated." });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.booking.status, "consult");
  assert.equal(res.body.booking.report.publishedAt, undefined);

  res = await d.post(`/api/bookings/${id}/status`, { status: "reporting" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.booking.status, "reporting");

  // 7. Publish (requires explicit doctor ECG sign-off when ECG was captured)
  res = await d.put(`/api/bookings/${id}/report`, {
    prescription: [{ medicine: "Telmisartan 40 mg", dosage: "1 tablet", frequency: "Once daily", duration: "30 days" }],
    advice: ["Reduce salt", "Walk 30 minutes daily"],
    followUp: "Review in 4 weeks",
    ecgRhythm: "Normal sinus rhythm",
    ecgInterpretation: "Normal sinus rhythm at 78 bpm reviewed by cardiologist.",
    ecgSignedOff: true,
    publish: true,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.pdfFileId);
  assert.ok(res.body.contentSha256);
  b = res.body.booking;
  assert.equal(b.status, "completed");
  assert.equal(b.report?.diagnosis, "Stage 1 hypertension", "draft fields are kept on publish");
  assert.equal(b.report?.prescription[0].medicine, "Telmisartan 40 mg");
  assert.ok(b.report?.publishedAt);
  assert.deepEqual(statuses(b), [
    "pending_payment",
    "confirmed",
    "assigned",
    "assigned",
    "en_route",
    "arrived",
    "testing",
    "consult",
    "reporting",
    "completed",
  ]);
  assert.ok(b.timeline.every((t) => t.at && t.by && t.note));

  // 8. Rate
  res = await c.post(`/api/bookings/${id}/rate`, { score: 5, comment: "Wonderful" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.booking.rating.score, 5);
  assert.equal((await c.post(`/api/bookings/${id}/rate`, { score: 9 })).status, 400);

  // Detail view includes everything; the list omits the samples.
  const detail = await c.get(`/api/bookings/${id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.booking.ecg.samples.length, 2500);
  assert.equal(detail.body.booking.id, id);
  const listed = (await c.get("/api/bookings?scope=past")).body.bookings.find((x: Booking) => x.id === id);
  assert.ok(listed);
  assert.equal(listed.ecg.samples, undefined);
  assert.equal(listed.ecg.rhythm, "Normal sinus rhythm");
});

test("prepaid checkout is refused while online payment is off", { skip: ONLINE_PAYMENT }, async () => {
  const res = await c.post("/api/bookings", sampleBooking({ serviceCodes: ["BP"], paymentMode: "prepaid" }));
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(res.body.error.code, "online_payment_disabled");
});

test(
  "prepaid: a booking waits for payment, cannot be assigned before it, and is paid once",
  { skip: !ONLINE_PAYMENT && "online payment is off (NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT)" },
  async () => {
    let b = await bookings.create(c, sampleBooking({ serviceCodes: ["BP"], slot: "15:00-16:00", paymentMode: "prepaid" }));
    assert.equal(b.status, "pending_payment");
    assert.equal(b.payment.status, "pending");
    assert.deepEqual(statuses(b), ["pending_payment"]);
    const early = await a.post(`/api/bookings/${b.id}/assign`, { nurseId: nurse.user.id, doctorId: doctor.user.id });
    assert.equal(early.status, 409, "cannot assign before payment");
    assert.equal(early.body.error.code, "invalid_transition");

    const paid = await c.post(`/api/bookings/${b.id}/pay`, { method: "upi" });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    b = paid.body.booking;
    assert.equal(b.status, "confirmed");
    assert.equal(b.payment.status, "paid");
    assert.equal(b.payment.method, "upi");
    assert.ok(b.payment.txnId);
    assert.ok(b.payment.paidAt);
    assert.equal(b.timeline.at(-1)?.note, "Payment received via UPI");
    const twice = await c.post(`/api/bookings/${b.id}/pay`, { method: "upi" });
    assert.equal(twice.status, 409, "cannot pay twice");
  },
);

test("consult can be published straight to completed; admin cannot complete clinical reports", async () => {
  const mk = async (slot: string) => {
    const { id } = await bookings.create(c, sampleBooking({ serviceCodes: ["BP", "CONSULT"], slot }));
    const assigned = await a.post(`/api/bookings/${id}/assign`, { nurseId: nurse.user.id, doctorId: doctor.user.id });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    for (const status of ["en_route", "arrived", "testing", "consult"]) {
      const r = await n.post(`/api/bookings/${id}/status`, { status });
      assert.equal(r.status, 200, `${status}: ${JSON.stringify(r.body)}`);
    }
    const consent = await n.post(`/api/bookings/${id}/consent`, { granted: true, consentedBy: "patient" });
    assert.equal(consent.status, 200, JSON.stringify(consent.body));
    return id;
  };

  const id1 = await mk("13:00-14:00");
  const noDiag = await d.put(`/api/bookings/${id1}/report`, { summary: "x", publish: true });
  assert.equal(noDiag.status, 400);
  const pub = await d.put(`/api/bookings/${id1}/report`, { diagnosis: "Healthy adult", publish: true });
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  assert.equal(pub.body.booking.status, "completed");

  const id2 = await mk("14:00-15:00");
  const rep = await n.post(`/api/bookings/${id2}/status`, { status: "reporting" });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  const draft = await d.put(`/api/bookings/${id2}/report`, { diagnosis: "Healthy adult" });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));

  // Bug #2 fix: admin is strictly barred from completing clinical reports
  const adminComplete = await a.post(`/api/bookings/${id2}/status`, { status: "completed" });
  assert.equal(adminComplete.status, 403);
  assert.equal(adminComplete.body.error.code, "role_not_allowed");

  // Doctor completes via signed report publish, not bare /status
  const bareStatus = await d.post(`/api/bookings/${id2}/status`, { status: "completed" });
  assert.equal(bareStatus.status, 409);
  const done = await d.put(`/api/bookings/${id2}/report`, { publish: true });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.ok(done.body.booking.report.publishedAt);
});
