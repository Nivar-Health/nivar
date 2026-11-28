// 2-Tier Admin PHI Masking & 15-minute HMAC Break-Glass Unlock (Decision D6).
// Pure functions so both API routes and unit tests share exact semantics.
import crypto from "node:crypto";
import type { Booking, Ecg, Report, Stethoscope } from "@/lib/types";

export const BREAK_GLASS_TTL_MS = 15 * 60 * 1000; // 15 minutes

function signingSecret(): string {
  return (
    process.env.BREAK_GLASS_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    "nivar-dev-break-glass-secret"
  );
}

export interface BreakGlassTokenResult {
  unlockToken: string;
  expiresAt: string;
}

/** Mint a signed 15-minute Break-Glass token scoped to a single admin + booking. */
export function createBreakGlassToken({
  adminId,
  bookingId,
  now = Date.now(),
  ttlMs = BREAK_GLASS_TTL_MS,
}: {
  adminId: string;
  bookingId: string;
  now?: number;
  ttlMs?: number;
}): BreakGlassTokenResult {
  const exp = now + ttlMs;
  const payload = Buffer.from(JSON.stringify({ sub: adminId, bid: bookingId, exp }), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", signingSecret()).update(payload).digest("base64url");
  return {
    unlockToken: `${payload}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

/** Verify a Break-Glass unlock token matches the requesting admin, booking, signature, and TTL. */
export function verifyBreakGlassToken(
  token: string | null | undefined,
  { adminId, bookingId, now = Date.now() }: { adminId: string; bookingId: string; now?: number },
): boolean {
  if (!token || typeof token !== "string") return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", signingSecret()).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: string;
      bid?: string;
      exp?: number;
    };
    return parsed.sub === adminId && parsed.bid === bookingId && typeof parsed.exp === "number" && parsed.exp > now;
  } catch {
    return false;
  }
}

export function extractBreakGlassToken(req: Request): string | null {
  const header = req.headers.get("x-break-glass-token")?.trim();
  if (header) return header;
  try {
    const url = new URL(req.url);
    return url.searchParams.get("breakGlassToken")?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Mask Tier 2 Clinical PHI for default Admin views (Decision D6):
 *   - Keeps Tier 1 non-PHI operational & safety fields: highestAlertSeverity, news2Score,
 *     activeAlertsCount, reportStatus ('pending'|'published'), followUpNeeded, payment, status,
 *     timeline, address, patient demographics (name, age, gender, relation).
 *   - Strips Tier 2 clinical PHI: vitals -> null, ecg -> { captured }, stethoscope -> { captured },
 *     report -> { status, publishedAt, followUpNeeded } (zero SOAP, diagnosis, Rx, vitals, or waveforms).
 */
export function maskBookingForAdmin(booking: Booking, opts: { activeAlertsCount?: number } = {}): Booking {
  const isPublished = Boolean(booking.report?.publishedAt || booking.status === "completed");
  const reportStatus: "pending" | "published" = isPublished ? "published" : "pending";
  const followUpNeeded = Boolean(booking.followUpNeeded ?? booking.report?.followUpNeeded);

  const maskedEcg = {
    captured: Boolean(booking.ecg),
    ...(booking.ecg?.capturedAt ? { capturedAt: booking.ecg.capturedAt } : {}),
  } as unknown as Ecg;

  const maskedSteth = {
    captured: Boolean(booking.stethoscope),
    ...(booking.stethoscope?.capturedAt ? { capturedAt: booking.stethoscope.capturedAt } : {}),
  } as unknown as Stethoscope;

  const maskedReport = {
    status: reportStatus,
    ...(booking.report?.publishedAt ? { publishedAt: booking.report.publishedAt } : {}),
    followUpNeeded,
  } as unknown as Report;

  return {
    ...booking,
    patient: {
      name: booking.patient.name,
      age: booking.patient.age,
      gender: booking.patient.gender,
      relation: booking.patient.relation,
    },
    vitals: null,
    ecg: maskedEcg,
    stethoscope: maskedSteth,
    report: maskedReport,
    clinicalReport: null,
    reportStatus,
    followUpNeeded,
    highestAlertSeverity: booking.highestAlertSeverity ?? "none",
    news2Score: booking.news2Score ?? null,
    activeAlertsCount: opts.activeAlertsCount ?? booking.activeAlertsCount ?? 0,
    phiMasked: true,
  };
}
