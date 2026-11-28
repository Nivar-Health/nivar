import "server-only";
import crypto from "node:crypto";
import { badRequest, notFound } from "./errors";
import {
  ALLOWED_RX_MIME_TYPES,
  MAX_RX_IMAGE_BYTES,
  MAX_RX_PDF_BYTES,
  RX_ORPHAN_TTL_MS,
  checkSlidingRateLimit,
  clientIpFromRequest,
  resetRateLimitsForTest,
  validateRxFile,
} from "./rx-security";
import { supabaseAdmin } from "./supabase";

export {
  ALLOWED_RX_MIME_TYPES,
  MAX_RX_IMAGE_BYTES,
  MAX_RX_PDF_BYTES,
  RX_ORPHAN_TTL_MS,
  checkSlidingRateLimit,
  clientIpFromRequest,
  resetRateLimitsForTest,
  validateRxFile,
};

export type FileBucket = "prescriptions" | "reports" | "attachments";

export interface StoredFileMeta {
  id: string;
  bucket: FileBucket;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string | null;
  ownerBookingId: string | null;
  ownerLeadId: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface StoredFileWithContent extends StoredFileMeta {
  bytes: Buffer;
}

function sanitizeFilename(name: string): string {
  const cleaned = (name || "file").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (cleaned || "file").slice(0, 120);
}

interface FileObjectRow {
  id: string;
  bucket: FileBucket;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  content_base64: string;
  uploaded_by: string | null;
  owner_booking_id: string | null;
  owner_lead_id: string | null;
  expires_at: string | null;
  created_at: string;
}

const rowToMeta = (r: FileObjectRow): StoredFileMeta => ({
  id: r.id,
  bucket: r.bucket,
  filename: r.filename,
  mimeType: r.mime_type,
  sizeBytes: r.size_bytes,
  sha256: r.sha256,
  uploadedBy: r.uploaded_by,
  ownerBookingId: r.owner_booking_id,
  ownerLeadId: r.owner_lead_id,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
});

/** Storage adapter backed by `public.file_objects` (private, works with or without Supabase Storage container). */
export const storageAdapter = {
  async putFile(input: {
    bucket: FileBucket;
    filename: string;
    mimeType: string;
    bytes: Buffer;
    uploadedBy?: string | null;
    ownerBookingId?: string | null;
    ownerLeadId?: string | null;
    expiresAt?: string | null;
  }): Promise<StoredFileMeta> {
    if (!input.bytes.length) throw badRequest("File is empty", "empty_file");
    const sha256 = crypto.createHash("sha256").update(input.bytes).digest("hex");
    const { data, error } = await supabaseAdmin()
      .from("file_objects")
      .insert({
        bucket: input.bucket,
        filename: sanitizeFilename(input.filename),
        mime_type: input.mimeType,
        size_bytes: input.bytes.length,
        sha256,
        content_base64: input.bytes.toString("base64"),
        uploaded_by: input.uploadedBy ?? null,
        owner_booking_id: input.ownerBookingId ?? null,
        owner_lead_id: input.ownerLeadId ?? null,
        expires_at: input.expiresAt ?? null,
      })
      .select("id, bucket, filename, mime_type, size_bytes, sha256, uploaded_by, owner_booking_id, owner_lead_id, expires_at, created_at")
      .single();
    if (error) throw error;
    return rowToMeta(data as unknown as FileObjectRow);
  },

  async getFile(id: string): Promise<StoredFileWithContent> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw notFound("File not found");
    }
    const { data, error } = await supabaseAdmin().from("file_objects").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("File not found");
    const row = data as FileObjectRow;
    if (row.expires_at && new Date(row.expires_at).getTime() < Date.now() && !row.owner_booking_id && !row.owner_lead_id) {
      throw notFound("File has expired");
    }
    return {
      ...rowToMeta(row),
      bytes: Buffer.from(row.content_base64, "base64"),
    };
  },

  async attachToBooking(fileId: string, bookingId: string): Promise<void> {
    const { error } = await supabaseAdmin()
      .from("file_objects")
      .update({ owner_booking_id: bookingId, expires_at: null })
      .eq("id", fileId);
    if (error) throw error;
  },

  async attachToLead(fileId: string, leadId: string): Promise<void> {
    const { error } = await supabaseAdmin()
      .from("file_objects")
      .update({ owner_lead_id: leadId, expires_at: null })
      .eq("id", fileId);
    if (error) throw error;
  },

  /** Opportunistic cleanup of expired unattached orphan uploads (best-effort, never fails callers). */
  async purgeExpiredOrphans(): Promise<void> {
    try {
      await supabaseAdmin()
        .from("file_objects")
        .delete()
        .is("owner_booking_id", null)
        .is("owner_lead_id", null)
        .lt("expires_at", new Date().toISOString());
    } catch {
      // Non-critical housekeeping
    }
  },
};
