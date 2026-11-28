// Pure prescription file validation & sliding-window rate-limiting helpers (Tweak #3).

export const ALLOWED_RX_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export const MAX_RX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB
export const MAX_RX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const RX_ORPHAN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/** Pure server-side prescription file MIME & size validation. */
export function validateRxFile(
  mimeType: string,
  sizeBytes: number,
): { ok: true } | { ok: false; message: string; code: string } {
  const normalized = (mimeType || "").toLowerCase().trim();
  if (!(ALLOWED_RX_MIME_TYPES as readonly string[]).includes(normalized)) {
    return {
      ok: false,
      code: "unsupported_file_type",
      message: "Upload a JPG, PNG, WebP image or PDF prescription.",
    };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, code: "empty_file", message: "The uploaded file is empty." };
  }
  const maxBytes = normalized === "application/pdf" ? MAX_RX_PDF_BYTES : MAX_RX_IMAGE_BYTES;
  if (sizeBytes > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return {
      ok: false,
      code: "file_too_large",
      message: `${normalized === "application/pdf" ? "PDF" : "Image"} prescriptions must be under ${mb} MB.`,
    };
  }
  return { ok: true };
}

const buckets = new Map<string, number[]>();

export function checkSlidingRateLimit(
  key: string,
  { limit, windowMs, now = Date.now() }: { limit: number; windowMs: number; now?: number },
): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const cutoff = now - windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  if (timestamps.length >= limit) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, timestamps);
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  timestamps.push(now);
  buckets.set(key, timestamps);
  if (buckets.size > 5000) {
    for (const [k, list] of buckets.entries()) {
      if (!list.length || list[list.length - 1] <= cutoff) buckets.delete(k);
    }
  }
  return { allowed: true, remaining: Math.max(0, limit - timestamps.length), retryAfterSec: 0 };
}

export function resetRateLimitsForTest(): void {
  buckets.clear();
}

export function clientIpFromRequest(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}
