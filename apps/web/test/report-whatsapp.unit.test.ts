// Camp report & ECG PDFs on WhatsApp: Meta template message shape, PDF conversion, desk outcome summary.
// Runs with zero DB / network dependency via `node --import tsx --test test/report-whatsapp.unit.test.ts`.
import * as nodeModule from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

// Let `import "server-only"` resolve under plain Node (same shim as the camp-launch tests).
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

import { describeReportWhatsApp, summarizeReportWhatsApp } from "../src/lib/report-whatsapp.ts";

/** Smallest valid PNG: 2x1 RGB pixels (wide, like an ECG strip). */
function tinyPng(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); // width
  ihdr.writeUInt32BE(1, 4); // height
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.from([0, 255, 0, 0, 0, 0, 255]); // filter byte + 2 pixels
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("report PDF goes out as the nivar_camp_report_pdf template with a document header", async () => {
  const { buildReportPdfTemplateMessage, WHATSAPP_REPORT_PDF_TEMPLATE } = await import("../src/server/whatsapp.ts");
  const msg = buildReportPdfTemplateMessage("919876543210", "media-123", "Nivar-Health-ECG-NV-SS-0042.pdf", [
    "Ananya",
    "12-lead ECG report",
    "NV-SS-0042",
  ]) as {
    to: string;
    type: string;
    template: { name: string; language: { code: string }; components: Array<Record<string, unknown>> };
  };

  assert.equal(WHATSAPP_REPORT_PDF_TEMPLATE, "nivar_camp_report_pdf");
  assert.equal(msg.to, "919876543210");
  // A template, never a plain `document` message: plain documents only reach people who messaged us in the last 24h.
  assert.equal(msg.type, "template");
  assert.equal(msg.template.name, "nivar_camp_report_pdf");
  assert.equal(msg.template.language.code, "en_IN");
  assert.deepEqual(msg.template.components[0], {
    type: "header",
    parameters: [{ type: "document", document: { id: "media-123", filename: "Nivar-Health-ECG-NV-SS-0042.pdf" } }],
  });
  assert.deepEqual(msg.template.components[1], {
    type: "body",
    parameters: [
      { type: "text", text: "Ananya" },
      { type: "text", text: "12-lead ECG report" },
      { type: "text", text: "NV-SS-0042" },
    ],
  });
});

test("report template preview, filenames and the default-on switch", async () => {
  const { renderWhatsAppTemplatePreview, sanitizeWhatsAppPdfFilename, isWhatsAppReportPdfEnabled } = await import(
    "../src/server/whatsapp.ts"
  );
  const preview = renderWhatsAppTemplatePreview("nivar_camp_report_pdf", ["Ananya", "lab report", "NV-SS-0042"]);
  assert.match(preview, /^Hi Ananya, your lab report \(NV-SS-0042\) from the Nivar Health Camp is attached as a PDF\./);
  assert.doesNotMatch(preview, /qxl/i);

  assert.equal(sanitizeWhatsAppPdfFilename("QXL_ECG.png", "NV-SS-0042", "ECG"), "Nivar-Health-ECG-NV-SS-0042.pdf");
  assert.equal(sanitizeWhatsAppPdfFilename("QXL_99881.pdf", "NV-SS-0042"), "Nivar-Health-Report-NV-SS-0042.pdf");

  const before = process.env.WHATSAPP_SEND_REPORT_PDF;
  try {
    delete process.env.WHATSAPP_SEND_REPORT_PDF;
    assert.equal(isWhatsAppReportPdfEnabled(), true, "PDF delivery is on unless switched off");
    process.env.WHATSAPP_SEND_REPORT_PDF = "false";
    assert.equal(isWhatsAppReportPdfEnabled(), false);
    process.env.WHATSAPP_SEND_REPORT_PDF = "true";
    assert.equal(isWhatsAppReportPdfEnabled(), true);
  } finally {
    if (before === undefined) delete process.env.WHATSAPP_SEND_REPORT_PDF;
    else process.env.WHATSAPP_SEND_REPORT_PDF = before;
  }
});

test("ECG files become PDFs: PDF passes through, PNG is wrapped on a landscape A4 page, WebP is refused", async () => {
  const { reportFileToPdf } = await import("../src/server/report-pdf.ts");
  const { PDFDocument } = await import("pdf-lib");

  const pdfIn = Buffer.from("%PDF-1.4\n%fake\n");
  assert.equal(await reportFileToPdf(pdfIn, "application/pdf"), pdfIn);

  const wrapped = await reportFileToPdf(tinyPng(), "image/png");
  assert.ok(wrapped, "PNG should convert");
  assert.equal(wrapped.subarray(0, 5).toString("latin1"), "%PDF-");
  const doc = await PDFDocument.load(wrapped);
  assert.equal(doc.getPageCount(), 1);
  const { width, height } = doc.getPage(0).getSize();
  assert.ok(width > height, "a wide ECG image gets a landscape page");

  assert.equal(await reportFileToPdf(Buffer.from("RIFF0000WEBP"), "image/webp"), null);
});

test("desk summary: PDF, link fallback, or nothing, with the reason", () => {
  const pdf = summarizeReportWhatsApp(
    { status: "skipped", skipped: "covered_by_pdf", provider: "meta_cloud" },
    { status: "sent", provider: "meta_cloud" },
  );
  assert.deepEqual(pdf, { channel: "pdf", testMode: false });
  assert.equal(describeReportWhatsApp(pdf, "9876543210"), "PDF sent on WhatsApp to +91 98765 43210.");

  const resent = summarizeReportWhatsApp(undefined, { status: "skipped", skipped: "duplicate", provider: "meta_cloud" });
  assert.equal(resent.channel, "pdf", "a PDF already sent for this version counts as delivered");

  const fallback = summarizeReportWhatsApp(
    { status: "sent", provider: "meta_cloud" },
    { status: "failed", provider: "meta_cloud", error: "Meta Report PDF Send 404: template does not exist" },
  );
  assert.equal(fallback.channel, "link");
  assert.match(describeReportWhatsApp(fallback, "9876543210"), /^Secure link sent on WhatsApp to \+91 98765 43210; PDF not sent: WhatsApp refused it \(Meta Report PDF Send 404/);

  const unticked = summarizeReportWhatsApp(
    { status: "sent", provider: "meta_cloud" },
    { status: "skipped", skipped: "feature_disabled", provider: "console" },
  );
  assert.deepEqual(unticked, { channel: "link", testMode: false, pdfIssue: null });

  const webp = summarizeReportWhatsApp(
    { status: "sent", provider: "meta_cloud" },
    { status: "skipped", skipped: "unsupported_file", provider: "console" },
  );
  assert.match(describeReportWhatsApp(webp, "9876543210"), /WebP images can't be sent/);

  const optedOut = summarizeReportWhatsApp(
    { status: "skipped", skipped: "opted_out", provider: "console" },
    { status: "skipped", skipped: "opted_out", provider: "console" },
  );
  assert.equal(describeReportWhatsApp(optedOut), "Nothing sent on WhatsApp: the patient has turned off WhatsApp updates.");

  const sandbox = summarizeReportWhatsApp(undefined, { status: "sent", provider: "console", simulated: true });
  assert.match(describeReportWhatsApp(sandbox, "9876543210"), /test mode/);
});
