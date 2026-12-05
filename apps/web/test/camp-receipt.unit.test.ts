// Camp payment receipts: eligibility, deterministic numbering, totals, PDF structure and the link-only email.
// Runs with zero DB / network dependency via `node --import tsx --test test/camp-receipt.unit.test.ts`.
import * as nodeModule from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Let `import "server-only"` resolve under plain Node so email.ts can be imported (same shim as camp-launch tests).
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
  buildCampReceiptData,
  campReceiptFilename,
  campReceiptNumber,
  campReceiptPassPath,
  generateCampReceiptPdf,
  groupIndian,
  isCampReceiptAvailable,
  maskPhone,
  type CampReceiptSource,
} from "../src/lib/receipt-pdf.ts";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const base: CampReceiptSource = {
  id: "11111111-2222-4333-8444-555555555555",
  bookingCode: "NV-SS-0042",
  customerCode: "NV-C-1042",
  patientName: "Ananya Rao",
  phone: "9876543210",
  towerBlock: "Tower B",
  flatNumber: "1204",
  campTitle: "Salarpuria Sanctity Health Camp",
  societyName: "Salarpuria Sanctity",
  venue: "Clubhouse",
  campDate: "2026-12-06",
  dateTbd: false,
  items: [
    { name: "Free 5-Parameter Basic Vitals", itemType: "free_vital", unitPrice: 0, customUnitPrice: null },
    { name: "Lipid Profile", itemType: "subsidized_test", unitPrice: 499, customUnitPrice: null },
    { name: "Vitamin D (25-OH)", itemType: "subsidized_test", unitPrice: 699, customUnitPrice: 599 },
  ],
  totalAmount: 1098,
  paidAmount: 1098,
  paymentStatus: "paid",
  paymentMethod: "upi",
  bankReceivedVerified: true,
  paidAt: "2026-12-06T05:12:00.000Z",
  bankReferenceUtr: "434012987654",
  paymentPayerName: "Rajeshwar Nair",
};

test("receipt eligibility: only paid in full + bank-confirmed; never waived, partial, unpaid or Rs. 0", () => {
  assert.equal(isCampReceiptAvailable(base), true);
  assert.equal(isCampReceiptAvailable({ ...base, bankReceivedVerified: false }), false, "awaiting bank check");
  assert.equal(isCampReceiptAvailable({ ...base, paymentStatus: "waived", paidAmount: 0 }), false, "waived");
  assert.equal(isCampReceiptAvailable({ ...base, paymentStatus: "waived" }), false, "waived even with amount");
  assert.equal(isCampReceiptAvailable({ ...base, paymentStatus: "partial", paidAmount: 500 }), false, "partial");
  assert.equal(isCampReceiptAvailable({ ...base, paymentStatus: "not_required", paidAmount: 0 }), false, "Rs. 0");
  assert.equal(isCampReceiptAvailable({ ...base, paymentStatus: "refunded" }), false, "refunded");
});

test("receipt number, filename, pass link and masking are deterministic", () => {
  assert.equal(campReceiptNumber("NV-SS-0042"), "RCPT-NV-SS-0042");
  assert.equal(campReceiptNumber(" nv-ss-0042 "), "RCPT-NV-SS-0042");
  assert.equal(campReceiptFilename("NV-SS-0042"), "Nivar-Receipt-NV-SS-0042.pdf");
  assert.equal(campReceiptFilename('x"; evil'), "Nivar-Receipt-XEVIL.pdf");
  assert.equal(campReceiptPassPath("reg-1"), "/app/camp/reg-1#receipt");
  assert.equal(maskPhone("9876543210"), "98xxxxxx10");
  assert.equal(maskPhone("+91 98765 43210"), "98xxxxxx10");
  assert.equal(groupIndian(125000), "1,25,000");
  assert.equal(groupIndian(1499), "1,499");
  assert.equal(groupIndian(999), "999");
});

test("receipt lines add up to the registration total (special price shows as one explicit line)", () => {
  const plain = buildCampReceiptData(base);
  assert.equal(plain.receiptNo, "RCPT-NV-SS-0042");
  assert.deepEqual(
    plain.lines.map((l) => [l.label, l.amount, l.kind]),
    [
      ["Free 5-Parameter Basic Vitals", 0, "free"],
      ["Lipid Profile", 499, "item"],
      ["Vitamin D (25-OH)", 599, "item"],
    ],
  );
  assert.equal(plain.total, 1098);
  assert.equal(plain.phoneMasked, "98xxxxxx10");
  assert.equal(plain.reference, "434012987654");
  assert.equal(plain.payerName, "Rajeshwar Nair");
  assert.match(plain.paidAtLabel, /^6 Dec 2026, 10:42 AM IST$/);

  const discounted = buildCampReceiptData({ ...base, totalAmount: 900, paidAmount: 900 });
  const adj = discounted.lines.at(-1);
  assert.equal(adj?.kind, "adjustment");
  assert.equal(adj?.amount, -198);
  assert.equal(
    discounted.lines.reduce((s, l) => s + l.amount, 0),
    discounted.total,
    "lines must sum to the total",
  );

  const samePayer = buildCampReceiptData({ ...base, paymentPayerName: "ananya rao" });
  assert.equal(samePayer.payerName, "", "payer equal to resident is not repeated");
});

test("receipt PDF is a well-formed PDF 1.4 with valid xref offsets and the key facts", () => {
  const bytes = generateCampReceiptPdf(buildCampReceiptData(base));
  const pdf = Buffer.from(bytes).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4\n"));
  assert.ok(pdf.trimEnd().endsWith("%%EOF"));
  assert.ok(bytes.every((b) => b < 128), "PDF must be 7-bit ASCII (non-ASCII glyphs octal-escaped)");

  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)?.[1]);
  assert.ok(pdf.slice(startxref).startsWith("xref\n"), "startxref must point at the xref table");
  const entries = [...pdf.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.ok(entries.length >= 6);
  entries.forEach((off, i) => {
    assert.ok(pdf.slice(off).startsWith(`${i + 1} 0 obj\n`), `xref entry ${i + 1} must point at its object`);
  });

  for (const fact of ["RCPT-NV-SS-0042", "Ananya Rao", "98xxxxxx10", "Rs. 1,098", "434012987654", "Received with thanks."]) {
    assert.ok(pdf.includes(fact), `PDF should contain ${fact}`);
  }
  assert.ok(!pdf.includes("9876543210"), "full phone number must never be printed");
});

test("receipt email: link-only (no attachment), receipt summary, no test names", async () => {
  const { renderLifecycleEmail } = await import("../src/server/email.ts");
  const url = "https://www.nivarhealth.com/app/camp/reg-42#receipt";
  const email = renderLifecycleEmail("camp_payment_receipt", {
    firstName: "Ananya",
    bookingCode: "NV-SS-0042",
    receiptNo: "RCPT-NV-SS-0042",
    amount: "1,098",
    method: "UPI",
    paidOn: "6 Dec 2026, 10:42 AM IST",
    reference: "434012987654",
    societyName: "Salarpuria Sanctity",
    campRegistrationId: "reg-42",
    receiptUrl: url,
  });
  assert.equal("attachments" in email, false);
  assert.match(email.subject, /₹1,098/);
  assert.match(email.subject, /NV-SS-0042/);
  for (const body of [email.html, email.text]) {
    assert.ok(body.includes("RCPT-NV-SS-0042"));
    assert.ok(body.includes("434012987654"));
  }
  assert.ok(email.html.includes(url));
  assert.ok(email.text.includes(url));
  assert.ok(!/Lipid|Vitamin|CBC/i.test(email.html + email.text), "zero-PHI: no tests in the email");

  // Without an explicit URL the CTA still lands on the pass receipt anchor.
  const fallback = renderLifecycleEmail("camp_payment_receipt", { bookingCode: "NV-SS-0042", campRegistrationId: "reg-42" });
  assert.ok(fallback.html.includes("/app/camp/reg-42#receipt"));
});

test("payments route sends the receipt only on the transition into approved, after the response, deduped", () => {
  const src = fs.readFileSync(path.join(WEB_ROOT, "src/app/api/admin/camps/[campId]/payments/route.ts"), "utf8");
  assert.match(src, /const receiptReadyBefore = isCampReceiptAvailable\(/);
  assert.match(src, /!receiptReadyBefore && isCampReceiptAvailable\(updatedRow\)/);
  assert.match(src, /after\(async \(\) => \{\s*await issueCampPaymentReceipt\(/);
  assert.match(src, /\.eq\("version", reg\.version \?\? 1\)/, "optimistic version check guards double approval");

  const issuer = fs.readFileSync(path.join(WEB_ROOT, "src/server/camp-receipt.ts"), "utf8");
  assert.match(issuer, /if \(await hasCampReceiptBeenIssued\(reg\.id\)\) return \{ status: "duplicate" \}/);
  assert.match(issuer, /metadata->>kind/);
});
