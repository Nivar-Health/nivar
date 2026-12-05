// Comprehensive unit & security test suite for Nivar Society Health Camp (Salarpuria Sanctity).
// Runs with zero DB / network dependency via `node --import tsx --test test/camp-launch.unit.test.ts`.
import * as nodeModule from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Activate server-only's official `react-server` export condition so pure helpers inside
// `src/server/*` can be unit-tested directly under Node/tsx without touching production files.
type ResolveContext = { conditions: string[]; parentURL?: string };
type NextResolve = (specifier: string, context?: ResolveContext) => unknown;
const registerHooks = (
  nodeModule as unknown as {
    registerHooks?: (hooks: {
      resolve: (specifier: string, context: ResolveContext, nextResolve: NextResolve) => unknown;
    }) => void;
  }
).registerHooks;

registerHooks?.({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return nextResolve(specifier, { ...context, conditions: ["react-server", ...context.conditions] });
    }
    return nextResolve(specifier, context);
  },
});

import {
  CAMP_REGISTRATION_STATUSES,
  CAMP_STATUS_LABELS,
  CAMP_STATUS_ORDER,
  CAMP_STATUS_PATIENT_DESCRIPTIONS,
  computeBmiAndCategory,
  findOverlappingCatalogTestCodes,
  formatCampQrPayload,
  parseCampQrPayload,
  validateSafeQrDestination,
} from "../src/lib/camp-types.ts";
import { generateQrDataUri, generateQrMatrix, generateQrSvg } from "../src/lib/qr.ts";
import {
  isClinicalPhiRoute,
  sanitizeRoutePath,
  scrubPhiObject,
  scrubPhiString,
} from "../src/lib/phi-scrubber.ts";
import { inferNotificationHref, inferNotificationPriority } from "../src/lib/notifications.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(WEB_ROOT, "../..");

const QXL_RE = /\bqxl\b/i;

function walkCodeFiles(targetPath: string, acc: string[] = []): string[] {
  if (!fs.existsSync(targetPath)) return acc;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    if (/\.(ts|tsx|js|jsx|mjs)$/.test(targetPath)) acc.push(targetPath);
    return acc;
  }
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    walkCodeFiles(path.join(targetPath, entry.name), acc);
  }
  return acc;
}

/** Strip block & single-line comments while preserving line structure so developer safety notes don't false-positive. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

// ---------------------------------------------------------------------------
// 1. Zero-QXL Leak Static Guard (Patient UI, Routes, Email & Notifications)
// ---------------------------------------------------------------------------
test("1. Zero-QXL Static Guard: zero QXL occurrences in patient-facing code, routes, email & notifications", () => {
  const patientScanTargets = [
    "src/components/app-shell.tsx",
    "src/components/landing",
    "src/components/camp",
    "src/app/(site)",
    "src/app/(product)/book",
    "src/app/(product)/camp",
    "src/app/(product)/app",
    "src/app/q",
    "src/app/api/camp",
    "src/app/api/camp/registrations/[id]/items/route.ts",
    "src/server/email.ts",
    "src/server/camp-notifications.ts",
    "src/lib/notifications.ts",
  ];

  const scannedFiles: string[] = [];
  const violations: string[] = [];

  for (const rel of patientScanTargets) {
    const abs = path.join(WEB_ROOT, rel);
    for (const file of walkCodeFiles(abs)) {
      scannedFiles.push(file);
      const raw = fs.readFileSync(file, "utf8");
      const codeOnly = stripComments(raw);
      if (QXL_RE.test(codeOnly)) {
        violations.push(path.relative(WEB_ROOT, file));
      }
    }
  }

  assert.ok(scannedFiles.length >= 10, `Expected to scan >= 10 patient-facing files, scanned ${scannedFiles.length}`);
  assert.deepEqual(violations, [], `Patient-facing files must NEVER expose internal lab partner brand: ${violations.join(", ")}`);

  // Also audit all exported patient-visible constants in src/lib/camp-types.ts
  const patientCopyValues = [
    ...CAMP_REGISTRATION_STATUSES,
    ...CAMP_STATUS_ORDER,
    ...Object.values(CAMP_STATUS_LABELS),
    ...Object.values(CAMP_STATUS_PATIENT_DESCRIPTIONS),
  ];
  for (const text of patientCopyValues) {
    assert.ok(!QXL_RE.test(text), `camp-types patient copy leaked internal lab name: "${text}"`);
  }
  assert.match(CAMP_STATUS_PATIENT_DESCRIPTIONS.samples_in_lab, /NABL-accredited partner lab/i);
});

// ---------------------------------------------------------------------------
// 2. Runtime Zero-QXL DTO Allowlist & PDF Storage Security
// ---------------------------------------------------------------------------
test("2. Runtime Zero-QXL & PDF Storage Security: DTO stripping, filename sanitization & magic-byte validation", async () => {
  const { toPatientRegistrationDto } = await import("../src/server/camp-service.ts");
  const {
    MAX_CAMP_REPORT_PDF_BYTES,
    buildSanitizedReportFilename,
    validateCampReportPdf,
  } = await import("../src/server/camp-storage.ts");
  const { sanitizePatientWhatsAppCopy, sanitizeWhatsAppPdfFilename } = await import("../src/server/whatsapp.ts");

  // 2a. Filename sanitizers always remove partner names and enforce canonical Nivar PDF naming
  assert.equal(buildSanitizedReportFilename("NV-SS-0042"), "Nivar-Health-Report-NV-SS-0042.pdf");
  assert.equal(buildSanitizedReportFilename("nv-ss-0042!@#"), "Nivar-Health-Report-NV-SS-0042.pdf");
  assert.equal(sanitizeWhatsAppPdfFilename("QXL_Lab_Report_99881.pdf", "NV-SS-0042"), "Nivar-Health-Report-NV-SS-0042.pdf");
  const fallbackName = sanitizeWhatsAppPdfFilename("QXL_99881_CBC.pdf");
  assert.ok(!QXL_RE.test(fallbackName), `Fallback PDF filename leaked partner name: ${fallbackName}`);
  assert.ok(fallbackName.endsWith(".pdf"));

  // 2b. Patient WhatsApp copy sanitizer
  const scrubbedWa = sanitizePatientWhatsAppCopy("Your QXL samples are processing at qxl central lab.");
  assert.ok(!QXL_RE.test(scrubbedWa));

  // 2c. Strict PDF validation: accepts %PDF-, rejects spoofed bytes, wrong MIME, empty & >15MB
  const validPdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "utf8");
  const validated = validateCampReportPdf(validPdfBytes, "application/pdf");
  assert.equal(validated.sizeBytes, validPdfBytes.length);
  assert.match(validated.sha256, /^[0-9a-f]{64}$/);

  assert.throws(() => validateCampReportPdf(Buffer.alloc(0), "application/pdf"), /empty/i);
  assert.throws(
    () => validateCampReportPdf(Buffer.from("<html><body>not a pdf</body></html>", "utf8"), "application/pdf"),
    /valid pdf/i,
  );
  assert.throws(() => validateCampReportPdf(validPdfBytes, "image/png"), /only pdf/i);
  const oversized = Buffer.alloc(MAX_CAMP_REPORT_PDF_BYTES + 1);
  oversized.write("%PDF-1.4", 0, "ascii");
  assert.throws(() => validateCampReportPdf(oversized, "application/pdf"), /15 MB/i);

  // 2d. toPatientRegistrationDto strips internal/QXL properties & scrubs QXL from timeline/notes/report
  const fakeRow = {
    id: "11111111-1111-4111-8111-111111111111",
    camp_id: "22222222-2222-4222-8222-222222222222",
    booked_slot_id: "33333333-3333-4333-8333-333333333333",
    booking_code: "NV-SS-0042",
    customer_code: "NV-C-1042",
    pass_code_short: "A7K9X2",
    account_user_id: "44444444-4444-4444-8444-444444444444",
    patient_id: null,
    family_member_relation: "self" as const,
    phone: "9845012345",
    patient_name: "Ananya Rao",
    patient_age: 34,
    patient_gender: "female" as const,
    email: "ananya@example.com",
    tower_block: "Tower B",
    flat_number: "B-402",
    is_walk_in: false,
    includes_free_vitals: true,
    includes_free_cbc: true,
    free_cbc_granted: true,
    free_cbc_queue_number: 42,
    wants_pre_test_doctor_consult: true,
    fasting_plan: "fasting" as const,
    source: "rwa_whatsapp",
    utm_source: "rwa_whatsapp",
    utm_medium: null,
    utm_campaign: null,
    wants_home_visit_launch_notify: true,
    home_visit_interests: ["senior_care"],
    whatsapp_opt_in: true,
    email_opt_in: true,
    initial_amount: 499,
    addon_amount: 299,
    total_amount: 798,
    paid_amount: 798,
    payment_status: "paid" as const,
    payment_method: "upi" as const,
    paid_at: "2026-12-14T03:00:00.000Z",
    status: "samples_in_lab" as const,
    booked_slot_start_at: "2026-12-14T02:30:00.000Z",
    actual_checkin_at: "2026-12-14T02:25:00.000Z",
    early_arrival_override: false,
    arrival_variance_min: -5,
    vitals_recorded_at: "2026-12-14T02:32:00.000Z",
    consult_completed_at: "2026-12-14T02:40:00.000Z",
    blood_drawn_at: "2026-12-14T02:48:00.000Z",
    lab_dispatched_at: "2026-12-14T04:00:00.000Z",
    report_uploaded_at: null,
    report_viewed_at: null,
    timeline: [
      {
        status: "samples_in_lab" as const,
        at: "2026-12-14T04:00:00.000Z",
        by: "QXL Courier Desk",
        note: "Sent to QXL batch QXL-SS-B01",
      },
    ],
    version: 3,
    created_at: "2026-12-10T10:00:00.000Z",
    // Adversarial internal fields injected onto row object
    qxl_order_ref: "QXL-ORD-999",
    labSample: { tubeId: "TUBE-1", qxlTestCodes: ["QXL-CBC"] },
  };

  const dto = toPatientRegistrationDto(fakeRow, {
    camp: {
      id: fakeRow.camp_id,
      slug: "salarpuria-sanctity",
      title: "Salarpuria Sanctity Health Camp",
      venue: "Clubhouse Lawn",
      camp_date: "2026-12-14",
      date_tbd: false,
    },
    societyName: "Salarpuria Sanctity",
    latestReport: {
      id: "55555555-5555-4555-8555-555555555555",
      registration_id: fakeRow.id,
      version: 1,
      display_filename: "QXL-Report-NV-SS-0042.pdf",
      mime_type: "application/pdf",
      size_bytes: 12000,
      doctor_review_status: "reviewed",
      doctor_review_note: "Reviewed after QXL upload",
      uploaded_at: "2026-12-14T12:00:00.000Z",
      first_viewed_at: null,
      view_count: 0,
    },
  });

  const serialized = JSON.stringify(dto);
  assert.ok(!QXL_RE.test(serialized), `Patient DTO leaked QXL string: ${serialized}`);
  assert.equal("qxl_order_ref" in dto, false);
  assert.equal("labSample" in dto, false);
  assert.equal("arrivalVarianceMin" in dto, false);
  assert.equal(dto.qrPayload, "NV-CAMP:NV-SS-0042:A7K9X2");
  assert.equal(dto.statusDescription, "Your samples have been taken to our NABL-accredited partner lab for processing.");
});

// ---------------------------------------------------------------------------
// 3. QR Generation & Pass Verification
// ---------------------------------------------------------------------------
test("3. QR Generation & Pass Verification: ISO SVG/DataURI encoder and payload parser", async () => {
  const { generatePassCodeShort } = await import("../src/server/camp-service.ts");

  const payload = formatCampQrPayload("nv-ss-0042", "a7k9x2");
  assert.equal(payload, "NV-CAMP:NV-SS-0042:A7K9X2");

  const matrix = generateQrMatrix(payload, { ecc: "Q" });
  assert.ok(matrix.version >= 1 && matrix.version <= 10);
  assert.equal(matrix.modules.length, matrix.size);

  const svg = generateQrSvg(payload, { size: 180, quietZone: 4 });
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes('width="180"'));
  assert.ok(svg.includes("<path d="));
  assert.ok(svg.endsWith("</svg>"));

  const dataUri = generateQrDataUri(payload);
  assert.ok(dataUri.startsWith("data:image/svg+xml;charset=utf-8,"));

  // Valid parses
  assert.deepEqual(parseCampQrPayload("NV-CAMP:NV-SS-0042:A7K9X2"), {
    bookingCode: "NV-SS-0042",
    passCodeShort: "A7K9X2",
  });
  assert.deepEqual(parseCampQrPayload("  nv-ss-0042  "), {
    bookingCode: "NV-SS-0042",
    passCodeShort: null,
  });

  // Malformed rejections
  assert.equal(parseCampQrPayload(""), null);
  assert.equal(parseCampQrPayload("   "), null);
  assert.equal(parseCampQrPayload("NV-CAMP:NV-SS-0042"), null);
  assert.equal(parseCampQrPayload("NV-CAMP:NV-SS-0042:12"), null);
  assert.equal(parseCampQrPayload("random-text-123"), null);

  // Ambiguity-free short pass code
  const code = generatePassCodeShort(6);
  assert.match(code, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
});

// ---------------------------------------------------------------------------
// 4. Camp Vitals Red Flags
// ---------------------------------------------------------------------------
test("4. Camp Vitals Red Flags: normal, hypertensive crisis, hypoxia, critical hypoglycemia & hyperglycemia", async () => {
  const { computeVitalsRedFlags } = await import("../src/server/camp-service.ts");

  const normal = computeVitalsRedFlags({
    spo2: 98,
    bpSystolic: 118,
    bpDiastolic: 76,
    heartRateBpm: 74,
    weightKg: 66.5,
    sugarMgDl: 94,
    sugarType: "fasting",
  });
  assert.equal(normal.hasRedFlag, false);
  assert.equal(normal.highestSeverity, "none");
  assert.deepEqual(normal.redFlagCodes, []);

  const bpCrisis = computeVitalsRedFlags({ bpSystolic: 186, bpDiastolic: 122, spo2: 97 });
  assert.equal(bpCrisis.hasRedFlag, true);
  assert.equal(bpCrisis.highestSeverity, "critical");
  assert.ok(bpCrisis.redFlagCodes.includes("BP_HYPERTENSIVE_CRISIS"));

  const hypoxia = computeVitalsRedFlags({ spo2: 89, bpSystolic: 122, bpDiastolic: 78 });
  assert.equal(hypoxia.hasRedFlag, true);
  assert.equal(hypoxia.highestSeverity, "critical");
  assert.ok(hypoxia.redFlagCodes.includes("SPO2_CRITICAL_HYPOXIA"));

  const hypoSugar = computeVitalsRedFlags({ sugarMgDl: 54, sugarType: "fasting", spo2: 98 });
  assert.equal(hypoSugar.hasRedFlag, true);
  assert.equal(hypoSugar.highestSeverity, "critical");
  assert.ok(hypoSugar.redFlagCodes.includes("SUGAR_CRITICAL_HYPOGLYCEMIA"));

  const hyperSugar = computeVitalsRedFlags({ sugarMgDl: 385, sugarType: "random", spo2: 98 });
  assert.equal(hyperSugar.hasRedFlag, true);
  assert.equal(hyperSugar.highestSeverity, "critical");
  assert.ok(hyperSugar.redFlagCodes.includes("SUGAR_CRITICAL_HYPERGLYCEMIA"));

  const warningOnly = computeVitalsRedFlags({ bpSystolic: 164, bpDiastolic: 102, spo2: 93 });
  assert.equal(warningOnly.hasRedFlag, false);
  assert.equal(warningOnly.highestSeverity, "warning");
  assert.ok(warningOnly.redFlagCodes.includes("BP_STAGE2_ELEVATED"));
  assert.ok(warningOnly.redFlagCodes.includes("SPO2_LOW"));
});

// ---------------------------------------------------------------------------
// 5. PHI Scrubber & Camp / WhatsApp Notification Hrefs
// ---------------------------------------------------------------------------
test("5. PHI Scrubber & Notification Href: camp codes, flats/towers, report routes & role deep-links", () => {
  const raw = "Resident NV-SS-0042 customer NV-C-1001 report /camp/report/tokSecret9988 phone +91 98450 12345";
  const scrubbed = scrubPhiString(raw);
  assert.ok(!scrubbed.includes("NV-SS-0042"));
  assert.ok(!scrubbed.includes("NV-C-1001"));
  assert.ok(!scrubbed.includes("tokSecret9988"));
  assert.ok(!scrubbed.includes("98450"));

  const obj = scrubPhiObject({
    flat_number: "B-402",
    tower_block: "Tower B",
    flat: "402",
    tower: "B",
    camp_slug: "salarpuria-sanctity",
    wants_consult: true,
  });
  assert.equal(obj.flat_number, "[REDACTED]");
  assert.equal(obj.tower_block, "[REDACTED]");
  assert.equal(obj.flat, "[REDACTED]");
  assert.equal(obj.tower, "[REDACTED]");
  assert.equal(obj.camp_slug, "salarpuria-sanctity");
  assert.equal(obj.wants_consult, true);

  assert.equal(
    sanitizeRoutePath("/app/camp/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03/report?v=1"),
    "/app/camp/:id/report",
  );
  assert.equal(sanitizeRoutePath("/camp/report/secretToken123456"), "/camp/report/:token");
  assert.equal(isClinicalPhiRoute("/app/camp/6f2b9c1e-3d5a-4f0e-9b7c-2a1d8e4f6c03/report"), true);
  assert.equal(isClinicalPhiRoute("/camp/report/secretToken123456"), true);

  // Notification Href & priority inference
  assert.equal(inferNotificationHref("customer", { campRegistrationId: "reg-42" }), "/app/camp/reg-42");
  assert.equal(inferNotificationHref("admin", { campRegistrationId: "reg-42" }), "/admin/camp?registrationId=reg-42");
  assert.equal(inferNotificationHref("nurse", { campRegistrationId: "reg-42" }), "/camp-desk?registrationId=reg-42");
  assert.equal(inferNotificationHref("doctor", { campRegistrationId: "reg-42" }), "/camp-desk?registrationId=reg-42");
  assert.equal(inferNotificationHref("admin", { category: "whatsapp" }), "/admin/whatsapp");
  assert.equal(inferNotificationPriority({ category: "whatsapp", title: "New WhatsApp message" }), "action");
  assert.equal(inferNotificationPriority({ title: "Blood draw successful · NV-SS-0042" }), "action");
});

// ---------------------------------------------------------------------------
// 6. WhatsApp Templates & Email Zero-Attachment / Zero-QXL Checks
// ---------------------------------------------------------------------------
test("6. WhatsApp Templates & Email Zero-Attachment Guard: all camp templates are zero-QXL & link-only", async () => {
  const { renderWhatsAppTemplatePreview } = await import("../src/server/whatsapp.ts");
  const { renderLifecycleEmail } = await import("../src/server/email.ts");

  const waCases: Array<{
    name:
      | "nivar_camp_registered"
      | "nivar_camp_slot_reminder"
      | "nivar_camp_blood_drawn"
      | "nivar_camp_samples_in_lab"
      | "nivar_camp_report_ready"
      | "nivar_camp_noshow_nudge";
    params: string[];
    btn?: string;
    mustMatch: RegExp;
  }> = [
    {
      name: "nivar_camp_registered",
      params: ["Ananya", "NV-SS-0042", "8:00 AM – 8:30 AM", "Salarpuria Sanctity Clubhouse"],
      btn: "app/camp/reg-42",
      mustMatch: /NV-SS-0042/,
    },
    {
      name: "nivar_camp_slot_reminder",
      params: ["NV-SS-0042", "8:00 AM – 8:30 AM", "Salarpuria Sanctity Clubhouse"],
      btn: "app/camp/reg-42",
      mustMatch: /arriving early/i,
    },
    {
      name: "nivar_camp_blood_drawn",
      params: ["Ananya", "NV-SS-0042", "Salarpuria Sanctity"],
      btn: "app/camp/reg-42",
      mustMatch: /12–24 hours/i,
    },
    {
      name: "nivar_camp_samples_in_lab",
      params: ["NV-SS-0042"],
      mustMatch: /NABL-accredited partner lab/i,
    },
    {
      name: "nivar_camp_report_ready",
      params: ["Ananya", "NV-SS-0042", "Salarpuria Sanctity"],
      btn: "app/camp/reg-42/report",
      mustMatch: /report \(NV-SS-0042\) is ready/i,
    },
    {
      name: "nivar_camp_noshow_nudge",
      params: ["Ananya", "NV-SS-0042", "8:00 AM – 8:30 AM", "Salarpuria Sanctity", "5:00 PM"],
      mustMatch: /still open until 5:00 PM/i,
    },
  ];

  for (const c of waCases) {
    const preview = renderWhatsAppTemplatePreview(c.name, c.params, c.btn);
    assert.ok(preview.length > 20, `${c.name} preview must be non-empty`);
    assert.match(preview, c.mustMatch, `${c.name} preview did not match expected copy`);
    assert.ok(!QXL_RE.test(preview), `${c.name} leaked QXL: ${preview}`);
  }

  // Email camp templates
  const secureReportUrl = "https://www.nivarhealth.com/camp/report/secureTok123";
  const reportEmail = renderLifecycleEmail("camp_report_ready", {
    firstName: "Ananya",
    bookingCode: "NV-SS-0042",
    societyName: "Salarpuria Sanctity",
    campRegistrationId: "reg-42",
    reportUrl: secureReportUrl,
  });

  assert.equal("attachments" in reportEmail, false, "Camp report email must NEVER include an attachments field");
  assert.ok(reportEmail.html.includes(secureReportUrl), "Camp report HTML email must include secure report link");
  assert.ok(reportEmail.text.includes(secureReportUrl), "Camp report text email must include secure report link");
  assert.match(reportEmail.html, /DPDP Act 2023/i);
  assert.match(reportEmail.from, /reports@/i);
  assert.ok(!QXL_RE.test(reportEmail.subject));
  assert.ok(!QXL_RE.test(reportEmail.html));
  assert.ok(!QXL_RE.test(reportEmail.text));

  for (const key of ["camp_registered", "camp_slot_reminder", "camp_blood_drawn"] as const) {
    const rendered = renderLifecycleEmail(key, {
      firstName: "Ananya",
      bookingCode: "NV-SS-0042",
      customerCode: "NV-C-1042",
      societyName: "Salarpuria Sanctity",
      slotLabel: "8:00 AM – 8:30 AM",
      campRegistrationId: "reg-42",
    });
    assert.ok(!QXL_RE.test(rendered.subject + rendered.html + rendered.text), `Email ${key} leaked QXL`);
  }

  // Verify email.ts transport layer never constructs MIME attachments
  const emailSrc = fs.readFileSync(path.join(WEB_ROOT, "src/server/email.ts"), "utf8");
  assert.ok(!/\battachments\s*:/i.test(stripComments(emailSrc)), "email.ts transport must not send email attachments");
});

// ---------------------------------------------------------------------------
// 7. SQL Migration Structural Guard
// ---------------------------------------------------------------------------
test("7. SQL Migration Structural Guard: FCFS 100 cap, 1-per-phone index, 5/slot, Storage guard, QXL RLS & safeupdate", () => {
  const migrationPath = path.join(REPO_ROOT, "supabase/migrations/20261205000000_society_health_camps.sql");
  assert.ok(fs.existsSync(migrationPath), "Society health camps migration file must exist");
  const sql = fs.readFileSync(migrationPath, "utf8");

  // 1 free CBC per mobile number partial unique index
  assert.match(sql, /create unique index if not exists camp_registrations_one_free_cbc_per_phone_uidx/i);

  // Canonical Salarpuria Sanctity defaults: 100 FCFS free CBC, 5 per 30-min slot
  assert.match(sql, /free_cbc_quota\s+int\s+not\s+null\s+default\s+100/i);
  assert.match(sql, /default_slot_capacity\s+int\s+not\s+null\s+default\s+5/i);
  assert.match(sql, /slot_interval_minutes\s+int\s+not\s+null\s+default\s+30/i);
  assert.match(sql, /'salarpuria-sanctity'/i);

  // Guarded Supabase Storage bucket creation (works when local Docker omits storage container)
  assert.match(sql, /if\s+to_regclass\(\s*'storage\.buckets'\s*\)\s+is\s+not\s+null/i);

  // Strict zero-anon & admin-only RLS on internal QXL / partner tables
  assert.match(sql, /revoke\s+all\s+on\s+public\.camp_lab_batches\s+from\s+anon/i);
  assert.match(sql, /revoke\s+all\s+on\s+public\.camp_lab_samples\s+from\s+anon/i);
  assert.match(sql, /revoke\s+all\s+on\s+public\.camp_catalog_lab_mappings\s+from\s+anon/i);
  assert.match(sql, /revoke\s+all\s+on\s+public\.camp_society_internal\s+from\s+anon/i);
  assert.match(sql, /create policy "camp_lab_batches: admin read" on public\.camp_lab_batches/i);
  assert.match(sql, /create policy "camp_lab_samples: admin read" on public\.camp_lab_samples/i);

  // Safeupdate compliance in purge_camp_data_for_cleanup
  const purgeIdx = sql.indexOf("create or replace function public.purge_camp_data_for_cleanup");
  assert.ok(purgeIdx !== -1, "purge_camp_data_for_cleanup RPC must exist");
  const purgeSlice = sql.slice(purgeIdx, purgeIdx + 3000);
  assert.match(purgeSlice, /delete\s+from\s+public\.camp_lab_samples\s+where\s+true/i);
  assert.match(purgeSlice, /delete\s+from\s+public\.camp_lab_batches\s+where\s+true/i);
  assert.match(purgeSlice, /revoke\s+execute\s+on\s+function\s+public\.purge_camp_data_for_cleanup/i);

  // WhatsApp message_type CHECK constraint covers every inbound/outbound messageType emitted by webhook & adapter
  const waCheckMatch = /whatsapp_messages_message_type_check[\s\S]{0,400}check\s*\(\s*message_type\s+in\s*\(([^)]+)\)\s*\)/i.exec(sql);
  assert.ok(waCheckMatch, "whatsapp_messages_message_type_check constraint must exist");
  const allowedMsgTypes = waCheckMatch[1];
  for (const t of [
    "text",
    "template",
    "document",
    "image",
    "interactive",
    "button",
    "system",
    "audio",
    "video",
    "location",
    "unknown",
  ]) {
    assert.match(
      allowedMsgTypes,
      new RegExp(`'${t}'`, "i"),
      `whatsapp_messages_message_type_check must allow '${t}'`,
    );
  }

  // Phase 3 schema columns & RPC security guards
  assert.match(sql, /\bfree_cbc_mode\b/i, "camps.free_cbc_mode column must exist");
  assert.match(sql, /\bprice_override_amount\b/i, "camp_registrations.price_override_amount column must exist");
  assert.match(sql, /\bcustom_unit_price\b/i, "camp_registration_items.custom_unit_price column must exist");
  assert.match(sql, /\bbmi_risk_bucket\b/i, "camp_vitals.bmi_risk_bucket generated column must exist");
  assert.match(sql, /\bp_allow_slot_overflow\b/i, "create_camp_registration must accept p_allow_slot_overflow");

  for (const fnName of [
    "remove_camp_registration_item",
    "claim_free_cbc_for_existing_registration",
    "override_camp_registration_price",
  ]) {
    const fnIdx = sql.indexOf(`create or replace function public.${fnName}`);
    assert.ok(fnIdx !== -1, `RPC public.${fnName} must exist in migration`);
    const fnSlice = sql.slice(fnIdx, fnIdx + 4500);
    assert.match(fnSlice, /set\s+search_path\s*=\s*''/i, `public.${fnName} must pin set search_path = ''`);
    assert.match(
      sql,
      new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${fnName}\\([^)]*\\)\\s+from\\s+public,\\s*anon,\\s*authenticated`, "i"),
      `public.${fnName} must revoke execute from public, anon, authenticated`,
    );
  }

  // Phase 4: Official finalized Salarpuria Sanctity pricing card + Free On-Site ECG (worth ₹399)
  const seedStart = sql.indexOf("'salarpuria-sanctity'");
  assert.ok(seedStart !== -1, "Salarpuria Sanctity seed section must exist");
  const seedSql = sql.slice(seedStart);

  assert.match(
    seedSql,
    /'finalized',\s*'Official Salarpuria Sanctity Camp Rates/i,
    "Salarpuria Sanctity camp must be seeded with pricing_status = 'finalized'",
  );

  // 5 finalized Health Packages (exact names, camp_price, mrp_price)
  const expectedPackages: Array<[string, string, number, number]> = [
    ["PKG_HEART_HEALTH", "Heart Health", 399, 448],
    ["PKG_DIABETES_CARE", "Diabetes Care", 549, 677],
    ["PKG_BASIC_HEALTH", "Basic Health Check", 899, 1146],
    ["PKG_ENERGY_VITALITY", "Energy and Vitality Check", 1199, 1396],
    ["PKG_COMPLETE_WELLNESS", "Complete Package", 1549, 2143],
  ];
  for (const [code, name, price, mrp] of expectedPackages) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(
      seedSql,
      new RegExp(`'${code}'\\s*,\\s*'subsidized_package'\\s*,\\s*'${escapedName}'[\\s\\S]{0,420}?\\b${price}\\s*,\\s*${mrp}\\b`, "i"),
      `Finalized package ${code} (${name}) must be seeded at ₹${price} (MRP ₹${mrp})`,
    );
  }

  // 10 finalized paid Individual Blood Tests (exact codes & prices)
  const expectedIndividualTests: Array<[string, string, number]> = [
    ["TEST_FBS", "Fasting Blood Sugar (FBS)", 79],
    ["TEST_URIC_ACID", "Serum Uric Acid", 79],
    ["TEST_HBA1C", "Glycated Haemoglobin (HbA1c)", 199],
    ["TEST_THYROID", "Thyroid Profile (T3, T4, TSH)", 199],
    ["TEST_LIPID", "Lipid Profile", 249],
    ["TEST_LFT", "Liver Function Test (LFT)", 299],
    ["TEST_IRON", "Iron Profile (Basic, without Ferritin)", 399],
    ["TEST_KFT", "Kidney Function Test (KFT)", 399],
    ["TEST_VIT_B12", "Vitamin B12", 399],
    ["TEST_VIT_D", "25-Hydroxy Vitamin D (25-OH)", 399],
  ];
  for (const [code, name, price] of expectedIndividualTests) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(
      seedSql,
      new RegExp(`'${code}'\\s*,\\s*'subsidized_test'\\s*,\\s*'${escapedName}'[\\s\\S]{0,320}?\\b${price}\\s*,\\s*\\d+\\b`, "i"),
      `Finalized individual test ${code} (${name}) must be seeded at ₹${price}`,
    );
  }

  // Free On-Site Smart ECG (worth ₹399, item_type = 'free_vital', camp_price = 0, mrp_price = 399)
  assert.match(
    seedSql,
    /'FREE_ECG'\s*,\s*'free_vital'\s*,\s*'Electrocardiogram \(ECG\)'[\s\S]{0,380}?\b0\s*,\s*399\s*,\s*true\s*,\s*true\s*,\s*'FREE · Worth ₹399'/i,
    "FREE_ECG (Electrocardiogram (ECG)) must be seeded as free_vital at ₹0 (MRP ₹399, 'FREE · Worth ₹399')",
  );
});

// ---------------------------------------------------------------------------
// 8. Phase 3: BMI Calculator & South Asian Clinical Risk Cutoffs
// ---------------------------------------------------------------------------
test("8. Phase 3 BMI Calculator: South Asian cutoffs (Underweight, Normal, Overweight, Obese) & invalid inputs", () => {
  // Invalid / missing inputs return null cleanly
  assert.equal(computeBmiAndCategory(null, 170), null);
  assert.equal(computeBmiAndCategory(65, null), null);
  assert.equal(computeBmiAndCategory(undefined, undefined), null);
  assert.equal(computeBmiAndCategory(0, 170), null);
  assert.equal(computeBmiAndCategory(65, 0), null);
  assert.equal(computeBmiAndCategory(-60, 170), null);
  assert.equal(computeBmiAndCategory(65, -170), null);
  assert.equal(computeBmiAndCategory(Number.NaN, 170), null);
  assert.equal(computeBmiAndCategory(65, Number.POSITIVE_INFINITY), null);

  // Underweight (< 18.5): 48 kg / (1.68 m)^2 = 17.0
  assert.deepEqual(computeBmiAndCategory(48, 168), {
    bmi: 17.0,
    bucket: "underweight",
    label: "Underweight",
  });

  // Normal lower boundary (18.5): 53.5 kg / (1.70 m)^2 = 18.5
  assert.deepEqual(computeBmiAndCategory(53.5, 170), {
    bmi: 18.5,
    bucket: "normal",
    label: "Normal",
  });

  // Normal upper boundary (22.9): 66.2 kg / (1.70 m)^2 = 22.9
  assert.deepEqual(computeBmiAndCategory(66.2, 170), {
    bmi: 22.9,
    bucket: "normal",
    label: "Normal",
  });

  // Overweight lower boundary (23.0 — South Asian cutoff): 66.5 kg / (1.70 m)^2 = 23.0
  assert.deepEqual(computeBmiAndCategory(66.5, 170), {
    bmi: 23.0,
    bucket: "overweight",
    label: "Overweight",
  });

  // Overweight upper boundary (24.9): 72.0 kg / (1.70 m)^2 = 24.9
  assert.deepEqual(computeBmiAndCategory(72.0, 170), {
    bmi: 24.9,
    bucket: "overweight",
    label: "Overweight",
  });

  // Obese (>= 25.0 — South Asian cutoff): 72.3 kg / (1.70 m)^2 = 25.0
  assert.deepEqual(computeBmiAndCategory(72.3, 170), {
    bmi: 25.0,
    bucket: "obese",
    label: "Obese",
  });

  // Clearly obese: 85 kg / (1.70 m)^2 = 29.4
  assert.deepEqual(computeBmiAndCategory(85, 170), {
    bmi: 29.4,
    bucket: "obese",
    label: "Obese",
  });
});

// ---------------------------------------------------------------------------
// 9. Phase 3: Duplicate Package / Individual Test Overlap Guard
// ---------------------------------------------------------------------------
test("9. Phase 3 Catalog Overlap Guard: prevents double-selecting individual tests covered by a package", () => {
  const catalog = [
    {
      id: "pkg-complete",
      code: "PKG_COMPLETE_WELLNESS",
      name: "Complete Wellness",
      itemType: "subsidized_package" as const,
      includedTests: ["CBC", "HbA1c", "Lipid Profile", "LFT", "KFT", "Thyroid", "Vit D", "Vit B12"],
    },
    {
      id: "pkg-diabetes",
      code: "PKG_DIABETES_CARE",
      name: "Diabetes Care",
      itemType: "subsidized_package" as const,
      includedTests: ["HbA1c", "Fasting Blood Sugar (FBS)", "KFT"],
    },
    {
      id: "t-hba1c",
      code: "TEST_HBA1C",
      name: "HbA1c",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "t-fbs",
      code: "TEST_FBS",
      name: "Fasting Blood Sugar (FBS)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "t-lipid",
      code: "TEST_LIPID",
      name: "Lipid Profile",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "t-vitd",
      code: "TEST_VITD",
      name: "Vitamin D (25-OH)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "t-vitb12",
      code: "TEST_VITB12",
      name: "Vitamin B12",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "t-kft",
      code: "TEST_KFT",
      name: "Kidney Function Test (KFT)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "t-uric",
      code: "TEST_URIC",
      name: "Uric Acid (Serum)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "t-iron",
      code: "TEST_IRON",
      name: "Iron Profile (Basic)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
  ];

  // No packages selected -> no overlap
  assert.deepEqual(findOverlappingCatalogTestCodes([], catalog), {});
  assert.deepEqual(findOverlappingCatalogTestCodes(["t-hba1c", "t-uric"], catalog), {});

  // Selecting Complete Wellness covers HbA1c, Lipid, Vit D, Vit B12, KFT — NOT FBS, Uric Acid, or Iron
  const overlapComplete = findOverlappingCatalogTestCodes(["pkg-complete"], catalog);
  assert.equal(overlapComplete.TEST_HBA1C, "Complete Wellness");
  assert.equal(overlapComplete.TEST_LIPID, "Complete Wellness");
  assert.equal(overlapComplete.TEST_VITD, "Complete Wellness");
  assert.equal(overlapComplete.TEST_VITB12, "Complete Wellness");
  assert.equal(overlapComplete.TEST_KFT, "Complete Wellness");
  assert.equal(overlapComplete.TEST_FBS, undefined);
  assert.equal(overlapComplete.TEST_URIC, undefined);
  assert.equal(overlapComplete.TEST_IRON, undefined);

  // Works when selected by package code as well
  const overlapDiabetes = findOverlappingCatalogTestCodes(["PKG_DIABETES_CARE"], catalog);
  assert.equal(overlapDiabetes.TEST_HBA1C, "Diabetes Care");
  assert.equal(overlapDiabetes.TEST_FBS, "Diabetes Care");
  assert.equal(overlapDiabetes.TEST_KFT, "Diabetes Care");
  assert.equal(overlapDiabetes.TEST_LIPID, undefined);

  // Phase 4: Official finalized catalog names + FREE_ECG must NEVER be falsely flagged as overlapping
  const finalizedCatalog = [
    {
      id: "fin-pkg-complete",
      code: "PKG_COMPLETE_WELLNESS",
      name: "Complete Package",
      itemType: "subsidized_package" as const,
      includedTests: [
        "CBC (Free)",
        "HbA1c",
        "Lipid Profile",
        "Liver Function Test (LFT)",
        "Kidney Function Test (KFT)",
        "Thyroid Profile (T3, T4, TSH)",
        "25-Hydroxy Vitamin D (25-OH)",
        "Vitamin B12",
      ],
    },
    {
      id: "fin-pkg-energy",
      code: "PKG_ENERGY_VITALITY",
      name: "Energy and Vitality Check",
      itemType: "subsidized_package" as const,
      includedTests: [
        "CBC (Free)",
        "Thyroid Profile (T3, T4, TSH)",
        "Iron Profile (Basic, without Ferritin)",
        "25-Hydroxy Vitamin D (25-OH)",
        "Vitamin B12",
      ],
    },
    {
      id: "fin-pkg-heart",
      code: "PKG_HEART_HEALTH",
      name: "Heart Health",
      itemType: "subsidized_package" as const,
      includedTests: ["CBC (Free)", "Lipid Profile", "HbA1c"],
    },
    {
      id: "fin-t-hba1c",
      code: "TEST_HBA1C",
      name: "Glycated Haemoglobin (HbA1c)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "fin-t-vitd",
      code: "TEST_VIT_D",
      name: "25-Hydroxy Vitamin D (25-OH)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "fin-t-iron",
      code: "TEST_IRON",
      name: "Iron Profile (Basic, without Ferritin)",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "fin-t-uric",
      code: "TEST_URIC_ACID",
      name: "Serum Uric Acid",
      itemType: "subsidized_test" as const,
      includedTests: [],
    },
    {
      id: "fin-free-ecg",
      code: "FREE_ECG",
      name: "Electrocardiogram (ECG)",
      itemType: "free_vital" as const,
      includedTests: ["12-Lead Smart ECG", "Heart Rhythm & Rate Assessment"],
    },
  ];

  const overlapFinComplete = findOverlappingCatalogTestCodes(["fin-pkg-complete"], finalizedCatalog);
  assert.equal(overlapFinComplete.TEST_HBA1C, "Complete Package");
  assert.equal(overlapFinComplete.TEST_VIT_D, "Complete Package");
  assert.equal(overlapFinComplete.TEST_IRON, undefined);
  assert.equal(overlapFinComplete.TEST_URIC_ACID, undefined);
  assert.equal(overlapFinComplete.FREE_ECG, undefined, "FREE_ECG must never be blocked by Complete Package");

  const overlapFinEnergy = findOverlappingCatalogTestCodes(["fin-pkg-energy"], finalizedCatalog);
  assert.equal(overlapFinEnergy.TEST_IRON, "Energy and Vitality Check");
  assert.equal(overlapFinEnergy.TEST_VIT_D, "Energy and Vitality Check");
  assert.equal(overlapFinEnergy.TEST_HBA1C, undefined);
  assert.equal(overlapFinEnergy.FREE_ECG, undefined, "FREE_ECG must never be blocked by Energy and Vitality Check");

  const overlapAllPkgs = findOverlappingCatalogTestCodes(
    ["fin-pkg-complete", "fin-pkg-energy", "fin-pkg-heart"],
    finalizedCatalog,
  );
  assert.equal(overlapAllPkgs.FREE_ECG, undefined, "FREE_ECG must never be flagged overlapping with any blood package");
});

// ---------------------------------------------------------------------------
// 10. Phase 5: Dynamic QR Destination Security Fuzzing & HTTP 307 No-Store Guard
// ---------------------------------------------------------------------------
test("10. Phase 5 Dynamic QR Security: open-redirect/XSS fuzzing, host-header pinning & HTTP 307 no-store guard", async () => {
  // 10a. Blocked malicious URL payloads
  const maliciousUrls = [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(document.cookie)",
    "  javascript:void(0)  ",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.com/phish",
    "///evil.com/phish",
    "\\\\evil.com\\phish",
    "https://www.nivarhealth.com\\@evil.com",
    "http://evil.com/camp",
    "http://phishing.example.org/login",
    "https://user:pass@www.nivarhealth.com/camp",
    "https://www.nivarhealth.com/camp\r\nSet-Cookie: session=evil",
    "https://www.nivarhealth.com/camp\nX-Injected: 1",
    "/camp/salarpuria-sanctity\r\nLocation: https://evil.com",
    "",
    "   ",
    "ftp://files.example.com/report.pdf",
  ];

  for (const url of maliciousUrls) {
    const res = validateSafeQrDestination({ targetType: "url", destinationUrl: url });
    assert.equal(res.ok, false, `Expected validateSafeQrDestination to REJECT unsafe URL: ${JSON.stringify(url)}`);
  }

  // 10b. Blocked invalid WhatsApp numbers & control chars
  const invalidPhones = ["", "12345", "0123456789", "5551234567", "9538942727\r\n", "9538942727999"];
  for (const phone of invalidPhones) {
    const res = validateSafeQrDestination({ targetType: "whatsapp", whatsappPhone: phone });
    assert.equal(res.ok, false, `Expected validateSafeQrDestination to REJECT phone: ${JSON.stringify(phone)}`);
  }

  const badMsgRes = validateSafeQrDestination({
    targetType: "whatsapp",
    whatsappPhone: "9538942727",
    whatsappMessage: "Hello\r\nInjected",
  });
  assert.equal(badMsgRes.ok, false, "WhatsApp message with CR control characters must be rejected");

  // 10c. Blocked malformed camp slug
  const badCampSlugRes = validateSafeQrDestination({
    targetType: "camp_registration",
    campSlug: "../admin/qr",
  });
  assert.equal(badCampSlugRes.ok, false, "Path-traversal camp slug must be rejected");

  // 10d. Accepted safe destinations
  const waOk = validateSafeQrDestination({
    targetType: "whatsapp",
    whatsappPhone: "+91 95389 42727",
    whatsappMessage: "Hi Nivar Health! Book camp.",
  });
  assert.equal(waOk.ok, true);
  if (waOk.ok) {
    assert.equal(waOk.normalizedPhone, "9538942727");
    assert.equal(
      waOk.resolvedUrl,
      "https://wa.me/919538942727?text=Hi%20Nivar%20Health!%20Book%20camp.",
    );
  }

  const waBareOk = validateSafeQrDestination({
    targetType: "whatsapp",
    whatsappPhone: "9538942727",
    whatsappMessage: "",
  });
  assert.equal(waBareOk.ok, true);
  if (waBareOk.ok) {
    assert.equal(waBareOk.resolvedUrl, "https://wa.me/919538942727");
  }

  const httpsOk = validateSafeQrDestination({
    targetType: "url",
    destinationUrl: "https://www.nivarhealth.com/camp/salarpuria-sanctity?src=banner",
  });
  assert.equal(httpsOk.ok, true);
  if (httpsOk.ok) {
    assert.equal(httpsOk.resolvedUrl, "https://www.nivarhealth.com/camp/salarpuria-sanctity?src=banner");
  }

  const relOk = validateSafeQrDestination({
    targetType: "url",
    destinationUrl: "/camp/salarpuria-sanctity",
  });
  assert.equal(relOk.ok, true);
  if (relOk.ok) {
    assert.equal(relOk.resolvedUrl, "/camp/salarpuria-sanctity");
  }

  const campRegOk = validateSafeQrDestination({
    targetType: "camp_registration",
    campSlug: "salarpuria-sanctity",
    slug: "salarpuria-register",
    siteOrigin: "https://www.nivarhealth.com",
  });
  assert.equal(campRegOk.ok, true);
  if (campRegOk.ok) {
    assert.equal(
      campRegOk.resolvedUrl,
      "https://www.nivarhealth.com/camp/salarpuria-sanctity?src=qr_salarpuria-register",
    );
  }

  // 10e. Static guard on src/app/q/[slug]/route.ts: strictly 307 + no-store, NEVER 301/308
  const redirectRoutePath = path.join(WEB_ROOT, "src/app/q/[slug]/route.ts");
  assert.ok(fs.existsSync(redirectRoutePath), "src/app/q/[slug]/route.ts must exist");
  const redirectCode = stripComments(fs.readFileSync(redirectRoutePath, "utf8"));

  assert.match(redirectCode, /status:\s*307\b/, "/q/[slug] must use HTTP 307 temporary redirect");
  assert.match(redirectCode, /no-store/i, "/q/[slug] must set Cache-Control: no-store");
  assert.match(redirectCode, /X-Robots-Tag/i, "/q/[slug] must set X-Robots-Tag noindex");
  assert.match(redirectCode, /validateSafeQrDestination\s*\(/, "/q/[slug] must call validateSafeQrDestination");
  assert.match(redirectCode, /nivarhealth\.com/, "/q/[slug] must explicitly allowlist trusted nivarhealth.com hosts");
  assert.ok(!/status:\s*301\b/.test(redirectCode), "/q/[slug] must NEVER use permanent HTTP 301");
  assert.ok(!/status:\s*308\b/.test(redirectCode), "/q/[slug] must NEVER use permanent HTTP 308");

  // 10f. Runtime Host-Header / X-Forwarded-Host Open-Redirect Protection on GET /q/[slug]
  const { GET: qrRedirectGet } = await import("../src/app/q/[slug]/route.ts");
  const { NextRequest } = await import("next/server");

  const spoofedHosts = [
    "https://evil.com/q/bad!slug",
    "https://nivarhealth.com.evil.com/q/bad!slug",
    "https://notnivarhealth.com/q/bad!slug",
    "http://evil.com:3000/q/bad!slug",
  ];
  for (const spoofedUrl of spoofedHosts) {
    const parsedSpoof = new URL(spoofedUrl);
    const req = new NextRequest(spoofedUrl, {
      headers: {
        host: parsedSpoof.host,
        "x-forwarded-host": parsedSpoof.host,
        "x-forwarded-proto": parsedSpoof.protocol.replace(":", ""),
      },
    });
    const res = await qrRedirectGet(req, { params: Promise.resolve({ slug: "bad!slug" }) });
    assert.equal(res.status, 307, `Expected 307 for spoofed host ${parsedSpoof.host}`);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/i);
    assert.match(res.headers.get("x-robots-tag") ?? "", /noindex/i);
    const loc = res.headers.get("location") ?? "";
    assert.ok(
      !loc.includes("evil.com") && !loc.includes("notnivarhealth.com"),
      `Host-header spoofing hijacked redirect Location to ${loc}`,
    );
    assert.ok(
      loc.endsWith("/camp/salarpuria-sanctity"),
      `Expected safe fallback camp path, got ${loc}`,
    );
  }

  // Trusted localhost & nivarhealth.com origins are preserved cleanly
  const localReq = new NextRequest("http://localhost:3199/q/bad!slug");
  const localRes = await qrRedirectGet(localReq, { params: Promise.resolve({ slug: "bad!slug" }) });
  assert.equal(localRes.status, 307);
  assert.equal(localRes.headers.get("location"), "http://localhost:3199/camp/salarpuria-sanctity");

  const prodReq = new NextRequest("https://www.nivarhealth.com/q/bad!slug");
  const prodRes = await qrRedirectGet(prodReq, { params: Promise.resolve({ slug: "bad!slug" }) });
  assert.equal(prodRes.status, 307);
  assert.equal(prodRes.headers.get("location"), "https://www.nivarhealth.com/camp/salarpuria-sanctity");
});

// ---------------------------------------------------------------------------
// 11. Phase 5: Admin RBAC Static Security Guard
// ---------------------------------------------------------------------------
test("11. Phase 5 Admin RBAC Static Security Guard: zero unprotected admin routes & strict admin-only sensitive APIs", () => {
  const adminDirs = [
    "src/app/api/admin/camps",
    "src/app/api/admin/whatsapp",
    "src/app/api/admin/qr",
  ];

  const allRouteFiles: string[] = [];
  for (const dir of adminDirs) {
    for (const file of walkCodeFiles(path.join(WEB_ROOT, dir))) {
      if (file.endsWith("route.ts")) allRouteFiles.push(file);
    }
  }

  assert.ok(
    allRouteFiles.length >= 20,
    `Expected >= 20 admin camp/whatsapp/qr route files, found ${allRouteFiles.length}`,
  );

  // Every route file must wrap EVERY exported HTTP verb handler with `withAuth(...)` and an explicit `roles:` array (never allowing `customer`).
  for (const file of allRouteFiles) {
    const rel = path.relative(WEB_ROOT, file);
    const code = stripComments(fs.readFileSync(file, "utf8"));
    const exportedVerbs = [...code.matchAll(/export\s+(?:async\s+function|const)\s+(GET|POST|PATCH|PUT|DELETE)\b/g)];
    assert.ok(exportedVerbs.length > 0, `${rel} must export at least one HTTP handler`);

    for (const m of exportedVerbs) {
      const verb = m[1];
      const idx = m.index ?? 0;
      const snippet = code.slice(idx, idx + 80);
      assert.match(
        snippet,
        new RegExp(`export\\s+const\\s+${verb}\\s*=\\s*withAuth`),
        `${rel} ${verb} handler must be wrapped with withAuth(...)`,
      );
    }

    const roleMatches = [...code.matchAll(/roles\s*:\s*\[([^\]]+)\]/g)];
    assert.ok(
      roleMatches.length >= exportedVerbs.length,
      `${rel} has ${exportedVerbs.length} exported handlers but only ${roleMatches.length} explicit roles allowlists`,
    );

    for (const rm of roleMatches) {
      assert.ok(
        !/["']customer["']/.test(rm[1]),
        `${rel} must NEVER grant customer role access (found roles: [${rm[1]}])`,
      );
    }
  }

  // Strictly admin-only sensitive endpoints (config, payments, pricing, QXL lab, report upload, analytics, waitlist, WhatsApp, QR)
  const strictlyAdminOnlyRoutes = [
    "src/app/api/admin/camps/[campId]/config/route.ts",
    "src/app/api/admin/camps/[campId]/payments/route.ts",
    "src/app/api/admin/camps/[campId]/registrations/[id]/pricing/route.ts",
    "src/app/api/admin/camps/[campId]/lab-batches/route.ts",
    "src/app/api/admin/camps/[campId]/lab-samples/[sampleId]/route.ts",
    "src/app/api/admin/camps/[campId]/registrations/[id]/report/route.ts",
    "src/app/api/admin/camps/[campId]/registrations/[id]/ecg/route.ts",
    "src/app/api/admin/camps/[campId]/registrations/[id]/assign-doctor/route.ts",
    "src/app/api/admin/camps/[campId]/registrations/assign-doctor/route.ts",
    "src/app/api/admin/camps/[campId]/analytics/route.ts",
    "src/app/api/admin/camps/[campId]/waitlist-sync/route.ts",
    "src/app/api/admin/whatsapp/threads/route.ts",
    "src/app/api/admin/whatsapp/threads/[phone]/route.ts",
    "src/app/api/admin/whatsapp/threads/[phone]/read/route.ts",
    "src/app/api/admin/whatsapp/send/route.ts",
    "src/app/api/admin/whatsapp/simulate-inbound/route.ts",
    "src/app/api/admin/qr/route.ts",
    "src/app/api/admin/qr/[id]/route.ts",
  ];

  for (const rel of strictlyAdminOnlyRoutes) {
    const abs = path.join(WEB_ROOT, rel);
    assert.ok(fs.existsSync(abs), `Strictly admin-only route must exist: ${rel}`);
    const code = stripComments(fs.readFileSync(abs, "utf8"));
    const roleMatches = [...code.matchAll(/roles\s*:\s*\[([^\]]+)\]/g)];
    assert.ok(roleMatches.length > 0, `${rel} must specify roles: ["admin"]`);

    for (const rm of roleMatches) {
      const normalized = rm[1].replace(/\s+/g, "");
      assert.ok(
        normalized === '"admin"' || normalized === "'admin'",
        `${rel} MUST strictly enforce roles: ["admin"] only (found roles: [${rm[1]}])`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// 12. Phase 5: Camp Date (2026-12-06), Dynamic QR, Bank Reconciliation & 18 Rates Check
// ---------------------------------------------------------------------------
test("12. Phase 5 Migration & Launch Readiness Guard: 2026-12-06 date, Dynamic QRs, bank reconciliation & all 18 rates", () => {
  const phase5Path = path.join(REPO_ROOT, "supabase/migrations/20261205010000_camp_qr_bank_and_date.sql");
  const basePath = path.join(REPO_ROOT, "supabase/migrations/20261205000000_society_health_camps.sql");

  assert.ok(fs.existsSync(phase5Path), "Phase 5 incremental migration 20261205010000_camp_qr_bank_and_date.sql must exist");
  const p5Sql = fs.readFileSync(phase5Path, "utf8");
  const baseSql = fs.readFileSync(basePath, "utf8");

  // Sunday, 6 Dec 2026 camp date & date_tbd = false
  assert.match(p5Sql, /camp_date\s*=\s*date\s*'2026-12-06'/i);
  assert.match(p5Sql, /date_tbd\s*=\s*false/i);
  assert.match(p5Sql, /generate_camp_slots\(\s*v_camp_id,\s*date\s*'2026-12-06'/i);
  assert.match(baseSql, /date\s*'2026-12-06'/i, "Base migration must also be synced to 2026-12-06");

  // Bank reconciliation schema & widened payment_method
  assert.match(p5Sql, /'bank_transfer'/i);
  assert.match(p5Sql, /\bbank_received_verified\b/i);
  assert.match(p5Sql, /\bbank_verified_at\b/i);
  assert.match(p5Sql, /\bbank_verified_by\b/i);
  assert.match(p5Sql, /\bbank_reference_utr\b/i);
  assert.match(p5Sql, /\bpayment_payer_name\b/i);
  assert.match(p5Sql, /\bpayment_notes\b/i);

  // Dynamic QR tables, strict RLS, zero-anon, search_path pinning & execute revokes
  assert.match(p5Sql, /create table if not exists public\.dynamic_qr_links/i);
  assert.match(p5Sql, /create table if not exists public\.dynamic_qr_scans/i);
  assert.match(p5Sql, /revoke\s+all\s+on\s+public\.dynamic_qr_links\s+from\s+anon/i);
  assert.match(p5Sql, /revoke\s+all\s+on\s+public\.dynamic_qr_scans\s+from\s+anon/i);
  assert.match(p5Sql, /create policy "dynamic_qr_links: admin read" on public\.dynamic_qr_links/i);
  assert.match(p5Sql, /create policy "dynamic_qr_scans: admin read" on public\.dynamic_qr_scans/i);

  for (const fnName of ["record_qr_scan_and_resolve", "admin_qr_analytics_summary"]) {
    const fnIdx = p5Sql.indexOf(`create or replace function public.${fnName}`);
    assert.ok(fnIdx !== -1, `Phase 5 RPC public.${fnName} must exist`);
    const fnSlice = p5Sql.slice(fnIdx, fnIdx + 4500);
    assert.match(fnSlice, /set\s+search_path\s*=\s*''/i, `public.${fnName} must pin set search_path = ''`);
    assert.match(
      p5Sql,
      new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${fnName}[\\s\\S]{0,160}from\\s+public,\\s*anon,\\s*authenticated`, "i"),
      `public.${fnName} must revoke execute from public, anon, authenticated`,
    );
  }

  // Seeded Salarpuria Sanctity banner QRs pointing to business number 9538942727
  assert.match(p5Sql, /'salarpuria-banner'/i);
  assert.match(p5Sql, /'salarpuria-register'/i);
  assert.match(p5Sql, /'9538942727'/);

  // All 18 official finalized Salarpuria Sanctity catalog items present in base migration
  // (3 Free on-site/FCFS items + 5 Health Packages + 10 Subsidized Individual Blood Tests = 18)
  const seedSql = baseSql.slice(baseSql.indexOf("'salarpuria-sanctity'"));
  const all18OfficialItems: Array<[string, number]> = [
    ["FREE_VITALS", 0],
    ["FREE_CBC", 0],
    ["FREE_ECG", 0],
    ["PKG_HEART_HEALTH", 399],
    ["PKG_DIABETES_CARE", 549],
    ["PKG_BASIC_HEALTH", 899],
    ["PKG_ENERGY_VITALITY", 1199],
    ["PKG_COMPLETE_WELLNESS", 1549],
    ["TEST_FBS", 79],
    ["TEST_URIC_ACID", 79],
    ["TEST_HBA1C", 199],
    ["TEST_THYROID", 199],
    ["TEST_LIPID", 249],
    ["TEST_LFT", 299],
    ["TEST_IRON", 399],
    ["TEST_KFT", 399],
    ["TEST_VIT_B12", 399],
    ["TEST_VIT_D", 399],
  ];
  assert.equal(all18OfficialItems.length, 18);
  for (const [code, price] of all18OfficialItems) {
    assert.match(
      seedSql,
      new RegExp(`'${code}'[\\s\\S]{0,480}?\\b${price}\\s*,\\s*\\d+\\b`, "i"),
      `Official catalog item ${code} must be seeded at ₹${price}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 13. Phase 6: Camp Rx Funnel, Separate ECG Upload, Meet URLs & Afternoon Care
// ---------------------------------------------------------------------------
test("13. Phase 6 Camp Rx, ECG Magic-Byte Validation, Safe Meet URLs & Migration Guard", async () => {
  const { validateSafeMeetUrl } = await import("../src/server/camp-service.ts");
  const {
    buildSanitizedEcgFilename,
    buildSanitizedPrescriptionFilename,
    validateCampEcgFile,
  } = await import("../src/server/camp-storage.ts");

  // 13a. Safe Meet URL validator
  assert.equal(validateSafeMeetUrl(""), null);
  assert.equal(validateSafeMeetUrl(null), null);
  assert.equal(
    validateSafeMeetUrl("meet.google.com/abc-defg-hij"),
    "https://meet.google.com/abc-defg-hij",
  );
  assert.equal(
    validateSafeMeetUrl("https://meet.google.com/xyz-1234-abc"),
    "https://meet.google.com/xyz-1234-abc",
  );
  assert.throws(() => validateSafeMeetUrl("http://meet.google.com/abc"), /https:\/\//i);
  assert.throws(() => validateSafeMeetUrl("javascript:alert(1)"), /https:\/\//i);
  assert.throws(() => validateSafeMeetUrl("https://user:pass@meet.google.com/abc"), /https:\/\//i);
  assert.throws(() => validateSafeMeetUrl("https://meet.google.com/abc\r\nX-Injected: 1"), /invalid characters/i);

  // 13b. ECG & Prescription filename sanitizers (strictly Zero-QXL)
  assert.equal(buildSanitizedEcgFilename("NV-SS-0042", "pdf"), "Nivar-ECG-NV-SS-0042.pdf");
  assert.equal(buildSanitizedEcgFilename("nv-ss-0042!@#", "png"), "Nivar-ECG-NV-SS-0042.png");
  assert.equal(buildSanitizedPrescriptionFilename("NV-SS-0042", 2), "Nivar-Prescription-NV-SS-0042-Rx2.pdf");

  // 13c. ECG magic-byte validator accepts PDF, PNG, JPEG, WebP and rejects HTML/empty
  const pdfBuf = Buffer.from("%PDF-1.4\n%%EOF\n", "utf8");
  assert.equal(validateCampEcgFile(pdfBuf).mimeType, "application/pdf");

  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  assert.equal(validateCampEcgFile(pngBuf).mimeType, "image/png");

  const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  assert.equal(validateCampEcgFile(jpgBuf).mimeType, "image/jpeg");

  const webpBuf = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "binary");
  assert.equal(validateCampEcgFile(webpBuf).mimeType, "image/webp");

  assert.throws(() => validateCampEcgFile(Buffer.alloc(0)), /empty/i);
  assert.throws(() => validateCampEcgFile(Buffer.from("<html>fake</html>", "utf8")), /valid PDF, PNG, JPG, or WebP/i);

  // 13d. Register route strictly requires authenticated customer (no anonymous bookings)
  const registerRoute = stripComments(
    fs.readFileSync(path.join(WEB_ROOT, "src/app/api/camp/[slug]/register/route.ts"), "utf8"),
  );
  assert.match(registerRoute, /export\s+const\s+POST\s*=\s*withAuth/, "Camp registration MUST require withAuth");
  assert.ok(!/withOptionalAuth/.test(registerRoute), "Camp registration must NOT allow anonymous withOptionalAuth");

  // 13e. Phase 6 migration structural & security invariants
  const p6Path = path.join(REPO_ROOT, "supabase/migrations/20261205030000_camp_rx_ecg_and_later_half_services.sql");
  assert.ok(fs.existsSync(p6Path), "Phase 6 migration must exist");
  const p6Sql = fs.readFileSync(p6Path, "utf8");
  assert.match(p6Sql, /create table if not exists public\.camp_prescriptions/i);
  assert.match(p6Sql, /create table if not exists public\.camp_ecg_uploads/i);
  assert.match(p6Sql, /camp_prescriptions_immutable_signed/i);
  assert.match(p6Sql, /revoke\s+all\s+on\s+public\.camp_prescriptions\s+from\s+anon/i);
  assert.match(p6Sql, /revoke\s+all\s+on\s+public\.camp_ecg_uploads\s+from\s+anon/i);
  assert.match(p6Sql, /'CAMP_IV_THERAPY'/);
  assert.match(p6Sql, /'CAMP_WOUND_CARE'/);
  assert.match(p6Sql, /'FREE_ECG'/);
});
