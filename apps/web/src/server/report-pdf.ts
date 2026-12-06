import "server-only";
import { PDFDocument } from "pdf-lib";

// WhatsApp report templates carry a PDF document header, so every report file must be a PDF.
// ECG machines usually export PDFs, but the desk can also upload a photo of the strip.

/** A4 in PDF points. */
const A4_SHORT = 595.28;
const A4_LONG = 841.89;
const MARGIN = 24;

/**
 * Returns the file as PDF bytes: PDFs pass through, JPG and PNG images are placed on one A4 page
 * (landscape for wide images such as ECG strips). Returns null for formats that can't be converted (WebP).
 */
export async function reportFileToPdf(bytes: Buffer, mimeType: string): Promise<Buffer | null> {
  const type = mimeType.toLowerCase().trim();
  if (type === "application/pdf") return bytes;
  if (type !== "image/jpeg" && type !== "image/png") return null;

  const doc = await PDFDocument.create();
  const image = type === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const landscape = image.width >= image.height;
  const pageWidth = landscape ? A4_LONG : A4_SHORT;
  const pageHeight = landscape ? A4_SHORT : A4_LONG;
  const scale = Math.min((pageWidth - MARGIN * 2) / image.width, (pageHeight - MARGIN * 2) / image.height);
  const width = image.width * scale;
  const height = image.height * scale;

  const page = doc.addPage([pageWidth, pageHeight]);
  page.drawImage(image, { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height });
  doc.setTitle("Nivar Health ECG");
  doc.setProducer("Nivar Health");
  doc.setCreator("Nivar Health");
  return Buffer.from(await doc.save());
}
