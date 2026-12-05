// Society Health Camp payment receipts: pure helpers + a zero-dependency PDF 1.4 writer.
// Shared by the receipt download API, the receipt email/notification orchestrator and the patient pass UI
// (which only uses the small predicates/formatters; the PDF writer never runs in the browser).
// Uses the PDF base-14 Helvetica fonts with WinAnsiEncoding, so no font files or native deps are needed.
import type {
  CampCatalogItemType,
  CampPaymentMethod,
  CampPaymentStatus,
  CampRegistrationStatus,
} from "@/lib/camp-types";

const PAYMENT_METHOD_LABELS: Record<CampPaymentMethod, string> = {
  upi: "UPI",
  bank_transfer: "Bank transfer (IMPS/NEFT)",
  cash: "Cash",
  card: "Card",
  netbanking: "Net banking",
};

/** `notifications.metadata.kind` of the one "Payment received" notification per registration (dedupe key). */
export const CAMP_RECEIPT_NOTIFICATION_KIND = "camp_payment_receipt";

/** Patient pass anchor the receipt email and notification link to. */
export const CAMP_RECEIPT_ANCHOR = "receipt";

export function campReceiptPassPath(registrationId: string): string {
  return `/app/camp/${registrationId}#${CAMP_RECEIPT_ANCHOR}`;
}

export function campReceiptApiPath(registrationId: string, download = true): string {
  return `/camp/registrations/${encodeURIComponent(registrationId)}/receipt${download ? "?download=1" : ""}`;
}

/**
 * A receipt exists once the payment is approved: paid in full (not waived / ₹0) AND confirmed received
 * in Nivar's bank by an admin ("Confirm in Bank ✓").
 */
export function isCampReceiptAvailable(reg: {
  paymentStatus: CampPaymentStatus | string;
  paidAmount: number;
  bankReceivedVerified?: boolean | null;
  status?: CampRegistrationStatus | string;
}): boolean {
  return reg.paymentStatus === "paid" && Number(reg.paidAmount) > 0 && Boolean(reg.bankReceivedVerified);
}

/** Deterministic receipt number: one registration, one receipt. `NV-SS-0042` -> `RCPT-NV-SS-0042`. */
export function campReceiptNumber(bookingCode: string): string {
  const code = (bookingCode || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  return `RCPT-${code || "CAMP"}`;
}

export function campReceiptFilename(bookingCode: string): string {
  const code = (bookingCode || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "") || "CAMP";
  return `Nivar-Receipt-${code}.pdf`;
}

/** `9876543210` -> `98xxxxxx10` (keeps the first and last two digits). */
export function maskPhone(phone: string | null | undefined): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  const ten = digits.length > 10 ? digits.slice(-10) : digits;
  if (ten.length < 6) return ten ? "xxxxxx" : "";
  return `${ten.slice(0, 2)}${"x".repeat(ten.length - 4)}${ten.slice(-2)}`;
}

export function campPaymentMethodLabel(method: CampPaymentMethod | string | null | undefined): string {
  if (!method) return "Paid at camp desk";
  return PAYMENT_METHOD_LABELS[method as CampPaymentMethod] ?? String(method).toUpperCase();
}

/** Indian digit grouping without currency symbol: 125000 -> "1,25,000". */
export function groupIndian(amount: number): string {
  const s = String(Math.round(Math.abs(amount)));
  if (s.length <= 3) return s;
  const head = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${head},${s.slice(-3)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const IST_OFFSET_MS = 330 * 60_000;

function istFields(iso: string | null | undefined) {
  if (!iso) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00+05:30`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const s = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    day: s.getUTCDate(),
    month: MONTHS[s.getUTCMonth()],
    year: s.getUTCFullYear(),
    weekday: WEEKDAYS[s.getUTCDay()],
    hour: s.getUTCHours(),
    minute: s.getUTCMinutes(),
  };
}

/** "6 Dec 2026" in IST. */
export function formatReceiptDate(iso: string | null | undefined): string {
  const f = istFields(iso);
  return f ? `${f.day} ${f.month} ${f.year}` : "";
}

/** "6 Dec 2026, 10:42 AM IST". */
export function formatReceiptDateTime(iso: string | null | undefined): string {
  const f = istFields(iso);
  if (!f) return "";
  const h12 = f.hour % 12 === 0 ? 12 : f.hour % 12;
  return `${f.day} ${f.month} ${f.year}, ${h12}:${String(f.minute).padStart(2, "0")} ${f.hour >= 12 ? "PM" : "AM"} IST`;
}

// ---------------------------------------------------------------------------
// Receipt data (what the PDF shows), built from a patient/admin registration DTO
// ---------------------------------------------------------------------------

export interface CampReceiptSource {
  id: string;
  bookingCode: string;
  customerCode?: string | null;
  patientName: string;
  phone: string;
  towerBlock?: string | null;
  flatNumber?: string | null;
  campTitle: string;
  societyName: string;
  venue?: string | null;
  campDate?: string | null;
  dateTbd?: boolean;
  items: Array<{
    name: string;
    itemType: CampCatalogItemType;
    unitPrice: number;
    customUnitPrice: number | null;
  }>;
  totalAmount: number;
  paidAmount: number;
  paymentStatus: CampPaymentStatus;
  paymentMethod: CampPaymentMethod | null;
  bankReceivedVerified: boolean;
  paidAt: string | null;
  bankVerifiedAt?: string | null;
  bankReferenceUtr?: string | null;
  paymentPayerName?: string | null;
}

export interface CampReceiptLine {
  label: string;
  amount: number;
  kind: "item" | "free" | "adjustment";
}

export interface CampReceiptData {
  receiptNo: string;
  bookingCode: string;
  customerCode: string;
  residentName: string;
  phoneMasked: string;
  flatLabel: string;
  campTitle: string;
  campPlace: string;
  campDateLabel: string;
  lines: CampReceiptLine[];
  total: number;
  amountPaid: number;
  methodLabel: string;
  reference: string;
  payerName: string;
  paidAtIso: string;
  paidAtLabel: string;
}

/** Turns a registration (items, override, payment fields) into the receipt's lines and totals. */
export function buildCampReceiptData(src: CampReceiptSource): CampReceiptData {
  const lines: CampReceiptLine[] = src.items.map((item) => {
    const amount = Math.max(0, Math.round(item.customUnitPrice ?? item.unitPrice ?? 0));
    return { label: item.name, amount, kind: amount > 0 ? "item" : "free" };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const total = Math.max(0, Math.round(src.totalAmount));
  // A registration-level special price (or any rounding gap) shows as one explicit line so the receipt always adds up.
  if (subtotal !== total) {
    lines.push({
      label: total < subtotal ? "Special camp price (discount)" : "Price adjustment",
      amount: total - subtotal,
      kind: "adjustment",
    });
  }
  const paidAtIso = src.paidAt || src.bankVerifiedAt || "";
  const payer = (src.paymentPayerName ?? "").trim();
  const flatLabel = [src.towerBlock?.trim(), src.flatNumber?.trim() ? `Flat ${src.flatNumber.trim()}` : ""]
    .filter(Boolean)
    .join(", ");
  const venue = (src.venue ?? "").trim();
  return {
    receiptNo: campReceiptNumber(src.bookingCode),
    bookingCode: src.bookingCode,
    customerCode: src.customerCode ?? "",
    residentName: src.patientName.trim() || "Resident",
    phoneMasked: maskPhone(src.phone),
    flatLabel,
    campTitle: src.campTitle || `${src.societyName} Health Camp`,
    campPlace: [src.societyName, venue && venue !== src.societyName ? venue : ""].filter(Boolean).join(" · "),
    campDateLabel: !src.dateTbd && src.campDate ? formatReceiptDate(src.campDate) : "",
    lines,
    total,
    amountPaid: Math.max(0, Math.round(src.paidAmount)),
    methodLabel: campPaymentMethodLabel(src.paymentMethod),
    reference: (src.bankReferenceUtr ?? "").trim(),
    payerName: payer && payer.toLowerCase() !== src.patientName.trim().toLowerCase() ? payer : "",
    paidAtIso,
    paidAtLabel: formatReceiptDateTime(paidAtIso),
  };
}

// ---------------------------------------------------------------------------
// PDF writer (A4, single page for any normal registration; adds pages for very long item lists)
// ---------------------------------------------------------------------------

const PAGE_W = 595;
const PAGE_H = 842;
const MX = 54;
const RIGHT = PAGE_W - MX;
const CONTENT_W = RIGHT - MX;
const BOTTOM = 92;

const C = {
  teal: "0.004 0.298 0.369", // #014C5E
  tealDark: "0.004 0.227 0.282", // #013A48
  aqua: "0.902 0.957 0.953", // #E6F4F3
  mist: "0.965 0.980 0.984", // #F6FAFB
  border: "0.851 0.902 0.914", // #D9E6E9
  ink: "0.047 0.145 0.184", // #0C252F
  muted: "0.345 0.443 0.478", // #58717A
  green: "0.118 0.584 0.388", // #1E9563
  greenBg: "0.906 0.965 0.937", // #E7F6EF
  white: "1 1 1",
} as const;

type Font = "F1" | "F2";

// Helvetica / Helvetica-Bold advance widths (1/1000 em) for WinAnsi codes 32..126.
// prettier-ignore
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
// WinAnsi extras we emit: bullet, en dash, em dash, middle dot.
const EXTRA: Record<number, number> = { 0x95: 350, 0x96: 556, 0x97: 1000, 0xb7: 278 };

/** Map text to WinAnsi-safe characters (Helvetica has no ₹ glyph, so amounts use "Rs."). */
function normalize(input: string): string {
  return String(input ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/₹\s*/g, "Rs. ")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/–/g, "\u0096")
    .replace(/—/g, "\u0097")
    .replace(/•/g, "\u0095")
    .replace(/·/g, "·")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7e\u0095\u0096\u0097·]/g, "");
}

function widthOf(text: string, font: Font, size: number, charSpacing = 0): number {
  const table = font === "F2" ? W_BOLD : W_REG;
  let units = 0;
  const s = normalize(text);
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    units += code >= 32 && code <= 126 ? table[code - 32] : (EXTRA[code] ?? 556);
  }
  return (units / 1000) * size + charSpacing * s.length;
}

/** PDF literal string body: escapes delimiters and writes non-ASCII WinAnsi codes as octal. */
function pdfString(text: string): string {
  let out = "";
  for (const ch of normalize(text)) {
    const code = ch.charCodeAt(0);
    if (ch === "\\" || ch === "(" || ch === ")") out += `\\${ch}`;
    else if (code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += ch;
  }
  return out;
}

function wrapToWidth(text: string, font: Font, size: number, maxW: number): string[] {
  const words = normalize(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    if (!cur || widthOf(next, font, size) <= maxW) {
      cur = next;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

export function formatReceiptAmount(amount: number): string {
  return `${amount < 0 ? "- " : ""}Rs. ${groupIndian(amount)}`;
}

class ReceiptPage {
  pages: string[][] = [[]];
  /** Current baseline, measured from the top of the page. */
  y = 0;

  private get ops(): string[] {
    return this.pages[this.pages.length - 1];
  }

  private py(top: number): string {
    return (PAGE_H - top).toFixed(1);
  }

  rect(x: number, top: number, w: number, h: number, fill: string): void {
    this.ops.push(`q ${fill} rg ${x.toFixed(1)} ${(PAGE_H - top - h).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f Q`);
  }

  roundRect(x: number, top: number, w: number, h: number, r: number, fill: string, stroke?: string): void {
    const k = 0.5523 * r;
    const x0 = x;
    const x1 = x + w;
    const y1 = PAGE_H - top;
    const y0 = y1 - h;
    const f = (n: number) => n.toFixed(1);
    const path = [
      `${f(x0 + r)} ${f(y0)} m`,
      `${f(x1 - r)} ${f(y0)} l`,
      `${f(x1 - r + k)} ${f(y0)} ${f(x1)} ${f(y0 + r - k)} ${f(x1)} ${f(y0 + r)} c`,
      `${f(x1)} ${f(y1 - r)} l`,
      `${f(x1)} ${f(y1 - r + k)} ${f(x1 - r + k)} ${f(y1)} ${f(x1 - r)} ${f(y1)} c`,
      `${f(x0 + r)} ${f(y1)} l`,
      `${f(x0 + r - k)} ${f(y1)} ${f(x0)} ${f(y1 - r + k)} ${f(x0)} ${f(y1 - r)} c`,
      `${f(x0)} ${f(y0 + r)} l`,
      `${f(x0)} ${f(y0 + r - k)} ${f(x0 + r - k)} ${f(y0)} ${f(x0 + r)} ${f(y0)} c`,
      "h",
    ].join(" ");
    this.ops.push(stroke ? `q 0.7 w ${fill} rg ${stroke} RG ${path} B Q` : `q ${fill} rg ${path} f Q`);
  }

  hline(x1: number, x2: number, top: number, color: string = C.border, width = 0.7): void {
    this.ops.push(`q ${width} w ${color} RG ${x1.toFixed(1)} ${this.py(top)} m ${x2.toFixed(1)} ${this.py(top)} l S Q`);
  }

  text(
    x: number,
    top: number,
    content: string,
    opts: { font?: Font; size?: number; color?: string; align?: "left" | "right"; spacing?: number } = {},
  ): void {
    const font = opts.font ?? "F1";
    const size = opts.size ?? 10;
    const spacing = opts.spacing ?? 0;
    const startX = opts.align === "right" ? x - widthOf(content, font, size, spacing) + spacing : x;
    const tc = spacing ? `${spacing.toFixed(2)} Tc ` : "";
    this.ops.push(
      `q ${opts.color ?? C.ink} rg BT ${tc}/${font} ${size} Tf ${startX.toFixed(1)} ${this.py(top)} Td (${pdfString(content)}) Tj ET Q`,
    );
  }

  /** Small uppercase section label. */
  label(x: number, top: number, content: string, align: "left" | "right" = "left"): void {
    this.text(x, top, content.toUpperCase(), { font: "F2", size: 7.5, color: C.muted, spacing: 0.8, align });
  }

  ensure(space: number, receiptNo: string): void {
    if (this.y + space <= PAGE_H - BOTTOM) return;
    this.pages.push([]);
    this.rect(0, 0, PAGE_W, 5, C.teal);
    this.text(MX, 34, "Nivar Health", { font: "F2", size: 11, color: C.teal });
    this.text(RIGHT, 34, `Payment receipt ${receiptNo} (continued)`, { size: 8.5, color: C.muted, align: "right" });
    this.hline(MX, RIGHT, 48);
    this.y = 72;
  }
}

/** Renders the receipt as a valid single-file PDF 1.4 document. */
export function generateCampReceiptPdf(data: CampReceiptData): Uint8Array<ArrayBuffer> {
  const p = new ReceiptPage();

  // 1. Header: thin brand stripe, wordmark, receipt identity on the right
  p.rect(0, 0, PAGE_W, 5, C.teal);
  p.text(MX, 56, "Nivar Health", { font: "F2", size: 21, color: C.teal });
  p.text(MX, 72, "At-home clinical care  ·  Bengaluru", { size: 9, color: C.muted });
  p.label(RIGHT, 44, "Payment receipt", "right");
  p.text(RIGHT, 62, data.receiptNo, { font: "F2", size: 13, color: C.ink, align: "right" });
  if (data.paidAtIso) {
    p.text(RIGHT, 76, `Date: ${formatReceiptDate(data.paidAtIso)}`, { size: 9, color: C.muted, align: "right" });
  }
  p.hline(MX, RIGHT, 96);

  // 2. Amount received panel
  const heroTop = 114;
  const heroH = 70;
  p.roundRect(MX, heroTop, CONTENT_W, heroH, 10, C.aqua);
  p.label(MX + 18, heroTop + 22, "Amount received");
  p.text(MX + 18, heroTop + 52, formatReceiptAmount(data.amountPaid), { font: "F2", size: 26, color: C.tealDark });
  const pill = "PAID";
  const pillW = widthOf(pill, "F2", 8.5, 0.8) + 22;
  p.roundRect(RIGHT - 18 - pillW, heroTop + 12, pillW, 18, 9, C.greenBg, "0.639 0.851 0.745");
  p.text(RIGHT - 18 - pillW / 2 - widthOf(pill, "F2", 8.5, 0.8) / 2 + 0.4, heroTop + 24.5, pill, {
    font: "F2",
    size: 8.5,
    color: C.green,
    spacing: 0.8,
  });
  if (data.paidAtLabel) {
    p.text(RIGHT - 18, heroTop + 46, `Paid on ${data.paidAtLabel}`, { size: 9, color: C.ink, align: "right" });
  }
  p.text(RIGHT - 18, heroTop + 59, `via ${data.methodLabel}`, { size: 9, color: C.muted, align: "right" });

  // 3. Billed to / Health camp
  const colTop = heroTop + heroH + 32;
  const col2 = MX + CONTENT_W / 2 + 10;
  const colW = CONTENT_W / 2 - 10;
  p.label(MX, colTop, "Billed to");
  p.label(col2, colTop, "Health camp");
  let leftY = colTop + 18;
  p.text(MX, leftY, data.residentName, { font: "F2", size: 11 });
  leftY += 15;
  if (data.phoneMasked) {
    p.text(MX, leftY, `+91 ${data.phoneMasked}`, { size: 9.5, color: C.ink });
    leftY += 13.5;
  }
  if (data.flatLabel) {
    for (const ln of wrapToWidth(data.flatLabel, "F1", 9.5, colW)) {
      p.text(MX, leftY, ln, { size: 9.5, color: C.muted });
      leftY += 13.5;
    }
  }
  let rightY = colTop + 18;
  for (const ln of wrapToWidth(data.campTitle, "F2", 11, colW)) {
    p.text(col2, rightY, ln, { font: "F2", size: 11 });
    rightY += 15;
  }
  for (const ln of wrapToWidth(data.campPlace, "F1", 9.5, colW)) {
    p.text(col2, rightY, ln, { size: 9.5, color: C.ink });
    rightY += 13.5;
  }
  if (data.campDateLabel) {
    p.text(col2, rightY, data.campDateLabel, { size: 9.5, color: C.muted });
    rightY += 13.5;
  }

  // Booking references strip
  const refTop = Math.max(leftY, rightY) + 10;
  p.roundRect(MX, refTop, CONTENT_W, 30, 7, C.mist, C.border);
  const refs: Array<[string, string]> = [["Booking ID", data.bookingCode]];
  if (data.customerCode) refs.push(["Customer ID", data.customerCode]);
  const refColW = CONTENT_W / 3;
  refs.forEach(([k, v], i) => {
    const x = MX + 14 + refColW * i;
    p.text(x, refTop + 19, `${k}:`, { size: 8.5, color: C.muted });
    p.text(x + widthOf(`${k}:`, "F1", 8.5) + 4, refTop + 19, v, { font: "F2", size: 8.5, color: C.ink });
  });

  // 4. Line items
  p.y = refTop + 30 + 34;
  p.label(MX, p.y, "Description");
  p.label(RIGHT, p.y, "Amount", "right");
  p.y += 8;
  p.hline(MX, RIGHT, p.y, C.ink, 0.8);
  p.y += 4;

  const descW = CONTENT_W - 110;
  for (const line of data.lines) {
    const wrapped = wrapToWidth(line.label, "F1", 10, descW);
    const rowH = 12 + wrapped.length * 13;
    p.ensure(rowH + 4, data.receiptNo);
    let ty = p.y + 16;
    for (const ln of wrapped) {
      p.text(MX, ty, ln, { size: 10, color: line.kind === "free" ? C.muted : C.ink });
      ty += 13;
    }
    const amountText = line.kind === "free" ? "Free" : formatReceiptAmount(line.amount);
    p.text(RIGHT, p.y + 16, amountText, {
      font: line.kind === "item" ? "F2" : "F1",
      size: 10,
      color: line.kind === "item" ? C.ink : line.kind === "adjustment" ? C.green : C.muted,
      align: "right",
    });
    p.y += rowH;
    p.hline(MX, RIGHT, p.y);
  }

  // Totals
  p.ensure(70, data.receiptNo);
  const totalsX = RIGHT - 230;
  p.y += 20;
  p.text(totalsX, p.y, "Total", { size: 10, color: C.muted });
  p.text(RIGHT, p.y, formatReceiptAmount(data.total), { font: "F2", size: 10, align: "right" });
  p.y += 12;
  p.hline(totalsX, RIGHT, p.y);
  p.y += 20;
  p.text(totalsX, p.y, "Amount paid", { font: "F2", size: 11.5, color: C.tealDark });
  p.text(RIGHT, p.y, formatReceiptAmount(data.amountPaid), { font: "F2", size: 11.5, color: C.tealDark, align: "right" });

  // 5. Payment details
  const details: Array<[string, string]> = [["Payment method", data.methodLabel]];
  if (data.reference) details.push(["Reference / UTR", data.reference]);
  if (data.payerName) details.push(["Paid by", data.payerName]);
  if (data.paidAtLabel) details.push(["Paid on", data.paidAtLabel]);
  details.push(["Status", "Received and confirmed by Nivar Health"]);

  p.ensure(40 + details.length * 17, data.receiptNo);
  p.y += 40;
  p.label(MX, p.y, "Payment details");
  p.y += 8;
  p.hline(MX, RIGHT, p.y);
  for (const [k, v] of details) {
    p.y += 17;
    p.text(MX, p.y, k, { size: 9.5, color: C.muted });
    p.text(MX + 130, p.y, v, { size: 9.5, color: C.ink, font: k === "Reference / UTR" ? "F2" : "F1" });
  }

  // 6. Thanks
  p.ensure(60, data.receiptNo);
  p.y += 40;
  p.text(MX, p.y, "Received with thanks.", { font: "F2", size: 13, color: C.teal });
  p.y += 16;
  p.text(MX, p.y, "Thank you for choosing Nivar Health. This is a computer-generated receipt and needs no signature.", {
    size: 8.5,
    color: C.muted,
  });

  // -------------------------------------------------------------------------
  // Assemble the PDF objects + xref
  // -------------------------------------------------------------------------
  const objects: string[] = [];
  const add = (body: string): number => {
    objects.push(body);
    return objects.length;
  };
  const fontReg = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const fontBold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pagesId = add("");
  const pageIds: number[] = [];

  p.pages.forEach((ops, i) => {
    ops.push(`q 0.6 w ${C.border} RG ${MX} 58 m ${RIGHT} 58 l S Q`);
    ops.push(
      `q ${C.muted} rg BT /F1 7.5 Tf ${MX} 42 Td (${pdfString(
        "Nivar Health  ·  HSR Layout, Bengaluru  ·  www.nivarhealth.com  ·  care@nivarhealth.com",
      )}) Tj ET Q`,
    );
    const pageLabel = p.pages.length > 1 ? `${data.receiptNo}  ·  Page ${i + 1} of ${p.pages.length}` : data.receiptNo;
    ops.push(
      `q ${C.muted} rg BT /F1 7.5 Tf ${(RIGHT - widthOf(pageLabel, "F1", 7.5)).toFixed(1)} 42 Td (${pdfString(pageLabel)}) Tj ET Q`,
    );
    const content = ops.join("\n");
    const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontReg} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`,
      ),
    );
  });
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const info = add(
    `<< /Title (${pdfString(`Nivar Health payment receipt ${data.receiptNo}`)}) /Author (Nivar Health) /Producer (Nivar Health) >>`,
  );
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  // Every byte is 7-bit ASCII (non-ASCII glyphs are octal-escaped), so string length == byte length.
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, idx) => {
    offsets.push(out.length);
    out += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return new TextEncoder().encode(out);
}
