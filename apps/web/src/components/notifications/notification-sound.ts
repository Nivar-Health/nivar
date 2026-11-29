"use client";

import type { NotificationPriority } from "@/lib/types";

export const SOUND_STORAGE_KEY = "nivar.notif-sound";
export const PUSH_STORAGE_KEY = "nivar.notif-push";

type Listener = () => void;
const prefListeners = new Set<Listener>();

function emitPrefChange() {
  prefListeners.forEach((l) => l());
}

export function subscribeNotificationPrefs(listener: Listener): () => void {
  prefListeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      prefListeners.delete(listener);
    };
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === SOUND_STORAGE_KEY || e.key === PUSH_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    prefListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function readSoundEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
    return raw === "true" || raw === "1";
  } catch {
    return false;
  }
}

export function writeSoundEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Private browsing modes may reject storage writes.
  }
  emitPrefChange();
}

export function readPushOptIn(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(PUSH_STORAGE_KEY);
    return raw === "true" || raw === "1";
  } catch {
    return false;
  }
}

export function writePushOptIn(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PUSH_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage failures.
  }
  emitPrefChange();
}

export type BrowserPushPermission = "unsupported" | "default" | "granted" | "denied";

export function readBrowserPushPermission(): BrowserPushPermission {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

export function notifyBrowserPushPermissionChange(): void {
  emitPrefChange();
}

// ---------------------------------------------------------------------------
// Subtle WebAudio Chime (zero external audio files, clinical anti-fatigue tone)
// ---------------------------------------------------------------------------

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  peakGain: number,
  type: OscillatorType = "sine",
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, startAt);

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.02);
}

/** Plays a subtle clinical chime using WebAudio. Safe no-op if autoplay is blocked. */
export function playNotificationChime(priority: NotificationPriority = "action"): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime + 0.01;
    if (priority === "stat") {
      // Crisp two-step urgent tone (A5 -> D6), audible without startling patients.
      scheduleTone(ctx, 880, now, 0.16, 0.075, "triangle");
      scheduleTone(ctx, 1174.66, now + 0.15, 0.24, 0.08, "triangle");
    } else if (priority === "action") {
      // Calm Nivar harmonic fifth (D5 -> A5).
      scheduleTone(ctx, 587.33, now, 0.13, 0.05, "sine");
      scheduleTone(ctx, 880, now + 0.11, 0.2, 0.05, "sine");
    } else {
      // Soft single confirmation note (E5).
      scheduleTone(ctx, 659.25, now, 0.16, 0.04, "sine");
    }
  } catch {
    // Ignore audio context restrictions.
  }
}

// ---------------------------------------------------------------------------
// Cross-instance deduplication (StaffShell mounts desktop + mobile bells)
// ---------------------------------------------------------------------------

const processedRealtimeIds = new Set<string>();

/** Returns true the first time a notification id is seen across all mounted bells. */
export function claimRealtimeAlertId(id: string): boolean {
  if (!id || processedRealtimeIds.has(id)) return false;
  processedRealtimeIds.add(id);
  if (processedRealtimeIds.size > 120) {
    const first = processedRealtimeIds.values().next().value;
    if (first) processedRealtimeIds.delete(first);
  }
  return true;
}

type SyncListener = (originId: string) => void;
const syncListeners = new Set<SyncListener>();

export function subscribeNotificationSync(originId: string, listener: Listener): () => void {
  const wrapped: SyncListener = (sender) => {
    if (sender !== originId) listener();
  };
  syncListeners.add(wrapped);
  return () => {
    syncListeners.delete(wrapped);
  };
}

export function broadcastNotificationSync(originId: string): void {
  syncListeners.forEach((l) => l(originId));
}
