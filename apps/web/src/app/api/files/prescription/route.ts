import { z } from "zod";
import { userFromRequest } from "@/server/auth";
import { badRequest, errorResponse, json, tooManyRequests } from "@/server/errors";
import {
  RX_ORPHAN_TTL_MS,
  checkSlidingRateLimit,
  clientIpFromRequest,
  storageAdapter,
  validateRxFile,
} from "@/server/storage";

const RX_RATE_LIMIT = 15; // uploads per 15-minute sliding window per IP
const RX_RATE_WINDOW_MS = 15 * 60 * 1000;

const jsonUploadSchema = z.object({
  filename: z.string().trim().min(1).max(160),
  mimeType: z.string().trim().min(1).max(100),
  contentBase64: z.string().min(1),
  website: z.string().max(200).optional(),
});

/**
 * POST /api/files/prescription
 * Hardened prescription upload (supports both multipart/form-data and JSON base64):
 *  - Per-IP sliding-window rate limit
 *  - Honeypot `website` check
 *  - Server-side MIME whitelist (JPEG, PNG, WebP, PDF) and size limits (3 MB image / 5 MB PDF)
 *  - 24-hour orphan TTL (`expires_at`) cleared once attached to a booking or lead
 *  - Opportunistic expired-orphan cleanup
 */
export async function POST(req: Request) {
  try {
    const ip = clientIpFromRequest(req);
    const rl = checkSlidingRateLimit(`rx:${ip}`, { limit: RX_RATE_LIMIT, windowMs: RX_RATE_WINDOW_MS });
    if (!rl.allowed) {
      throw tooManyRequests(
        `Too many prescription uploads from this connection. Please try again in ${rl.retryAfterSec} seconds.`,
        "rate_limited",
        { retryAfterSec: rl.retryAfterSec },
      );
    }

    const user = await userFromRequest(req).catch(() => null);
    const contentType = req.headers.get("content-type") || "";

    let filename = "";
    let mimeType = "";
    let bytes: Buffer;
    let honeypot = "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      honeypot = String(form.get("website") ?? "");
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw badRequest("Attach a prescription photo or PDF in the 'file' field.", "file_required");
      }
      filename = file.name || "prescription";
      mimeType = file.type;
      bytes = Buffer.from(await file.arrayBuffer());
    } else {
      let raw: unknown;
      try {
        raw = await req.json();
      } catch {
        throw badRequest("Send multipart/form-data with a 'file' field or valid JSON.", "validation_error");
      }
      const parsed = jsonUploadSchema.safeParse(raw);
      if (!parsed.success) {
        throw badRequest(parsed.error.issues[0]?.message || "Invalid file upload payload.", "validation_error");
      }
      honeypot = parsed.data.website ?? "";
      filename = parsed.data.filename;
      mimeType = parsed.data.mimeType;
      const cleanB64 = parsed.data.contentBase64.replace(/^data:[^;]+;base64,/, "");
      bytes = Buffer.from(cleanB64, "base64");
    }

    if (honeypot.trim()) {
      throw badRequest("Could not process upload.", "validation_error");
    }

    const check = validateRxFile(mimeType, bytes.length);
    if (!check.ok) {
      throw badRequest(check.message, check.code);
    }

    // Opportunistically clean up expired unattached orphans in background (non-blocking)
    void storageAdapter.purgeExpiredOrphans();

    const expiresAt = new Date(Date.now() + RX_ORPHAN_TTL_MS).toISOString();
    const stored = await storageAdapter.putFile({
      bucket: "prescriptions",
      filename,
      mimeType: mimeType.toLowerCase().trim(),
      bytes,
      uploadedBy: user?.id ?? null,
      expiresAt,
    });

    return json(
      {
        fileId: stored.id,
        filename: stored.filename,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        expiresAt: stored.expiresAt,
      },
      201,
    );
  } catch (err) {
    return errorResponse(err);
  }
}
