// PostHog browser SDK: product analytics, web analytics, session replay, heatmaps, dead clicks,
// web vitals and exception capture. Started once from `src/instrumentation-client.ts`.
// The privacy rules live in `analytics-privacy.ts`; this file only wires them into the SDK.
import posthog from "posthog-js";
import {
  REPLAY_BLOCK_SELECTOR,
  analyticsEnvironment,
  isReplayBlockedRoute,
  maskReplayAttribute,
  maskReplayNetworkRequest,
  maskReplayText,
  sanitizePostHogEvent,
  type AnalyticsEnvironment,
} from "@/lib/analytics-privacy";
import { SITE } from "@/lib/site-facts";

/** Same-origin path that `next.config.ts` rewrites to PostHog, so ad blockers don't drop events or replays. */
export const POSTHOG_PROXY_PATH = "/ingest";

const LEGACY_STORAGE_KEYS: Array<["local" | "session", string]> = [
  ["local", "nivar:anon-id"],
  ["session", "nivar:ph-session-id"],
  ["session", "nivar:ph-session-ts"],
  ["session", "nivar:ph-identified-uid"],
];

let ready = false;
let environment: AnalyticsEnvironment = "production";
/** True while replay is off because the current screen must never be recorded. */
let replayPausedForPrivacy = false;

function productionHosts(): string[] {
  try {
    const host = new URL(SITE.url).hostname;
    const bare = host.replace(/^www\./, "");
    return [host, bare, `www.${bare}`];
  } catch {
    return [];
  }
}

function posthogUiHost(): string {
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://eu.i.posthog.com";
  return /\/\/us\./i.test(host) ? "https://us.posthog.com" : "https://eu.posthog.com";
}

/** The old hand-rolled client kept its own IDs; the SDK replaces them. */
function clearLegacyStorage(): void {
  for (const [kind, key] of LEGACY_STORAGE_KEYS) {
    try {
      (kind === "local" ? window.localStorage : window.sessionStorage).removeItem(key);
    } catch {
      // storage can be unavailable (private mode); nothing to clear then
    }
  }
}

function baseSuperProperties(role: string = "guest") {
  return { app: "nivar-web", environment, role };
}

/**
 * Starts PostHog when `NEXT_PUBLIC_POSTHOG_KEY` is set. Only the production domain sends data;
 * set `NEXT_PUBLIC_POSTHOG_ALLOW_NON_PRODUCTION=true` to test from localhost or a preview build
 * (those events carry `environment` so they can be filtered out).
 */
export function initPostHog(): void {
  if (ready || typeof window === "undefined") return;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!key) return;

  environment = analyticsEnvironment(window.location.hostname, productionHosts());
  if (environment !== "production" && process.env.NEXT_PUBLIC_POSTHOG_ALLOW_NON_PRODUCTION !== "true") return;

  clearLegacyStorage();
  replayPausedForPrivacy = isReplayBlockedRoute(window.location.pathname);

  posthog.init(key, {
    api_host: POSTHOG_PROXY_PATH,
    ui_host: posthogUiHost(),
    defaults: "2026-08-29",
    person_profiles: "identified_only",
    capture_pageview: "history_change",
    capture_pageleave: true,
    autocapture: { capture_copied_text: false },
    capture_dead_clicks: true,
    capture_heatmaps: true,
    capture_exceptions: true,
    capture_performance: { web_vitals: true },
    mask_personal_data_properties: true,
    custom_personal_data_properties: ["phone", "mobile", "email", "name", "token", "code", "otp", "patient", "q"],
    disable_capture_url_hashes: true,
    // No feature flags are used yet: keep /flags for replay config only, without evaluating flags.
    advanced_disable_feature_flags: true,
    before_send: (event) => sanitizePostHogEvent(event),
    disable_session_recording: replayPausedForPrivacy,
    // Console output can include patient data from failed requests; keep it out of replays.
    enable_recording_console_log: false,
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "*",
      maskTextFn: maskReplayText,
      maskAttributeFn: maskReplayAttribute,
      blockSelector: REPLAY_BLOCK_SELECTOR,
      maskCapturedNetworkRequestFn: maskReplayNetworkRequest,
      recordHeaders: false,
      recordBody: false,
    },
  });
  posthog.register(baseSuperProperties());
  ready = true;
}

/** True once PostHog has started on this page. */
export function isPostHogReady(): boolean {
  return ready;
}

/**
 * Stops replay before a screen that must never be recorded, and resumes it after leaving one.
 * Called when a navigation starts (stop early) and after each route change (resume).
 */
export function applyReplayPrivacy(pathname: string, phase: "start" | "settled" = "settled"): void {
  if (!ready) return;
  const blocked = isReplayBlockedRoute(pathname);
  if (blocked && !replayPausedForPrivacy) {
    replayPausedForPrivacy = true;
    posthog.stopSessionRecording();
  } else if (!blocked && replayPausedForPrivacy && phase === "settled") {
    replayPausedForPrivacy = false;
    // Without an override this still honours the project's sampling and trigger settings.
    posthog.startSessionRecording();
  }
}

export function posthogCapture(event: string, properties: Record<string, unknown>): void {
  if (!ready) return;
  posthog.capture(event, properties);
}

/** Links this browser to the signed-in account by its internal UUID only, with the role as the one person property. */
export function posthogIdentify(userId: string, role: string): void {
  if (!ready) return;
  if (posthog.get_distinct_id() !== userId) {
    posthog.identify(userId, { role });
  } else {
    posthog.setPersonProperties({ role });
  }
  posthog.register(baseSuperProperties(role));
}

/** New anonymous ID and a new session on sign-out, so two people on a shared device never merge. */
export function posthogReset(): void {
  if (!ready) return;
  posthog.reset();
  posthog.register(baseSuperProperties());
}
