// Focused unit tests for Product Excellence V2 pure utilities (zero DB / browser dependency).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkBpVariance,
  computeVitalsAverages,
  formatBpReadingsBreakdown,
  formatScalarReadingsBreakdown,
} from "../src/lib/vitals-avg.ts";
import { sanitizeRoutePath, scrubPhiObject, scrubPhiString } from "../src/lib/phi-scrubber.ts";
import { formatDosageSchedule, formatSealId } from "../src/lib/pdf-report.ts";
import { decodeDigipin, encodeDigipin, isValidDigipin } from "../src/lib/maps.ts";
import { classifyNetworkQuality } from "../src/lib/video-config.ts";
import { ANALYTICS_EVENTS, buildSentryEnvelope, parseSentryDsn } from "../src/lib/analytics.ts";
import {
  REPLAY_BLOCK_SELECTOR,
  analyticsEnvironment,
  isPublicSiteRoute,
  isReplayBlockedRoute,
  maskReplayAttribute,
  maskReplayNetworkRequest,
  maskReplayText,
  sanitizeAnalyticsReferrer,
  sanitizeAnalyticsUrl,
  sanitizeElementsChain,
  sanitizePostHogEvent,
} from "../src/lib/analytics-privacy.ts";

test("lib/vitals-avg: 1, 2, 3 BP readings, discarded exclusion, variance check & scalar averages", () => {
  const r1 = { systolic: 138, diastolic: 88, arm: "left" as const, posture: "seated" as const, recordedAt: "2026-11-29T05:00:00Z" };
  const r2 = { systolic: 126, diastolic: 82, arm: "left" as const, posture: "seated" as const, recordedAt: "2026-11-29T05:02:00Z" };
  const r3 = { systolic: 128, diastolic: 80, arm: "left" as const, posture: "seated" as const, recordedAt: "2026-11-29T05:04:00Z" };

  // 1 reading
  const one = computeVitalsAverages({ readings: { bp: [r1] } });
  assert.equal(one.bpSystolic, 138);
  assert.equal(one.bpDiastolic, 88);
  assert.equal(one.bpReadingCount, 1);
  assert.equal(formatBpReadingsBreakdown(one), null);

  // 2 readings + variance check (>= 10 systolic or >= 5 diastolic)
  const varSystolic = checkBpVariance([r1, r2]);
  assert.equal(varSystolic.flagged, true);
  assert.equal(varSystolic.diffSystolic, 12);
  assert.equal(varSystolic.diffDiastolic, 6);
  assert.ok(varSystolic.message);

  const varDiastolicOnly = checkBpVariance([
    { systolic: 124, diastolic: 88, recordedAt: r1.recordedAt },
    { systolic: 120, diastolic: 82, recordedAt: r2.recordedAt },
  ]);
  assert.equal(varDiastolicOnly.flagged, true);
  assert.equal(varDiastolicOnly.diffDiastolic, 6);

  const noVariance = checkBpVariance([
    { systolic: 124, diastolic: 82, recordedAt: r1.recordedAt },
    { systolic: 120, diastolic: 80, recordedAt: r2.recordedAt },
  ]);
  assert.equal(noVariance.flagged, false);
  assert.equal(noVariance.message, null);

  const two = computeVitalsAverages({ readings: { bp: [r1, r2] } });
  assert.equal(two.bpSystolic, 132);
  assert.equal(two.bpDiastolic, 85);
  assert.equal(two.bpReadingCount, 2);

  // 3 readings + breakdown
  const three = computeVitalsAverages({ readings: { bp: [r1, r2, r3] } });
  assert.equal(three.bpSystolic, 131); // (138+126+128)/3 = 130.67 -> 131
  assert.equal(three.bpDiastolic, 83); // (88+82+80)/3 = 83.33 -> 83
  assert.equal(three.bpReadingCount, 3);
  assert.equal(formatBpReadingsBreakdown(three), "avg of 3: 138/88, 126/82, 128/80");

  // Discarded exclusion
  const excluded = computeVitalsAverages({
    readings: { bp: [{ ...r1, discarded: true }, r2, r3] },
  });
  assert.equal(excluded.bpSystolic, 127);
  assert.equal(excluded.bpDiastolic, 81);
  assert.equal(excluded.bpReadingCount, 2);
  assert.equal(formatBpReadingsBreakdown(excluded), "avg of 2: 126/82, 128/80");

  // Scalar multi-reading averages + breakdown
  const scalars = computeVitalsAverages({
    readings: {
      heartRate: [
        { value: 80, recordedAt: r1.recordedAt },
        { value: 74, recordedAt: r2.recordedAt },
      ],
      spo2: [
        { value: 96, recordedAt: r1.recordedAt, discarded: true },
        { value: 98, recordedAt: r2.recordedAt },
        { value: 99, recordedAt: r3.recordedAt },
      ],
      sugar: [
        { value: 112, recordedAt: r1.recordedAt },
        { value: 118, recordedAt: r2.recordedAt },
      ],
      temperatureF: [
        { value: 98.2, recordedAt: r1.recordedAt },
        { value: 98.7, recordedAt: r2.recordedAt },
      ],
      respiratoryRate: [
        { value: 16, recordedAt: r1.recordedAt },
        { value: 18, recordedAt: r2.recordedAt },
      ],
    },
  });
  assert.equal(scalars.heartRate, 77);
  assert.equal(scalars.spo2, 99);
  assert.equal(scalars.sugar, 115);
  assert.equal(scalars.temperatureF, 98.5); // 98.45 -> 98.5
  assert.equal(scalars.respiratoryRate, 17);
  assert.equal(formatScalarReadingsBreakdown(scalars.readings?.heartRate), "avg of 2: 80, 74");
  assert.equal(formatScalarReadingsBreakdown(scalars.readings?.temperatureF, { decimals: 1 }), "avg of 2: 98.2, 98.7");
});

test("lib/phi-scrubber: scrubs UUIDs, NV-XXXX codes, Indian phones, emails, and PHI keys", () => {
  const raw =
    "Consult 6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03 booking NV-1048 caller +91 98450 12345 email ananya@nivarhealth.in";
  const scrubbed = scrubPhiString(raw);
  assert.ok(!scrubbed.includes("6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03"));
  assert.ok(!scrubbed.includes("NV-1048"));
  assert.ok(!scrubbed.includes("98450"));
  assert.ok(!scrubbed.includes("ananya@nivarhealth.in"));
  assert.ok(scrubbed.includes("[REDACTED_UUID]"));
  assert.ok(scrubbed.includes("[REDACTED_CODE]"));
  assert.ok(scrubbed.includes("[REDACTED_PHONE]"));
  assert.ok(scrubbed.includes("[REDACTED_EMAIL]"));

  const safeObj = scrubPhiObject({
    diagnosis: "Essential hypertension",
    medications: [{ medicine: "Telmisartan 40 mg" }],
    vitals: { bpSystolic: 140, bpDiastolic: 90 },
    phone: "9876543210",
    patient_name: "Sunita Gupta",
    zone_slug: "hsr-layout-core",
    step: 2,
  });
  assert.equal(safeObj.diagnosis, "[REDACTED]");
  assert.equal(safeObj.medications, "[REDACTED]");
  assert.equal(safeObj.vitals, "[REDACTED]");
  assert.equal(safeObj.phone, "[REDACTED]");
  assert.equal(safeObj.patient_name, "[REDACTED]");
  assert.equal(safeObj.zone_slug, "hsr-layout-core");
  assert.equal(safeObj.step, 2);

  assert.equal(
    sanitizeRoutePath("/app/bookings/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03/report?view=print"),
    "/app/bookings/:id/report",
  );
});

test("lib/pdf-report: formatDosageSchedule & formatSealId handle standard Indian Rx patterns", () => {
  assert.deepEqual(formatDosageSchedule("1-0-1"), {
    pattern: "1 - 0 - 1",
    morning: "1",
    afternoon: "0",
    night: "1",
    label: "Morning - Afternoon - Night",
  });
  assert.equal(formatDosageSchedule("Twice daily").pattern, "1 - 0 - 1");
  assert.equal(formatDosageSchedule("BD").pattern, "1 - 0 - 1");
  assert.equal(formatDosageSchedule("Once daily").pattern, "1 - 0 - 0");
  assert.equal(formatDosageSchedule("TDS").pattern, "1 - 1 - 1");
  assert.equal(formatDosageSchedule("HS").pattern, "0 - 0 - 1");
  assert.equal(formatDosageSchedule("SOS").pattern, "SOS");
  assert.equal(formatDosageSchedule("STAT").pattern, "STAT");

  assert.equal(
    formatSealId("a1b2c3d40000111122223333444455556666777788889999aaaabbbbcccc9e8f"),
    "NV-A1B2-9E8F",
  );
  assert.equal(formatSealId("short"), "NV-SEALED");
});

test("lib/maps: encodeDigipin & decodeDigipin for HSR Layout Bengaluru + out-of-bounds null", () => {
  const lat = 12.9116;
  const lng = 77.6389;
  const code = encodeDigipin(lat, lng);
  assert.ok(code);
  assert.match(code, /^[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{4}$/);
  assert.equal(isValidDigipin(code), true);

  const back = decodeDigipin(code);
  assert.ok(back);
  assert.ok(Math.abs(back.lat - lat) < 0.0002);
  assert.ok(Math.abs(back.lng - lng) < 0.0002);

  // Out of India bounds -> null
  assert.equal(encodeDigipin(0, 0), null);
  assert.equal(encodeDigipin(40.7128, -74.006), null);
  assert.equal(encodeDigipin(Number.NaN, 77.6389), null);
});

test("lib/video-config: classifyNetworkQuality tiers", () => {
  assert.equal(classifyNetworkQuality({ rttMs: 45, packetLossPct: 0 }), "good");
  assert.equal(classifyNetworkQuality({ rttMs: 199, packetLossPct: 2.4 }), "good");
  assert.equal(classifyNetworkQuality({ rttMs: 200, packetLossPct: 0.5 }), "fair");
  assert.equal(classifyNetworkQuality({ rttMs: 120, packetLossPct: 3.0 }), "fair");
  assert.equal(classifyNetworkQuality({ rttMs: 450, packetLossPct: 0 }), "poor");
  assert.equal(classifyNetworkQuality({ rttMs: 90, packetLossPct: 8.0 }), "poor");
});

test("lib/analytics-privacy: before_send strips IDs, tokens and query strings and scrubs PHI from custom properties", () => {
  const event = sanitizePostHogEvent({
    event: ANALYTICS_EVENTS.BOOKING_CONFIRMED,
    properties: {
      token: "phc_project_token",
      distinct_id: "user-uuid-1",
      $current_url: "https://www.nivarhealth.com/app/bookings/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03?phone=9876543210&token=secret123",
      $pathname: "/app/bookings/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03",
      $referrer: "https://www.google.com/search?q=home+nurse+9876543210",
      $session_id: "0193a1b2-0000-7000-8000-000000000000",
      payment_mode: "pay_at_visit",
      zone_slug: "hsr-layout-core",
      amount_inr: 1299,
      // Adversarial PHI props must always be scrubbed
      phone: "+91 98765 43210",
      patient_name: "Sunita Gupta",
      diagnosis: "Hypertension",
      comment: "Call me on 9845012345 or sunita@example.com",
      free_text: "Booking NV-2048 for +91 98450 12345",
      $set_once: { $initial_current_url: "https://www.nivarhealth.com/reports/shared/secretShareTok99?x=1" },
    },
    $set: { role: "customer", $current_url: "https://www.nivarhealth.com/app/camp/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03" },
  });
  assert.ok(event);
  const props = event.properties as Record<string, unknown>;
  assert.equal(props.token, "phc_project_token", "the project token must reach PostHog untouched");
  assert.equal(props.distinct_id, "user-uuid-1");
  assert.equal(props.$session_id, "0193a1b2-0000-7000-8000-000000000000");
  assert.equal(props.$current_url, "https://www.nivarhealth.com/app/bookings/:id");
  assert.equal(props.$pathname, "/app/bookings/:id");
  assert.equal(props.$referrer, "https://www.google.com");
  assert.equal(props.clinical_route, false);
  assert.equal(props.zone_slug, "hsr-layout-core");
  assert.equal(props.amount_inr, 1299);
  assert.equal(props.phone, "[REDACTED]");
  assert.equal(props.patient_name, "[REDACTED]");
  assert.equal(props.diagnosis, "[REDACTED]");
  assert.equal(props.comment, "[REDACTED]");
  assert.deepEqual(props.$set_once, { $initial_current_url: "https://www.nivarhealth.com/reports/shared/:token" });
  assert.equal(event.$set?.$current_url, "https://www.nivarhealth.com/app/camp/:id");

  const serialized = JSON.stringify(event);
  for (const secret of ["6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03", "9876543210", "secret123", "Sunita Gupta", "sunita@example.com", "NV-2048", "98450", "secretShareTok99"]) {
    assert.ok(!serialized.includes(secret), `leaked ${secret}`);
  }

  // Clinical routes are flagged; nested URLs (web vitals) and heatmap keys are sanitized; replay snapshots pass through.
  const clinical = sanitizePostHogEvent({
    event: "$web_vitals",
    properties: {
      $pathname: "/doctor/consults/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03",
      $web_vitals_LCP_event: { $current_url: "https://www.nivarhealth.com/doctor/consults/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03?patient=Rahul" },
    },
  });
  const clinicalProps = clinical?.properties as unknown as Record<string, unknown>;
  assert.equal(clinicalProps.clinical_route, true);
  assert.equal((clinicalProps.$web_vitals_LCP_event as Record<string, unknown>).$current_url, "https://www.nivarhealth.com/doctor/consults/:id");

  const heatmap = sanitizePostHogEvent({
    event: "$$heatmap",
    properties: {
      $heatmap_data: {
        "https://www.nivarhealth.com/app/bookings/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03?tab=1": [{ x: 1 }],
        "https://www.nivarhealth.com/app/bookings/0b2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c99": [{ x: 2 }],
      },
    },
  });
  assert.deepEqual((heatmap?.properties as Record<string, unknown>).$heatmap_data, {
    "https://www.nivarhealth.com/app/bookings/:id": [{ x: 1 }, { x: 2 }],
  });

  const snapshot = { event: "$snapshot", properties: { $snapshot_data: [{ type: 2 }] } };
  assert.equal(sanitizePostHogEvent(snapshot), snapshot);
  assert.equal(sanitizePostHogEvent(null), null);
});

test("lib/analytics-privacy: autocaptured clicks keep text on the public site only; copied text and exception PHI are dropped", () => {
  const chain =
    'button.btn:attr__class="btn"attr__aria-label="Assign a doctor to Sunita Gupta"nth-child="1"text="Sunita Gupta";a:href="/app/bookings/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03?x=1"attr__href="/reports/shared/tok123"';
  const privateChain = sanitizeElementsChain(chain, false);
  assert.ok(!privateChain.includes("Sunita"));
  assert.ok(privateChain.includes('attr__class="btn"'));
  assert.ok(privateChain.includes('href="/app/bookings/:id"'));
  assert.ok(privateChain.includes('attr__href="/reports/shared/:token"'));
  const publicChain = sanitizeElementsChain('a:text="Book a home visit"href="/book?utm=x"', true);
  assert.equal(publicChain, 'a:text="Book a home visit"href="/book"');

  const click = sanitizePostHogEvent({
    event: "$autocapture",
    properties: { $pathname: "/app/camp/abc", $el_text: "Sunita Gupta", $elements_chain: chain, $selected_content: "9876543210" },
  });
  const clickProps = click?.properties as Record<string, unknown>;
  assert.equal(clickProps.$el_text, undefined);
  assert.equal(clickProps.$selected_content, undefined);
  assert.ok(!String(clickProps.$elements_chain).includes("Sunita"));

  const landingClick = sanitizePostHogEvent({ event: "$autocapture", properties: { $pathname: "/", $el_text: "Check your area" } });
  assert.equal((landingClick?.properties as Record<string, unknown>).$el_text, "Check your area");

  const exception = sanitizePostHogEvent({
    event: "$exception",
    properties: { $pathname: "/book", $exception_list: [{ type: "Error", value: "Lookup failed for 9876543210 / a@b.co" }] },
  });
  const list = (exception?.properties as Record<string, unknown>).$exception_list as Array<Record<string, string>>;
  assert.ok(!list[0].value.includes("9876543210"));
  assert.ok(!list[0].value.includes("a@b.co"));
});

test("lib/analytics-privacy: replay never records clinical or report screens and masks text off the public site", () => {
  for (const path of [
    "/doctor",
    "/doctor/consults/123",
    "/nurse/visits/1",
    "/admin/camp",
    "/camp-desk/x",
    "/reports/shared/tok",
    "/camp/report/tok",
    "/app/camp/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03/report",
    "/app/bookings/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03/report?print=1",
  ]) {
    assert.equal(isReplayBlockedRoute(path), true, path);
  }
  for (const path of ["/", "/book", "/login", "/app", "/app/bookings/abc", "/camp/salarpuria-sanctity"]) {
    assert.equal(isReplayBlockedRoute(path), false, path);
  }
  assert.equal(isPublicSiteRoute("/"), true);
  assert.equal(isPublicSiteRoute("/health-guide/fever?ref=x"), true);
  assert.equal(isPublicSiteRoute("/privacy"), true);
  assert.equal(isPublicSiteRoute("/book"), false);
  assert.equal(isPublicSiteRoute("/reports/shared/tok"), false);
  assert.equal(isPublicSiteRoute("https://www.nivarhealth.com/terms"), true);

  // Without a DOM (and outside the public site) every visible character is masked.
  assert.equal(maskReplayText("Sunita Gupta 98450"), "****** ***** *****");
  assert.equal(maskReplayAttribute("aria-label", "Assign a doctor to Sunita"), "****** * ****** ** ******");
  assert.equal(maskReplayAttribute("class", "btn primary"), "btn primary");
  assert.equal(
    maskReplayAttribute("href", "/reports/shared/tok123?x=1", { tagName: "A" } as unknown as Element),
    "/reports/shared/:token",
  );
  assert.ok(REPLAY_BLOCK_SELECTOR.includes("img:not([data-ph-reveal] img)"));
  assert.ok(REPLAY_BLOCK_SELECTOR.includes("video"));

  // Network entries (and the page URLs replays store) lose query strings, IDs and file names.
  assert.deepEqual(
    maskReplayNetworkRequest({ name: "https://x.supabase.co/rest/v1/patients?select=*&phone=eq.9876543210", duration: 5 }),
    { name: "https://x.supabase.co/rest/v1/patients", duration: 5 },
  );
  assert.equal(
    maskReplayNetworkRequest({ name: "https://x.supabase.co/storage/v1/object/sign/reports/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03/Sunita-CBC.pdf?token=abc" }).name,
    "https://x.supabase.co/storage/v1/object/sign/reports/:file",
  );
  assert.equal(sanitizeAnalyticsUrl("/camp/report/secretToken123456?v=1#top"), "/camp/report/:token");
  assert.equal(sanitizeAnalyticsReferrer("https://www.google.com/search?q=x"), "https://www.google.com");
  assert.equal(sanitizeAnalyticsReferrer("$direct"), "$direct");

  // Only the live domains count as production; previews and localhost don't pollute live data.
  const hosts = ["www.nivarhealth.com", "nivarhealth.com"];
  assert.equal(analyticsEnvironment("www.nivarhealth.com", hosts), "production");
  assert.equal(analyticsEnvironment("NIVARHEALTH.COM", hosts), "production");
  assert.equal(analyticsEnvironment("nivar-3aycy2wyk-dev-71308192.vercel.app", hosts), "preview");
  assert.equal(analyticsEnvironment("localhost", hosts), "development");
});

test("lib/analytics: parseSentryDsn & buildSentryEnvelope scrub PHI deterministically", () => {
  assert.equal(parseSentryDsn(null), null);
  assert.equal(parseSentryDsn(""), null);
  assert.equal(parseSentryDsn("not-a-valid-dsn"), null);
  assert.equal(parseSentryDsn("https://o123.ingest.de.sentry.io/456"), null);

  const dsn = parseSentryDsn("https://pubKeyEU99@o450123.ingest.de.sentry.io/450987");
  assert.ok(dsn);
  assert.equal(dsn.publicKey, "pubKeyEU99");
  assert.equal(dsn.projectId, "450987");
  assert.equal(dsn.host, "o450123.ingest.de.sentry.io");
  assert.equal(dsn.endpoint, "https://o450123.ingest.de.sentry.io/api/450987/envelope/");

  const err = new Error(
    "Publish failed for NV-3091 patient +91 98765 43210 email doc@nivarhealth.in ABHA 12-3456-7890-1234",
  );
  const envelope = buildSentryEnvelope(err, dsn, {
    pathname: "/doctor/consults/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03?token=leakMe",
    role: "doctor",
    userId: "doc-uuid-1",
    tags: { source: "window_error" },
    extra: {
      soap: { chiefComplaint: "Chest pain" },
      vitals: { bpSystolic: 170, bpDiastolic: 100 },
      patient_name: "Ramesh Iyer",
      safe_flag: true,
    },
  });

  const lines = envelope.split("\n");
  assert.equal(lines.length, 3, "Sentry envelope must have 3 newline-delimited JSON frames");
  const header = JSON.parse(lines[0]) as Record<string, unknown>;
  const itemHeader = JSON.parse(lines[1]) as Record<string, unknown>;
  const body = JSON.parse(lines[2]) as {
    tags: Record<string, unknown>;
    extra: Record<string, unknown>;
    user?: { id?: string; segment?: string };
    exception: { values: Array<{ value: string }> };
  };

  assert.equal(header.dsn, "https://pubKeyEU99@o450123.ingest.de.sentry.io/450987");
  assert.equal(itemHeader.type, "event");
  assert.equal(body.tags.route, "/doctor/consults/:id");
  assert.equal(body.tags.role, "doctor");
  assert.equal(body.tags.source, "window_error");
  assert.equal(body.user?.id, "doc-uuid-1");
  assert.equal(body.extra.soap, "[REDACTED]");
  assert.equal(body.extra.vitals, "[REDACTED]");
  assert.equal(body.extra.patient_name, "[REDACTED]");
  assert.equal(body.extra.safe_flag, true);

  assert.ok(!envelope.includes("NV-3091"));
  assert.ok(!envelope.includes("98765"));
  assert.ok(!envelope.includes("doc@nivarhealth.in"));
  assert.ok(!envelope.includes("12-3456-7890-1234"));
  assert.ok(!envelope.includes("6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03"));
  assert.ok(!envelope.includes("leakMe"));
  assert.ok(!envelope.includes("Chest pain"));
  assert.ok(!envelope.includes("Ramesh Iyer"));
  assert.ok(body.exception.values[0].value.includes("[REDACTED_PHONE]"));
  assert.ok(body.exception.values[0].value.includes("[REDACTED_EMAIL]"));
  assert.ok(body.exception.values[0].value.includes("[REDACTED_ABHA]"));
});
