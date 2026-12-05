// Lightweight, zero-dependency, DPDP PHI-safe Product Analytics (PostHog) & Error Reporting (Sentry).
// Uses native PostHog Capture HTTP API and Sentry Envelope HTTP API so Turbopack builds stay fast,
// bundle size stays tiny, and everything safely no-ops when env keys are unset.
import { isClinicalPhiRoute, sanitizeRoutePath, scrubPhiObject, scrubPhiString } from "@/lib/phi-scrubber";
import type { Role } from "@/lib/types";

export const ANALYTICS_EVENTS = {
  LANDING_CTA_CLICKED: "landing_cta_clicked",
  BOOK_STEP_VIEWED: "book_step_viewed",
  ZONE_CHECKED: "zone_checked",
  RX_UPLOADED: "rx_uploaded",
  BOOKING_CONFIRMED: "booking_confirmed",
  VIDEO_JOINED: "video_joined",
  REPORT_PUBLISHED: "report_published",
  FEEDBACK_SUBMITTED: "feedback_submitted",
  AUTH_METHOD_SELECTED: "auth_method_selected",
  CAMP_PAGE_VIEWED: "camp_page_viewed",
  CAMP_CONSULT_CHOICE_SELECTED: "camp_consult_choice_selected",
  CAMP_ADDON_TOGGLED: "camp_addon_toggled",
  CAMP_SLOT_SELECTED: "camp_slot_selected",
  CAMP_REGISTRATION_CONFIRMED: "camp_registration_confirmed",
  CAMP_PASS_VIEWED: "camp_pass_viewed",
  CAMP_REPORT_VIEWED: "camp_report_viewed",
  HOME_VISIT_WAITLIST_JOINED: "home_visit_waitlist_joined",
} as const;

export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS] | (string & {});

const ANON_ID_STORAGE_KEY = "nivar:anon-id";
const SESSION_ID_STORAGE_KEY = "nivar:ph-session-id";
const SESSION_TS_STORAGE_KEY = "nivar:ph-session-ts";
const IDENTIFIED_UID_STORAGE_KEY = "nivar:ph-identified-uid";
const SESSION_INACTIVITY_MS = 30 * 60 * 1000;
const ANALYTICS_LIB = "nivar-web-analytics";

interface AnalyticsIdentity {
  distinctId: string;
  role: Role | "guest";
}

let currentIdentity: AnalyticsIdentity | null = null;
let lastIdentifiedUserId: string | null = null;
let cachedAnonId: string | null = null;
let cachedSessionId: string | null = null;
let cachedSessionTs = 0;

function getPostHogConfig(): { key: string; host: string } | null {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!key) return null;
  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://eu.i.posthog.com").replace(/\/+$/, "");
  return { key, host };
}

/** Generate an RFC 9562 UUIDv7 (required by PostHog Web Analytics for `$session_id`). */
function generateUuidV7(nowMs = Date.now()): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const ts = Math.max(0, Math.floor(nowMs));
  bytes[0] = Math.floor(ts / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(ts / 2 ** 32) & 0xff;
  bytes[2] = (ts >>> 24) & 0xff;
  bytes[3] = (ts >>> 16) & 0xff;
  bytes[4] = (ts >>> 8) & 0xff;
  bytes[5] = ts & 0xff;
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 9562 variant 10xx

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function generateAnonId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return generateUuidV7();
}

function getStorage(kind: "local" | "session"): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return undefined;
  }
}

function safeStorageGet(kind: "local" | "session", key: string): string | null {
  const storage = getStorage(kind);
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(kind: "local" | "session", key: string, value: string): boolean {
  const storage = getStorage(kind);
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeStorageRemove(kind: "local" | "session", key: string): void {
  const storage = getStorage(kind);
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export interface ParsedSentryDsn {
  endpoint: string;
  publicKey: string;
  projectId: string;
  host: string;
}

/** Parse a Sentry DSN into its Envelope ingest endpoint URL, or null if unset/malformed. */
export function parseSentryDsn(dsn: string | null | undefined): ParsedSentryDsn | null {
  if (!dsn?.trim()) return null;
  try {
    const u = new URL(dsn.trim());
    const publicKey = u.username;
    const segments = u.pathname.split("/").filter(Boolean);
    const projectId = segments.pop();
    if (!publicKey || !projectId || !u.host) return null;
    const prefix = segments.length ? `/${segments.join("/")}` : "";
    return {
      endpoint: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/`,
      publicKey,
      projectId,
      host: u.host,
    };
  } catch {
    return null;
  }
}

/** Persistent cookie-free anonymous visitor ID stored in localStorage (falling back to sessionStorage/memory). */
export function getOrCreateAnonId(): string {
  if (cachedAnonId) return cachedAnonId;
  if (typeof window !== "undefined") {
    const fromLocal = safeStorageGet("local", ANON_ID_STORAGE_KEY);
    if (fromLocal) {
      cachedAnonId = fromLocal;
      return fromLocal;
    }
    const fromSession = safeStorageGet("session", ANON_ID_STORAGE_KEY);
    if (fromSession) {
      safeStorageSet("local", ANON_ID_STORAGE_KEY, fromSession);
      cachedAnonId = fromSession;
      return fromSession;
    }
    const next = generateAnonId();
    if (!safeStorageSet("local", ANON_ID_STORAGE_KEY, next)) {
      safeStorageSet("session", ANON_ID_STORAGE_KEY, next);
    }
    cachedAnonId = next;
    return next;
  }
  cachedAnonId = generateAnonId();
  return cachedAnonId;
}

function rotateAnonId(): string {
  const next = generateAnonId();
  cachedAnonId = next;
  if (typeof window !== "undefined") {
    if (!safeStorageSet("local", ANON_ID_STORAGE_KEY, next)) {
      safeStorageSet("session", ANON_ID_STORAGE_KEY, next);
    } else {
      safeStorageRemove("session", ANON_ID_STORAGE_KEY);
    }
  }
  return next;
}

/** Cookie-free session ID (UUIDv7) stored in sessionStorage with a 30-min rolling inactivity window. */
export function getOrCreateSessionId(nowMs = Date.now()): string {
  if (typeof window !== "undefined") {
    const storedId = safeStorageGet("session", SESSION_ID_STORAGE_KEY);
    const storedTsRaw = safeStorageGet("session", SESSION_TS_STORAGE_KEY);
    const storedTs = storedTsRaw ? Number(storedTsRaw) : Number.NaN;
    if (storedId && Number.isFinite(storedTs) && nowMs - storedTs < SESSION_INACTIVITY_MS) {
      safeStorageSet("session", SESSION_TS_STORAGE_KEY, String(nowMs));
      cachedSessionId = storedId;
      cachedSessionTs = nowMs;
      return storedId;
    }
    const next = generateUuidV7(nowMs);
    safeStorageSet("session", SESSION_ID_STORAGE_KEY, next);
    safeStorageSet("session", SESSION_TS_STORAGE_KEY, String(nowMs));
    cachedSessionId = next;
    cachedSessionTs = nowMs;
    return next;
  }

  if (cachedSessionId && nowMs - cachedSessionTs < SESSION_INACTIVITY_MS) {
    cachedSessionTs = nowMs;
    return cachedSessionId;
  }
  const next = generateUuidV7(nowMs);
  cachedSessionId = next;
  cachedSessionTs = nowMs;
  return next;
}

function rotateSessionId(nowMs = Date.now()): string {
  const next = generateUuidV7(nowMs);
  cachedSessionId = next;
  cachedSessionTs = nowMs;
  if (typeof window !== "undefined") {
    safeStorageSet("session", SESSION_ID_STORAGE_KEY, next);
    safeStorageSet("session", SESSION_TS_STORAGE_KEY, String(nowMs));
  }
  return next;
}

function sanitizeAnalyticsPath(rawPath: string | null | undefined): string {
  const cleaned = scrubPhiString(sanitizeRoutePath(rawPath));
  if (!cleaned) return "/";
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

function extractOriginAndHost(
  explicitOrigin: string | undefined,
  rawPathname: string | undefined,
): { origin: string; host: string } | null {
  const tryParse = (candidate: string | undefined): { origin: string; host: string } | null => {
    if (!candidate || !/^https?:\/\//i.test(candidate.trim())) return null;
    try {
      const u = new URL(candidate.trim());
      if (!u.host || u.origin === "null") return null;
      return { origin: u.origin, host: u.host };
    } catch {
      return null;
    }
  };

  const fromExplicit = tryParse(explicitOrigin);
  if (fromExplicit) return fromExplicit;

  if (typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null" && window.location.host) {
    return { origin: window.location.origin, host: window.location.host };
  }

  return tryParse(rawPathname);
}

function sanitizeReferrerInfo(rawReferrer: string | null | undefined): {
  $referring_domain: string;
  $referrer: string;
} {
  if (!rawReferrer?.trim()) {
    return { $referring_domain: "$direct", $referrer: "$direct" };
  }
  try {
    const u = new URL(rawReferrer.trim());
    if ((u.protocol === "http:" || u.protocol === "https:") && u.hostname) {
      return {
        $referring_domain: u.hostname.toLowerCase(),
        $referrer: u.origin,
      };
    }
  } catch {
    // ignore malformed referrer
  }
  return { $referring_domain: "$direct", $referrer: "$direct" };
}

function sendPostHogPayload(
  cfg: { key: string; host: string },
  payload: Record<string, unknown>,
  opts: { isPageLeave?: boolean } = {},
): void {
  const body = JSON.stringify(payload);
  const url = `${cfg.host}/capture/`;

  const sendBeaconFallback = () => {
    if (!opts.isPageLeave) return;
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      try {
        navigator.sendBeacon(url, new Blob([body], { type: "text/plain" }));
      } catch {
        // Analytics must never crash user flows
      }
    }
  };

  try {
    if (typeof fetch === "function") {
      void fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {
        sendBeaconFallback();
      });
      return;
    }
    sendBeaconFallback();
  } catch {
    sendBeaconFallback();
  }
}

/** Build a PHI-safe PostHog `$identify` payload (strictly pseudonymous UUID + role only). */
export function buildPostHogIdentifyPayload(
  userId: string,
  role: Role,
  anonId: string,
  opts: { apiKey?: string; sessionId?: string } = {},
): Record<string, unknown> {
  return {
    api_key: opts.apiKey ?? "",
    event: "$identify",
    distinct_id: userId,
    properties: {
      ...(anonId && anonId !== userId ? { $anon_distinct_id: anonId } : {}),
      $set: { role },
      $session_id: opts.sessionId ?? getOrCreateSessionId(),
      $lib: ANALYTICS_LIB,
      role,
      app: "nivar-web",
    },
    timestamp: new Date().toISOString(),
  };
}

/**
 * Identify the current session strictly by pseudonymous internal UUID + role (zero PII).
 * Emits a deduplicated PostHog `$identify` event once per session when switching from anonymous to signed-in.
 */
export function identifyAnalyticsUser(userId: string, role: Role): void {
  if (!userId) return;
  currentIdentity = { distinctId: userId, role };

  const storedIdentified =
    typeof window !== "undefined" ? safeStorageGet("session", IDENTIFIED_UID_STORAGE_KEY) : null;
  if (lastIdentifiedUserId === userId || storedIdentified === userId) {
    lastIdentifiedUserId = userId;
    return;
  }

  lastIdentifiedUserId = userId;
  if (typeof window !== "undefined") {
    safeStorageSet("session", IDENTIFIED_UID_STORAGE_KEY, userId);
  }

  const cfg = getPostHogConfig();
  if (!cfg) return;

  const anonId = getOrCreateAnonId();
  const payload = buildPostHogIdentifyPayload(userId, role, anonId, { apiKey: cfg.key });
  sendPostHogPayload(cfg, payload);
}

/** Clear analytics identity and rotate session + anonymous IDs on sign-out (safe for shared clinical kiosks). */
export function resetAnalyticsUser(): void {
  currentIdentity = null;
  lastIdentifiedUserId = null;
  if (typeof window !== "undefined") {
    safeStorageRemove("session", IDENTIFIED_UID_STORAGE_KEY);
  }
  rotateSessionId();
  rotateAnonId();
}

export interface PostHogPayloadOptions {
  distinctId?: string;
  role?: Role | "guest";
  pathname?: string;
  apiKey?: string;
  sessionId?: string;
  origin?: string;
  referrer?: string;
}

/** Build a PHI-scrubbed PostHog capture payload (pure helper, unit-testable). */
export function buildPostHogPayload(
  event: string,
  properties: Record<string, unknown> = {},
  opts: PostHogPayloadOptions = {},
): Record<string, unknown> {
  const safeProps = scrubPhiObject(properties);
  const rawPath = opts.pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  const path = sanitizeAnalyticsPath(rawPath);
  const originInfo = extractOriginAndHost(opts.origin, opts.pathname);
  const currentUrl = originInfo ? `${originInfo.origin}${path}` : path;
  const sessionId = opts.sessionId ?? getOrCreateSessionId();

  const referrerProps =
    opts.referrer !== undefined
      ? sanitizeReferrerInfo(opts.referrer)
      : typeof document !== "undefined"
        ? sanitizeReferrerInfo(document.referrer)
        : {};

  const viewportProps: Record<string, number> = {};
  if (typeof window !== "undefined") {
    if (Number.isFinite(window.innerWidth) && window.innerWidth > 0) {
      viewportProps.$viewport_width = window.innerWidth;
    }
    if (Number.isFinite(window.innerHeight) && window.innerHeight > 0) {
      viewportProps.$viewport_height = window.innerHeight;
    }
    if (window.screen && Number.isFinite(window.screen.width) && window.screen.width > 0) {
      viewportProps.$screen_width = window.screen.width;
    }
    if (window.screen && Number.isFinite(window.screen.height) && window.screen.height > 0) {
      viewportProps.$screen_height = window.screen.height;
    }
  }

  return {
    api_key: opts.apiKey ?? "",
    event: scrubPhiString(event),
    distinct_id: opts.distinctId ?? currentIdentity?.distinctId ?? getOrCreateAnonId(),
    properties: {
      ...safeProps,
      $current_url: currentUrl,
      ...(originInfo ? { $host: originInfo.host } : {}),
      $pathname: path,
      $session_id: sessionId,
      $lib: ANALYTICS_LIB,
      ...referrerProps,
      ...viewportProps,
      role: opts.role ?? currentIdentity?.role ?? "guest",
      clinical_route: isClinicalPhiRoute(path),
      app: "nivar-web",
    },
    timestamp: new Date().toISOString(),
  };
}

/** Fire-and-forget DPDP-safe product analytics event (no-op when NEXT_PUBLIC_POSTHOG_KEY unset). */
export function trackEvent(
  event: AnalyticsEventName,
  properties: Record<string, unknown> = {},
  opts: Omit<PostHogPayloadOptions, "apiKey"> = {},
): void {
  const cfg = getPostHogConfig();
  if (!cfg) return;
  const payload = buildPostHogPayload(event, properties, { ...opts, apiKey: cfg.key });
  sendPostHogPayload(cfg, payload);
}

/** Manual sanitized pageview tracker (strips UUIDs, booking codes, query params, and report share tokens). */
export function trackPageView(pathname: string): void {
  trackEvent("$pageview", { pathname: sanitizeAnalyticsPath(pathname) }, { pathname });
}

/** Manual sanitized pageleave tracker for PostHog Web Analytics bounce rate & time-on-page accuracy. */
export function trackPageLeave(pathname: string, durationMs?: number): void {
  const cfg = getPostHogConfig();
  if (!cfg) return;
  const safePath = sanitizeAnalyticsPath(pathname);
  const props: Record<string, unknown> = {
    pathname: safePath,
    ...(typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
      ? { duration_ms: Math.round(durationMs) }
      : {}),
  };
  const payload = buildPostHogPayload("$pageleave", props, { pathname, apiKey: cfg.key });
  sendPostHogPayload(cfg, payload, { isPageLeave: true });
}

// ---------------------------------------------------------------------------
// Society Health Camp PHI-free funnel helpers
// ---------------------------------------------------------------------------

export function trackCampPageViewed(props: {
  campSlug: string;
  source?: string | null;
  freeCbcRemaining?: number | null;
  isAuthenticated?: boolean;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_PAGE_VIEWED, {
    camp_slug: props.campSlug,
    source: props.source || "direct",
    free_cbc_remaining: props.freeCbcRemaining ?? null,
    is_authenticated: Boolean(props.isAuthenticated),
  });
}

export function trackCampConsultChoice(props: { campSlug: string; wantsConsult: boolean }): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_CONSULT_CHOICE_SELECTED, {
    camp_slug: props.campSlug,
    wants_pre_test_consult: props.wantsConsult,
  });
}

export function trackCampAddonToggled(props: {
  campSlug: string;
  itemCode: string;
  itemType: string;
  selected: boolean;
  priceInr: number;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_ADDON_TOGGLED, {
    camp_slug: props.campSlug,
    item_code: props.itemCode,
    item_type: props.itemType,
    selected: props.selected,
    price_inr: props.priceInr,
  });
}

export function trackCampSlotSelected(props: {
  campSlug: string;
  slotLabel: string;
  spotsRemaining: number;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_SLOT_SELECTED, {
    camp_slug: props.campSlug,
    slot_label: props.slotLabel,
    spots_remaining: props.spotsRemaining,
  });
}

export function trackCampRegistrationConfirmed(props: {
  campSlug: string;
  wantsConsult: boolean;
  freeCbcClaimed: boolean;
  addonCount: number;
  totalInr: number;
  source?: string | null;
  waitlistOptIn?: boolean;
}): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_REGISTRATION_CONFIRMED, {
    camp_slug: props.campSlug,
    wants_pre_test_consult: props.wantsConsult,
    free_cbc_claimed: props.freeCbcClaimed,
    addon_count: props.addonCount,
    total_inr: props.totalInr,
    source: props.source || "direct",
    home_visit_waitlist_opt_in: Boolean(props.waitlistOptIn),
  });
}

export function trackCampPassViewed(props: { campSlug: string; status: string }): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_PASS_VIEWED, {
    camp_slug: props.campSlug,
    status: props.status,
  });
}

export function trackCampReportViewed(props: { campSlug: string; action: "view" | "download" }): void {
  trackEvent(ANALYTICS_EVENTS.CAMP_REPORT_VIEWED, {
    camp_slug: props.campSlug,
    action: props.action,
  });
}

export function trackHomeVisitWaitlistJoined(props: {
  surface: string;
  campSlug?: string | null;
  interestCount?: number;
}): void {
  trackEvent(ANALYTICS_EVENTS.HOME_VISIT_WAITLIST_JOINED, {
    surface: props.surface,
    camp_slug: props.campSlug ?? null,
    interest_count: props.interestCount ?? 0,
  });
}

/** Build a PHI-scrubbed Sentry envelope string (pure helper, unit-testable). */
export function buildSentryEnvelope(
  error: unknown,
  dsn: ParsedSentryDsn,
  context: { pathname?: string; role?: Role | "guest"; userId?: string; tags?: Record<string, string>; extra?: Record<string, unknown> } = {},
): string {
  const errObj = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Unknown error");
  const eventId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(16)}${"0".repeat(20)}`.slice(0, 32);

  const safePath = sanitizeRoutePath(context.pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/"));
  const header = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn: `https://${dsn.publicKey}@${dsn.host}/${dsn.projectId}`,
  });
  const itemHeader = JSON.stringify({ type: "event" });
  const eventBody = JSON.stringify({
    event_id: eventId,
    timestamp: Date.now() / 1000,
    level: "error",
    platform: "javascript",
    environment: process.env.NODE_ENV || "development",
    user: context.userId || currentIdentity?.distinctId
      ? { id: context.userId ?? currentIdentity?.distinctId, segment: context.role ?? currentIdentity?.role ?? "guest" }
      : undefined,
    tags: scrubPhiObject({
      route: safePath,
      role: context.role ?? currentIdentity?.role ?? "guest",
      ...(context.tags ?? {}),
    }),
    extra: context.extra ? scrubPhiObject(context.extra) : undefined,
    exception: {
      values: [
        {
          type: scrubPhiString(errObj.name || "Error"),
          value: scrubPhiString(errObj.message || "Unexpected error"),
          stacktrace: errObj.stack
            ? {
                frames: errObj.stack
                  .split("\n")
                  .slice(1, 12)
                  .map((line) => ({ filename: scrubPhiString(line.trim()).slice(0, 200) })),
              }
            : undefined,
        },
      ],
    },
  });

  return `${header}\n${itemHeader}\n${eventBody}`;
}

/** Fire-and-forget DPDP-safe Sentry error reporter (no-op when NEXT_PUBLIC_SENTRY_DSN unset). */
export function captureClientError(
  error: unknown,
  context: { pathname?: string; role?: Role | "guest"; userId?: string; tags?: Record<string, string>; extra?: Record<string, unknown> } = {},
): void {
  const parsed = parseSentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
  if (!parsed) return;
  try {
    const envelope = buildSentryEnvelope(error, parsed, context);
    void fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=nivar-web/2.0`,
      },
      body: envelope,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Error reporting must never crash user flows
  }
}
