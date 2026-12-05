import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  validateSafeQrDestination,
  type DynamicQrTargetType,
} from "@/lib/camp-types";
import { SITE } from "@/lib/site-facts";
import { hasSupabaseAdmin, supabaseAdmin } from "@/server/supabase";
import { todayIST } from "@/server/time";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
const FALLBACK_CAMP_PATH = "/camp/salarpuria-sanctity";

const BOT_UA_RE =
  /whatsapp|facebookexternalhit|facebot|telegrambot|slackbot|twitterbot|linkedinbot|discordbot|googlebot|bingbot|yandexbot|baiduspider|duckduckbot|applebot|semrush|ahrefs|mj12bot|petalbot|headlesschrome|puppeteer|playwright|curl\/|wget\/|python-requests|axios\/|node-fetch|go-http-client|okhttp|uptime|crawler|spider|linkpreview|preview|\bbot\b/i;

type QrDeviceType = "mobile" | "tablet" | "desktop" | "bot" | "unknown";
type QrOsFamily = "ios" | "android" | "macos" | "windows" | "other";

interface ResolvedQrRpcRow {
  found?: boolean;
  isActive?: boolean;
  id?: string;
  slug?: string;
  targetType?: DynamicQrTargetType;
  whatsappPhone?: string | null;
  whatsappMessage?: string | null;
  destinationUrl?: string | null;
  campSlug?: string | null;
}

function classifyDevice(ua: string, req: NextRequest): QrDeviceType {
  const purpose = (
    req.headers.get("purpose") ||
    req.headers.get("x-purpose") ||
    ""
  ).toLowerCase();
  if (purpose === "preview" || BOT_UA_RE.test(ua)) return "bot";
  if (!ua.trim()) return "unknown";
  if (/ipad|tablet|playbook|silk|kindle/i.test(ua)) return "tablet";
  if (/android/i.test(ua) && !/mobile/i.test(ua)) return "tablet";
  if (/iphone|ipod|android|windows phone|blackberry|opera mini|iemobile|mobile/i.test(ua)) {
    return "mobile";
  }
  if (/macintosh|mac os x|windows nt|linux|x11|cros/i.test(ua)) return "desktop";
  return "unknown";
}

function classifyOs(ua: string): QrOsFamily {
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/android/i.test(ua)) return "android";
  if (/macintosh|mac os x/i.test(ua)) return "macos";
  if (/windows/i.test(ua)) return "windows";
  return "other";
}

function extractRefererHost(req: NextRequest): string | null {
  const raw = req.headers.get("referer");
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.hostname.toLowerCase().slice(0, 120) || null;
  } catch {
    return null;
  }
}

/**
 * Derive a truncated network prefix from client IP (IPv4 /24 or IPv6 /48) so raw IPs
 * are never stored or even hashed directly.
 */
function extractIpPrefix(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  const rawIp = (forwarded ? forwarded.split(",")[0] : req.headers.get("x-real-ip") || "")
    .trim()
    .replace(/^::ffff:/i, "");
  if (!rawIp) return "anon";

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rawIp)) {
    const parts = rawIp.split(".");
    return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
  }
  if (rawIp.includes(":")) {
    return rawIp.split(":").slice(0, 3).join(":");
  }
  return "anon";
}

/** Zero-PHI daily-salted SHA-256 visitor hash (rotates every IST midnight). */
function computeDailyVisitorHash(req: NextRequest, ua: string): string {
  const dateIST = todayIST();
  const ipPrefix = extractIpPrefix(req);
  const salt = process.env.QR_HASH_SALT || "nivar-qr-v1";
  return createHash("sha256")
    .update(`${salt}:${dateIST}:${ipPrefix}:${ua.slice(0, 200)}`)
    .digest("hex")
    .slice(0, 32);
}

function parseConfiguredOrigin(): URL | null {
  const envOrigin = (process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");
  if (!envOrigin) return null;
  try {
    const parsed = new URL(envOrigin);
    if (parsed.username || parsed.password) return null;
    const isLocal =
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (parsed.protocol === "https:" || isLocal) {
      return parsed;
    }
  } catch {
    // fall back to SITE.url
  }
  return null;
}

/**
 * Strictly allowlists trusted origins for internal redirect resolution so spoofed
 * `Host` / `X-Forwarded-Host` headers can NEVER trigger an open redirect.
 */
function resolveSafeOrigin(req: NextRequest): string {
  const configured = parseConfiguredOrigin();
  const fallbackOrigin = configured?.origin ?? SITE.url;
  const reqOrigin = req.nextUrl.origin;

  if (reqOrigin) {
    try {
      const parsed = new URL(reqOrigin);
      if (!parsed.username && !parsed.password) {
        const host = parsed.hostname.toLowerCase();
        const isLocal =
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          (host === "localhost" || host === "127.0.0.1");
        const isTrustedNivarHost =
          parsed.protocol === "https:" &&
          (host === "nivarhealth.com" || host.endsWith(".nivarhealth.com"));
        const matchesConfigured =
          configured !== null &&
          parsed.protocol === configured.protocol &&
          parsed.host.toLowerCase() === configured.host.toLowerCase();

        if (isLocal || isTrustedNivarHost || matchesConfigured) {
          return parsed.origin;
        }
      }
    } catch {
      // fall through to trusted fallbackOrigin
    }
  }

  return fallbackOrigin;
}

function buildDynamicRedirect(targetUrl: string): NextResponse {
  const res = NextResponse.redirect(targetUrl, { status: 307 });
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.headers.set("Pragma", "no-cache");
  res.headers.set("Expires", "0");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

function sanitizeUtm(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[\r\n\u0000-\u001f\u007f]/g, "").slice(0, 80);
  return cleaned || null;
}

/**
 * GET /q/[slug]
 * Permanent printed-banner short URL that dynamically resolves to WhatsApp, camp registration,
 * or a validated custom URL using HTTP 307 + Cache-Control: no-store (never cached permanently).
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  const origin = resolveSafeOrigin(req);
  const fallbackUrl = `${origin}${FALLBACK_CAMP_PATH}`;

  const { slug: rawSlug } = await ctx.params;
  const slug = (rawSlug || "").trim().toLowerCase();
  if (!SLUG_RE.test(slug) || !hasSupabaseAdmin()) {
    return buildDynamicRedirect(fallbackUrl);
  }

  const ua = (req.headers.get("user-agent") || "").slice(0, 500);
  const deviceType = classifyDevice(ua, req);
  const osFamily = classifyOs(ua);
  const refererHost = extractRefererHost(req);
  const utmSource = sanitizeUtm(req.nextUrl.searchParams.get("utm_source"));
  const utmCampaign = sanitizeUtm(req.nextUrl.searchParams.get("utm_campaign"));
  const visitorHash = computeDailyVisitorHash(req, ua);

  try {
    const { data, error } = await supabaseAdmin().rpc("record_qr_scan_and_resolve", {
      p_slug: slug,
      p_device_type: deviceType,
      p_os_family: osFamily,
      p_referer_host: refererHost,
      p_utm_source: utmSource,
      p_utm_campaign: utmCampaign,
      p_visitor_hash: visitorHash,
    });

    if (error || !data || typeof data !== "object") {
      if (error) console.error("[qr-redirect] rpc failed:", error.message);
      return buildDynamicRedirect(fallbackUrl);
    }

    const resolved = data as ResolvedQrRpcRow;
    if (!resolved.found || !resolved.isActive || !resolved.targetType) {
      return buildDynamicRedirect(fallbackUrl);
    }

    const validated = validateSafeQrDestination({
      targetType: resolved.targetType,
      whatsappPhone: resolved.whatsappPhone ?? null,
      whatsappMessage: resolved.whatsappMessage ?? "",
      destinationUrl: resolved.destinationUrl ?? null,
      campSlug: resolved.campSlug || "salarpuria-sanctity",
      slug: resolved.slug || slug,
      siteOrigin: origin,
    });

    if (!validated.ok) {
      console.warn("[qr-redirect] blocked unsafe destination for slug:", slug, validated.error);
      return buildDynamicRedirect(fallbackUrl);
    }

    const finalTarget = validated.resolvedUrl.startsWith("/")
      ? `${origin}${validated.resolvedUrl}`
      : validated.resolvedUrl;

    return buildDynamicRedirect(finalTarget);
  } catch (err) {
    console.error("[qr-redirect] unexpected error:", err);
    return buildDynamicRedirect(fallbackUrl);
  }
}
