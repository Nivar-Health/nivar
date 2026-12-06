// Runs in the browser before the app becomes interactive (Next.js client instrumentation).
import { applyReplayPrivacy, initPostHog } from "@/lib/posthog-client";

try {
  initPostHog();
} catch {
  // Analytics must never break the app.
}

/** Pause session replay as soon as a navigation to a clinical or report screen begins. */
export function onRouterTransitionStart(url: string): void {
  try {
    applyReplayPrivacy(new URL(url, window.location.href).pathname, "start");
  } catch {
    // ignore malformed URLs
  }
}
