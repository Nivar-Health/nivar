import "server-only";
import crypto from "node:crypto";
import { badRequest, forbidden, notFound } from "./errors";
import { supabaseAdmin } from "./supabase";

/**
 * Dual-backend private PDF storage adapter for Society Health Camp reports.
 *
 * - Default backend: private `public.file_objects` (`bucket = 'camp_reports'`) so local Docker Compose
 *   (which has no storage-api container) and automated tests work identically out of the box.
 * - Production Storage backend: when `CAMP_REPORT_STORAGE=supabase_storage`, uploads directly into the
 *   private Supabase Storage bucket `camp-reports` (and gracefully falls back to `file_objects` if
 *   Storage is unreachable).
 * - ZERO-QXL GUARANTEE: Original uploaded filenames are NEVER persisted or exposed; every file is
 *   stored and downloaded strictly as `Nivar-Health-Report-<BOOKING_CODE>.pdf`.
 */

export const MAX_CAMP_REPORT_PDF_BYTES = 15 * 1024 * 1024; // 15 MB
export const CAMP_REPORT_BUCKET = "camp-reports";
export const CAMP_REPORT_DEFAULT_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export type CampStorageProvider = "supabase_storage" | "file_objects";
export type CampReportTokenChannel = "email" | "whatsapp" | "portal_share";

export interface ValidatedCampPdf {
  bytes: Buffer;
  sizeBytes: number;
  sha256: string;
}

export interface StoredCampReportRecord {
  id: string;
  registrationId: string;
  campId: string;
  version: number;
  storageProvider: CampStorageProvider;
  storageBucket: string;
  storagePath: string | null;
  fileObjectId: string | null;
  displayFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  doctorReviewStatus: "pending" | "reviewed" | "follow_up_needed";
  doctorReviewNote: string | null;
  uploadedBy: string | null;
  uploadedAt: string;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
  viewCount: number;
}

export interface DownloadedCampReport {
  report: StoredCampReportRecord;
  bytes: Buffer;
}

export interface IssuedCampReportToken {
  id: string;
  rawToken: string;
  expiresAt: string;
  channel: CampReportTokenChannel;
}

export interface CampReportTokenRow {
  id: string;
  token_hash: string;
  camp_report_id: string;
  registration_id: string;
  channel: CampReportTokenChannel;
  verification_phone_last4: string;
  expires_at: string;
  revoked_at: string | null;
  first_accessed_at: string | null;
  last_accessed_at: string | null;
  access_count: number;
}

interface CampReportDbRow {
  id: string;
  registration_id: string;
  camp_id: string;
  version: number;
  is_latest: boolean;
  storage_provider: CampStorageProvider;
  storage_bucket: string;
  storage_path: string | null;
  file_object_id: string | null;
  display_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  doctor_review_status: "pending" | "reviewed" | "follow_up_needed";
  doctor_review_note: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
  first_viewed_at: string | null;
  last_viewed_at: string | null;
  view_count: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function rowToStoredReport(r: CampReportDbRow): StoredCampReportRecord {
  return {
    id: r.id,
    registrationId: r.registration_id,
    campId: r.camp_id,
    version: r.version,
    storageProvider: r.storage_provider,
    storageBucket: r.storage_bucket,
    storagePath: r.storage_path,
    fileObjectId: r.file_object_id,
    displayFilename: r.display_filename,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    sha256: r.sha256,
    doctorReviewStatus: r.doctor_review_status,
    doctorReviewNote: r.doctor_review_note,
    uploadedBy: r.uploaded_by,
    uploadedAt: r.uploaded_at,
    firstViewedAt: r.first_viewed_at,
    lastViewedAt: r.last_viewed_at,
    viewCount: r.view_count,
  };
}

/** Sanitize booking code into the strictly neutral patient-facing PDF filename (ZERO QXL). */
export function buildSanitizedReportFilename(bookingCode: string): string {
  const safeCode = (bookingCode || "CAMP")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `Nivar-Health-Report-${safeCode || "CAMP"}.pdf`;
}

/** Validate PDF magic header (`%PDF-`), non-empty size, <= 15MB, and compute SHA-256 checksum. */
export function validateCampReportPdf(bytes: Buffer, mimeType?: string | null): ValidatedCampPdf {
  if (!bytes || bytes.length === 0) {
    throw badRequest("Uploaded report PDF is empty.", "empty_file");
  }
  if (bytes.length > MAX_CAMP_REPORT_PDF_BYTES) {
    throw badRequest("Report PDF must be 15 MB or smaller.", "file_too_large");
  }
  const normalizedMime = (mimeType || "application/pdf").toLowerCase().trim();
  if (normalizedMime !== "application/pdf" && normalizedMime !== "application/octet-stream") {
    throw badRequest("Only PDF lab reports (.pdf) are supported.", "unsupported_file_type");
  }
  // Verify %PDF- magic bytes (25 50 44 46 2D)
  const header = bytes.subarray(0, 5).toString("ascii");
  if (header !== "%PDF-") {
    throw badRequest("The uploaded file is not a valid PDF document.", "invalid_pdf_magic");
  }
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return { bytes, sizeBytes: bytes.length, sha256 };
}

function preferSupabaseStorage(): boolean {
  return (process.env.CAMP_REPORT_STORAGE || "").trim().toLowerCase() === "supabase_storage";
}

/**
 * Store an admin-uploaded camp PDF report privately, version it atomically (`is_latest = true`),
 * and return the persisted `camp_reports` metadata.
 */
export async function uploadCampReportPdf(input: {
  campId: string;
  registrationId: string;
  bookingCode: string;
  bytes: Buffer;
  mimeType?: string | null;
  uploadedBy: string;
  doctorReviewStatus?: "pending" | "reviewed" | "follow_up_needed";
  doctorReviewNote?: string | null;
}): Promise<StoredCampReportRecord> {
  const validated = validateCampReportPdf(input.bytes, input.mimeType);
  const displayFilename = buildSanitizedReportFilename(input.bookingCode);
  const sb = supabaseAdmin();

  // Compute next version for this registration
  const { data: latestRow, error: verErr } = await sb
    .from("camp_reports")
    .select("version")
    .eq("registration_id", input.registrationId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (verErr) throw verErr;
  const nextVersion = ((latestRow as { version?: number } | null)?.version ?? 0) + 1;

  let storageProvider: CampStorageProvider = "file_objects";
  let storagePath: string | null = null;
  let fileObjectId: string | null = null;

  if (preferSupabaseStorage()) {
    const candidatePath = `camps/${input.campId}/${input.registrationId}/nivar-health-report-${input.bookingCode
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")}-v${nextVersion}.pdf`;

    const { error: uploadErr } = await sb.storage
      .from(CAMP_REPORT_BUCKET)
      .upload(candidatePath, validated.bytes, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (!uploadErr) {
      storageProvider = "supabase_storage";
      storagePath = candidatePath;
    } else {
      console.warn("[camp-storage] Supabase Storage upload unavailable, falling back to private file_objects:", uploadErr.message);
    }
  }

  if (storageProvider === "file_objects") {
    const { data: fo, error: foErr } = await sb
      .from("file_objects")
      .insert({
        bucket: "camp_reports",
        filename: displayFilename,
        mime_type: "application/pdf",
        size_bytes: validated.sizeBytes,
        sha256: validated.sha256,
        content_base64: validated.bytes.toString("base64"),
        uploaded_by: input.uploadedBy,
        owner_camp_registration_id: input.registrationId,
        expires_at: null,
      })
      .select("id")
      .single();
    if (foErr) throw foErr;
    fileObjectId = (fo as { id: string }).id;
  }

  // Demote previous latest version (if any) before inserting new latest
  if (nextVersion > 1) {
    const { error: demoteErr } = await sb
      .from("camp_reports")
      .update({ is_latest: false })
      .eq("registration_id", input.registrationId)
      .eq("is_latest", true);
    if (demoteErr) throw demoteErr;
  }

  const { data: inserted, error: insErr } = await sb
    .from("camp_reports")
    .insert({
      registration_id: input.registrationId,
      camp_id: input.campId,
      version: nextVersion,
      is_latest: true,
      storage_provider: storageProvider,
      storage_bucket: CAMP_REPORT_BUCKET,
      storage_path: storagePath,
      file_object_id: fileObjectId,
      display_filename: displayFilename,
      mime_type: "application/pdf",
      size_bytes: validated.sizeBytes,
      sha256: validated.sha256,
      doctor_review_status: input.doctorReviewStatus ?? "pending",
      doctor_review_note: input.doctorReviewNote?.trim() || null,
      uploaded_by: input.uploadedBy,
    })
    .select("*")
    .single();
  if (insErr) throw insErr;

  return rowToStoredReport(inserted as unknown as CampReportDbRow);
}

/** Load raw PDF bytes for a `camp_reports` row from whichever private backend stores it. */
export async function downloadCampReportPdf(reportId: string): Promise<DownloadedCampReport> {
  if (!UUID_RE.test(reportId)) throw notFound("Report not found");
  const sb = supabaseAdmin();
  const { data, error } = await sb.from("camp_reports").select("*").eq("id", reportId).maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("Report not found");

  const report = rowToStoredReport(data as unknown as CampReportDbRow);

  if (report.storageProvider === "supabase_storage" && report.storagePath) {
    const { data: blob, error: dlErr } = await sb.storage.from(report.storageBucket).download(report.storagePath);
    if (dlErr || !blob) throw notFound("Stored report file could not be retrieved");
    const bytes = Buffer.from(await blob.arrayBuffer());
    return { report, bytes };
  }

  if (report.fileObjectId) {
    const { data: fo, error: foErr } = await sb
      .from("file_objects")
      .select("content_base64")
      .eq("id", report.fileObjectId)
      .maybeSingle();
    if (foErr) throw foErr;
    if (!fo || !(fo as { content_base64?: string }).content_base64) {
      throw notFound("Stored report file not found");
    }
    const bytes = Buffer.from((fo as { content_base64: string }).content_base64, "base64");
    return { report, bytes };
  }

  throw notFound("Report storage pointer is missing");
}

/** Load latest `camp_reports` metadata row for a camp registration. */
export async function getLatestCampReportForRegistration(
  registrationId: string,
): Promise<StoredCampReportRecord | null> {
  if (!UUID_RE.test(registrationId)) return null;
  const { data, error } = await supabaseAdmin()
    .from("camp_reports")
    .select("*")
    .eq("registration_id", registrationId)
    .eq("is_latest", true)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToStoredReport(data as unknown as CampReportDbRow) : null;
}

/** Record first/last viewed timestamps & view count on both `camp_reports` and `camp_registrations`. */
export async function markCampReportViewed(reportId: string, registrationId: string): Promise<void> {
  const sb = supabaseAdmin();
  const nowIso = new Date().toISOString();

  const { data: current } = await sb
    .from("camp_reports")
    .select("first_viewed_at, view_count")
    .eq("id", reportId)
    .maybeSingle();

  const cur = current as { first_viewed_at?: string | null; view_count?: number } | null;

  await Promise.all([
    sb
      .from("camp_reports")
      .update({
        first_viewed_at: cur?.first_viewed_at ?? nowIso,
        last_viewed_at: nowIso,
        view_count: (cur?.view_count ?? 0) + 1,
      })
      .eq("id", reportId),
    sb
      .from("camp_registrations")
      .update({ report_viewed_at: nowIso })
      .eq("id", registrationId)
      .is("report_viewed_at", null),
  ]);
}

/**
 * Issue an expiring SHA-256 hashed secure link token for Email (link-only) or WhatsApp report delivery.
 * Raw token is returned ONCE to the caller and never stored in plaintext.
 */
export async function createCampReportAccessToken(input: {
  campReportId: string;
  registrationId: string;
  phone10: string;
  channel: CampReportTokenChannel;
  createdBy?: string | null;
  ttlMs?: number;
}): Promise<IssuedCampReportToken> {
  const digits = input.phone10.replace(/\D/g, "");
  const last4 = digits.slice(-4);
  if (!/^\d{4}$/.test(last4)) {
    throw badRequest("A valid registered mobile number is required to mint a report access link.", "invalid_phone");
  }

  const rawToken = crypto.randomBytes(24).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + (input.ttlMs ?? CAMP_REPORT_DEFAULT_TOKEN_TTL_MS)).toISOString();

  const { data, error } = await supabaseAdmin()
    .from("camp_report_access_tokens")
    .insert({
      token_hash: tokenHash,
      camp_report_id: input.campReportId,
      registration_id: input.registrationId,
      channel: input.channel,
      verification_phone_last4: last4,
      expires_at: expiresAt,
      created_by: input.createdBy ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;

  return {
    id: (data as { id: string }).id,
    rawToken,
    expiresAt,
    channel: input.channel,
  };
}

/** Resolve and validate an unexpired, unrevoked camp report access token. */
export async function resolveCampReportAccessToken(rawToken: string): Promise<CampReportTokenRow> {
  if (!rawToken || rawToken.length < 16) {
    throw notFound("Report link is invalid or has expired.");
  }
  const tokenHash = crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
  const { data, error } = await supabaseAdmin()
    .from("camp_report_access_tokens")
    .select("*")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw notFound("This secure report link is invalid or has been revoked.");
  }
  const row = data as unknown as CampReportTokenRow;
  if (row.revoked_at) {
    throw forbidden("This secure report link has been revoked.", "report_link_revoked");
  }
  if (Date.parse(row.expires_at) < Date.now()) {
    throw forbidden(
      "This secure report link has expired. Sign in to your Nivar Health account to view your report anytime.",
      "report_link_expired",
    );
  }
  return row;
}

/** Constant-time verification of the last 4 digits of the resident's registered mobile number. */
export function verifyCampReportTokenPhoneLast4(row: CampReportTokenRow, providedLast4: string): boolean {
  const clean = (providedLast4 || "").replace(/\D/g, "");
  if (clean.length !== 4) return false;
  const a = Buffer.from(clean, "utf8");
  const b = Buffer.from(row.verification_phone_last4, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Increment access counters when a report token is successfully unlocked. */
export async function recordCampReportTokenAccess(row: CampReportTokenRow): Promise<void> {
  const nowIso = new Date().toISOString();
  await supabaseAdmin()
    .from("camp_report_access_tokens")
    .update({
      first_accessed_at: row.first_accessed_at ?? nowIso,
      last_accessed_at: nowIso,
      access_count: (row.access_count ?? 0) + 1,
    })
    .eq("id", row.id);
}

// ---------------------------------------------------------------------------
// Separate Admin ECG Upload Storage (PDF / PNG / JPEG / WebP)
// ---------------------------------------------------------------------------

export type AllowedEcgMimeType = "application/pdf" | "image/png" | "image/jpeg" | "image/webp";

export interface ValidatedCampEcgFile {
  bytes: Buffer;
  sizeBytes: number;
  mimeType: AllowedEcgMimeType;
  ext: "pdf" | "png" | "jpg" | "webp";
  sha256: string;
}

export interface StoredCampEcgRecord {
  id: string;
  registrationId: string;
  campId: string;
  version: number;
  storageProvider: CampStorageProvider;
  storageBucket: string;
  storagePath: string | null;
  fileObjectId: string | null;
  displayFilename: string;
  mimeType: AllowedEcgMimeType;
  sizeBytes: number;
  sha256: string;
  heartRateBpm: number | null;
  rhythmNote: string;
  adminNotes: string;
  uploadedBy: string | null;
  uploadedAt: string;
}

interface CampEcgDbRow {
  id: string;
  registration_id: string;
  camp_id: string;
  version: number;
  is_latest: boolean;
  storage_provider: CampStorageProvider;
  storage_bucket: string;
  storage_path: string | null;
  file_object_id: string | null;
  display_filename: string;
  mime_type: AllowedEcgMimeType;
  size_bytes: number;
  sha256: string;
  heart_rate_bpm: number | null;
  rhythm_note: string;
  admin_notes: string;
  uploaded_by: string | null;
  uploaded_at: string;
}

function rowToStoredEcg(r: CampEcgDbRow): StoredCampEcgRecord {
  return {
    id: r.id,
    registrationId: r.registration_id,
    campId: r.camp_id,
    version: r.version,
    storageProvider: r.storage_provider,
    storageBucket: r.storage_bucket,
    storagePath: r.storage_path,
    fileObjectId: r.file_object_id,
    displayFilename: r.display_filename,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    sha256: r.sha256,
    heartRateBpm: r.heart_rate_bpm,
    rhythmNote: r.rhythm_note ?? "",
    adminNotes: r.admin_notes ?? "",
    uploadedBy: r.uploaded_by,
    uploadedAt: r.uploaded_at,
  };
}

/** Detect and verify magic bytes for PDF, PNG, JPEG, or WebP ECG uploads (max 15 MB). */
export function validateCampEcgFile(bytes: Buffer): ValidatedCampEcgFile {
  if (!bytes || bytes.length < 8) {
    throw badRequest("Uploaded ECG file is empty or unreadable.", "empty_file");
  }
  if (bytes.length > MAX_CAMP_REPORT_PDF_BYTES) {
    throw badRequest("ECG file must be 15 MB or smaller.", "file_too_large");
  }

  let detected: { mimeType: AllowedEcgMimeType; ext: "pdf" | "png" | "jpg" | "webp" } | null = null;
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") {
    detected = { mimeType: "application/pdf", ext: "pdf" };
  } else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    detected = { mimeType: "image/png", ext: "png" };
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    detected = { mimeType: "image/jpeg", ext: "jpg" };
  } else if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    detected = { mimeType: "image/webp", ext: "webp" };
  }

  if (!detected) {
    throw badRequest(
      "Upload a valid PDF, PNG, JPG, or WebP ECG strip/report.",
      "unsupported_ecg_file_type",
    );
  }

  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return {
    bytes,
    sizeBytes: bytes.length,
    mimeType: detected.mimeType,
    ext: detected.ext,
    sha256,
  };
}

export function buildSanitizedEcgFilename(bookingCode: string, ext: "pdf" | "png" | "jpg" | "webp"): string {
  const safeCode = (bookingCode || "CAMP")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `Nivar-ECG-${safeCode || "CAMP"}.${ext}`;
}

export async function uploadCampEcgFile(input: {
  campId: string;
  registrationId: string;
  bookingCode: string;
  bytes: Buffer;
  uploadedBy: string;
  heartRateBpm?: number | null;
  rhythmNote?: string;
  adminNotes?: string;
}): Promise<StoredCampEcgRecord> {
  const validated = validateCampEcgFile(input.bytes);
  const displayFilename = buildSanitizedEcgFilename(input.bookingCode, validated.ext);
  const sb = supabaseAdmin();

  const { data: latestRow, error: verErr } = await sb
    .from("camp_ecg_uploads")
    .select("version")
    .eq("registration_id", input.registrationId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (verErr) throw verErr;
  const nextVersion = ((latestRow as { version?: number } | null)?.version ?? 0) + 1;

  let storageProvider: CampStorageProvider = "file_objects";
  let storagePath: string | null = null;
  let fileObjectId: string | null = null;

  if (preferSupabaseStorage()) {
    const candidatePath = `camps/${input.campId}/${input.registrationId}/nivar-ecg-${input.bookingCode
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")}-v${nextVersion}.${validated.ext}`;
    const { error: uploadErr } = await sb.storage
      .from(CAMP_REPORT_BUCKET)
      .upload(candidatePath, validated.bytes, {
        contentType: validated.mimeType,
        upsert: true,
      });
    if (!uploadErr) {
      storageProvider = "supabase_storage";
      storagePath = candidatePath;
    }
  }

  if (storageProvider === "file_objects") {
    const { data: fo, error: foErr } = await sb
      .from("file_objects")
      .insert({
        bucket: "camp_ecgs",
        filename: displayFilename,
        mime_type: validated.mimeType,
        size_bytes: validated.sizeBytes,
        sha256: validated.sha256,
        content_base64: validated.bytes.toString("base64"),
        uploaded_by: input.uploadedBy,
        owner_camp_registration_id: input.registrationId,
        expires_at: null,
      })
      .select("id")
      .single();
    if (foErr) throw foErr;
    fileObjectId = (fo as { id: string }).id;
  }

  if (nextVersion > 1) {
    const { error: demoteErr } = await sb
      .from("camp_ecg_uploads")
      .update({ is_latest: false })
      .eq("registration_id", input.registrationId)
      .eq("is_latest", true);
    if (demoteErr) throw demoteErr;
  }

  const { data: inserted, error: insErr } = await sb
    .from("camp_ecg_uploads")
    .insert({
      registration_id: input.registrationId,
      camp_id: input.campId,
      version: nextVersion,
      is_latest: true,
      storage_provider: storageProvider,
      storage_bucket: CAMP_REPORT_BUCKET,
      storage_path: storagePath,
      file_object_id: fileObjectId,
      display_filename: displayFilename,
      mime_type: validated.mimeType,
      size_bytes: validated.sizeBytes,
      sha256: validated.sha256,
      heart_rate_bpm: input.heartRateBpm ?? null,
      rhythm_note: (input.rhythmNote ?? "").trim(),
      admin_notes: (input.adminNotes ?? "").trim(),
      uploaded_by: input.uploadedBy,
    })
    .select("*")
    .single();
  if (insErr) throw insErr;

  return rowToStoredEcg(inserted as unknown as CampEcgDbRow);
}

export async function getLatestCampEcgForRegistration(
  registrationId: string,
): Promise<StoredCampEcgRecord | null> {
  if (!UUID_RE.test(registrationId)) return null;
  const { data, error } = await supabaseAdmin()
    .from("camp_ecg_uploads")
    .select("*")
    .eq("registration_id", registrationId)
    .eq("is_latest", true)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToStoredEcg(data as unknown as CampEcgDbRow) : null;
}

export async function downloadCampEcgFile(
  ecgId: string,
): Promise<{ ecg: StoredCampEcgRecord; bytes: Buffer }> {
  if (!UUID_RE.test(ecgId)) throw notFound("ECG file not found");
  const sb = supabaseAdmin();
  const { data, error } = await sb.from("camp_ecg_uploads").select("*").eq("id", ecgId).maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("ECG file not found");

  const ecg = rowToStoredEcg(data as unknown as CampEcgDbRow);
  if (ecg.storageProvider === "supabase_storage" && ecg.storagePath) {
    const { data: blob, error: dlErr } = await sb.storage.from(ecg.storageBucket).download(ecg.storagePath);
    if (dlErr || !blob) throw notFound("Stored ECG file could not be retrieved");
    return { ecg, bytes: Buffer.from(await blob.arrayBuffer()) };
  }
  if (ecg.fileObjectId) {
    const { data: fo, error: foErr } = await sb
      .from("file_objects")
      .select("content_base64")
      .eq("id", ecg.fileObjectId)
      .maybeSingle();
    if (foErr) throw foErr;
    if (!fo || !(fo as { content_base64?: string }).content_base64) {
      throw notFound("Stored ECG file not found");
    }
    return { ecg, bytes: Buffer.from((fo as { content_base64: string }).content_base64, "base64") };
  }
  throw notFound("ECG storage pointer is missing");
}

// ---------------------------------------------------------------------------
// Camp Prescription PDF Storage (Private file_objects bucket = 'camp_prescriptions')
// ---------------------------------------------------------------------------

export function buildSanitizedPrescriptionFilename(bookingCode: string, version: number): string {
  const safeCode = (bookingCode || "CAMP")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `Nivar-Prescription-${safeCode || "CAMP"}-Rx${version}.pdf`;
}

export async function storeCampPrescriptionPdf(input: {
  registrationId: string;
  bookingCode: string;
  version: number;
  bytes: Buffer;
  uploadedBy: string;
}): Promise<{ fileObjectId: string; displayFilename: string }> {
  const displayFilename = buildSanitizedPrescriptionFilename(input.bookingCode, input.version);
  const sha256 = crypto.createHash("sha256").update(input.bytes).digest("hex");
  const { data: fo, error } = await supabaseAdmin()
    .from("file_objects")
    .insert({
      bucket: "camp_prescriptions",
      filename: displayFilename,
      mime_type: "application/pdf",
      size_bytes: input.bytes.length,
      sha256,
      content_base64: input.bytes.toString("base64"),
      uploaded_by: input.uploadedBy,
      owner_camp_registration_id: input.registrationId,
      expires_at: null,
    })
    .select("id")
    .single();
  if (error) throw error;
  return { fileObjectId: (fo as { id: string }).id, displayFilename };
}

export async function downloadCampPrescriptionPdf(
  fileObjectId: string,
): Promise<{ bytes: Buffer; filename: string }> {
  if (!UUID_RE.test(fileObjectId)) throw notFound("Prescription PDF not found");
  const { data: fo, error } = await supabaseAdmin()
    .from("file_objects")
    .select("filename, content_base64")
    .eq("id", fileObjectId)
    .maybeSingle();
  if (error) throw error;
  const row = fo as { filename?: string; content_base64?: string } | null;
  if (!row?.content_base64) throw notFound("Prescription PDF not found");
  return {
    bytes: Buffer.from(row.content_base64, "base64"),
    filename: row.filename || "Nivar-Prescription.pdf",
  };
}
