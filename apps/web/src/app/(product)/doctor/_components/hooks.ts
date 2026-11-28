"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";
import type { EcgChunk, Feed, StethChunk } from "@/lib/device-sim";
import { api, errorMessage } from "@/lib/api";
import { useDeviceStream, useOnReconnect, useSocketEvent } from "@/lib/socket";
import type { Booking, BookingRemovedEvent, BookingStatus, ClinicalAlert } from "@/lib/types";

// ---------------------------------------------------------------------------
// Live device feed
// ---------------------------------------------------------------------------

/** How long without a chunk before a device counts as silent. */
const SILENCE_MS = 2500;

type ChunkOf<K extends "ecg" | "steth"> = K extends "ecg" ? EcgChunk : StethChunk;

export interface LiveFeed<C> {
  /** Stable multicast feed for <EcgMonitor>/<StethMonitor>. */
  feed: Feed<C>;
  /** True while chunks are arriving. */
  live: boolean;
  /** Latest heart rate reported by the device, while live. */
  heartRate: number | null;
}

/**
 * Turns the booking room's `device:ecg` / `device:steth` events into a stable,
 * memoized feed and tracks whether the device is currently streaming.
 */
export function useLiveFeed<K extends "ecg" | "steth">(
  bookingId: string | null | undefined,
  kind: K,
): LiveFeed<ChunkOf<K>> {
  const subs = useRef(new Set<(c: ChunkOf<K>) => void>());
  const [feed] = useState<Feed<ChunkOf<K>>>(() => (cb: (c: ChunkOf<K>) => void) => {
    subs.current.add(cb);
    return () => {
      subs.current.delete(cb);
    };
  });
  const [live, setLive] = useState(false);
  const [heartRate, setHeartRate] = useState<number | null>(null);
  const silenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useDeviceStream(bookingId, kind, (chunk) => {
    const c = chunk as unknown as ChunkOf<K>;
    subs.current.forEach((s) => s(c));
    setLive(true);
    if (Number.isFinite(chunk.heartRate) && chunk.heartRate > 0) {
      const hr = Math.round(chunk.heartRate);
      setHeartRate((prev) => (prev === hr ? prev : hr));
    }
    if (silenceTimer.current) clearTimeout(silenceTimer.current);
    silenceTimer.current = setTimeout(() => {
      setLive(false);
      setHeartRate(null);
    }, SILENCE_MS);
  });

  useEffect(
    () => () => {
      if (silenceTimer.current) clearTimeout(silenceTimer.current);
    },
    [],
  );

  return { feed, live, heartRate: live ? heartRate : null };
}

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------

/** Current time, re-rendering every `intervalMs` while `enabled`. */
export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled]);
  return now;
}

/** "04:07" or "1:02:09" */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Time of the most recent timeline entry for `status`, as epoch ms. */
export function statusAt(booking: Booking, status: BookingStatus): number | null {
  for (let i = booking.timeline.length - 1; i >= 0; i--) {
    const entry = booking.timeline[i];
    if (entry.status === status) {
      const t = new Date(entry.at).getTime();
      return Number.isFinite(t) ? t : null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4-Lane Doctor Triage Queue (`GET /api/doctor/queue` + Realtime)
// ---------------------------------------------------------------------------

export type QueueBooking = Booking & { waitSec: number };

export interface DoctorQueueSummary {
  statCount: number;
  liveWaitingCount: number;
  preWarmCount: number;
  reportingCount: number;
  completedToday: number;
}

export interface DoctorQueueResponse {
  lane0Stat: QueueBooking[];
  lane1LiveWaiting: QueueBooking[];
  lane2PreWarm: QueueBooking[];
  lane3AsyncSignoff: QueueBooking[];
  summary: DoctorQueueSummary;
}

export interface DoctorQueueState extends DoctorQueueResponse {
  completed: Booking[];
  fetchedAt: number;
  loading: boolean;
  error: string | null;
  reload: () => void;
  justWentLive: Set<string>;
}

const EMPTY_QUEUE: DoctorQueueResponse = {
  lane0Stat: [],
  lane1LiveWaiting: [],
  lane2PreWarm: [],
  lane3AsyncSignoff: [],
  summary: { statCount: 0, liveWaitingCount: 0, preWarmCount: 0, reportingCount: 0, completedToday: 0 },
};

const LIVE: BookingStatus[] = ["testing", "consult"];

/**
 * 4-Lane prioritized clinical triage queue powered by `GET /api/doctor/queue` + completed history.
 * Subscribes to `booking:updated`, `booking:removed` (Bug #9 fix), and `alert:created`.
 */
export function useDoctorQueue(opts: { includeCompleted?: boolean } = {}): DoctorQueueState {
  const { includeCompleted = true } = opts;
  const [queue, setQueue] = useState<DoctorQueueResponse>(EMPTY_QUEUE);
  const [completed, setCompleted] = useState<Booking[]>([]);
  const [fetchedAt, setFetchedAt] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [justWentLive, setJustWentLive] = useState<Set<string>>(() => new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const reloadDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const scheduleReload = useCallback(() => {
    if (reloadDebounce.current) clearTimeout(reloadDebounce.current);
    reloadDebounce.current = setTimeout(() => {
      reloadDebounce.current = null;
      reload();
    }, 350);
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    const queueReq = api.get<DoctorQueueResponse>("/doctor/queue", { signal: controller.signal });
    const doneReq = includeCompleted
      ? api.get<{ bookings: Booking[] }>("/bookings?status=completed", { signal: controller.signal })
      : Promise.resolve({ bookings: [] as Booking[] });

    Promise.all([queueReq, doneReq])
      .then(([q, d]) => {
        setQueue(q);
        if (includeCompleted) {
          const sorted = [...d.bookings].sort(
            (a, b) => (statusAt(b, "completed") ?? 0) - (statusAt(a, "completed") ?? 0),
          );
          setCompleted(sorted);
        }
        setFetchedAt(Date.now());
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(err, "Couldn't load your triage queue."));
        setLoading(false);
      });

    return () => controller.abort();
  }, [nonce, includeCompleted]);

  useOnReconnect(reload);

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((t) => clearTimeout(t));
      if (reloadDebounce.current) clearTimeout(reloadDebounce.current);
    };
  }, []);

  const highlight = useCallback((id: string) => {
    setJustWentLive((prev) => new Set(prev).add(id));
    const existing = timers.current.get(id);
    if (existing) clearTimeout(existing);
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id);
        setJustWentLive((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 6000),
    );
  }, []);

  // Reassignment / removal immediately drops the booking from every lane (fixes Bug #9)
  useSocketEvent<BookingRemovedEvent>("booking:removed", (payload) => {
    const removedId = payload?.bookingId;
    if (!removedId) return;
    setQueue((prev) => {
      const drop = (arr: QueueBooking[]) => arr.filter((b) => b.id !== removedId);
      const lane0Stat = drop(prev.lane0Stat);
      const lane1LiveWaiting = drop(prev.lane1LiveWaiting);
      const lane2PreWarm = drop(prev.lane2PreWarm);
      const lane3AsyncSignoff = drop(prev.lane3AsyncSignoff);
      return {
        lane0Stat,
        lane1LiveWaiting,
        lane2PreWarm,
        lane3AsyncSignoff,
        summary: {
          ...prev.summary,
          statCount: lane0Stat.length,
          liveWaitingCount: lane1LiveWaiting.length,
          preWarmCount: lane2PreWarm.length,
          reportingCount: lane3AsyncSignoff.length,
        },
      };
    });
    setCompleted((prev) => prev.filter((b) => b.id !== removedId));
    if (payload.code) {
      toast.info(`Visit ${payload.code} reassigned`, {
        description: payload.reason || "Removed from your active queue.",
      });
    }
  });

  useSocketEvent<{ booking: Booking }>("booking:updated", (payload) => {
    const next = payload?.booking;
    if (!next?.id) return;
    if (LIVE.includes(next.status)) highlight(next.id);
    scheduleReload();
  });

  useSocketEvent<{ alert: ClinicalAlert }>("alert:created", (payload) => {
    const alert = payload?.alert;
    if (!alert) return;
    if (alert.severity === "critical") {
      toast.error("STAT Red-Flag Clinical Alert", {
        description: alert.message,
        duration: 12_000,
      });
    }
    scheduleReload();
  });

  return {
    ...queue,
    completed,
    fetchedAt,
    loading,
    error,
    reload,
    justWentLive,
  };
}

// ---------------------------------------------------------------------------
// Legacy compatibility hook (also fixed for Bug #9)
// ---------------------------------------------------------------------------

export interface DoctorBookings {
  bookings: Booking[];
  loading: boolean;
  error: string | null;
  reload: () => void;
  justWentLive: Set<string>;
}

export function useDoctorBookings(): DoctorBookings {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [justWentLive, setJustWentLive] = useState<Set<string>>(() => new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<{ bookings: Booking[] }>("/bookings", { signal: controller.signal })
      .then(({ bookings: rows }) => {
        setBookings(rows);
        setError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(err, "Couldn't load your consults."));
        setLoading(false);
      });
    return () => controller.abort();
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useOnReconnect(reload);

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  const highlight = useCallback((id: string) => {
    setJustWentLive((prev) => new Set(prev).add(id));
    const existing = timers.current.get(id);
    if (existing) clearTimeout(existing);
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id);
        setJustWentLive((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 6000),
    );
  }, []);

  useSocketEvent<BookingRemovedEvent>("booking:removed", (payload) => {
    if (!payload?.bookingId) return;
    setBookings((prev) => prev.filter((b) => b.id !== payload.bookingId));
  });

  useSocketEvent<{ booking: Booking }>("booking:updated", (payload) => {
    const next = payload?.booking;
    if (!next?.id) return;
    setBookings((prev) => {
      const idx = prev.findIndex((b) => b.id === next.id);
      if (idx === -1) {
        if (LIVE.includes(next.status)) highlight(next.id);
        return [...prev, next];
      }
      const existingBooking = prev[idx];
      if (LIVE.includes(next.status) && existingBooking.status !== next.status) highlight(next.id);
      const merged: Booking = { ...next };
      for (const key of ["customer", "nurse", "doctor"] as const) {
        const incoming = next[key];
        const existing = existingBooking[key];
        if (typeof incoming === "string" && existing && typeof existing === "object" && existing.id === incoming) {
          (merged as unknown as Record<string, unknown>)[key] = existing;
        }
      }
      const copy = prev.slice();
      copy[idx] = merged;
      return copy;
    });
  });

  return { bookings, loading, error, reload, justWentLive };
}

// ---------------------------------------------------------------------------
// Clinical Keyboard Shortcuts (disabled inside inputs except Cmd/Ctrl & Alt combos)
// ---------------------------------------------------------------------------

export interface ClinicalHotkeyHandlers {
  onHelp?: () => void;
  onTab?: (index: 1 | 2 | 3) => void;
  onFocusAlert?: () => void;
  onSaveDraft?: () => void;
  onOpenPublishPreview?: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function useClinicalHotkeys(handlers: ClinicalHotkeyHandlers): void {
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const editable = isEditableElement(e.target);

    // Cmd/Ctrl + S -> force server draft save (always active)
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      handlers.onSaveDraft?.();
      return;
    }

    // Cmd/Ctrl + Enter -> open Sign & Publish Preview Modal (never silent publish!)
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === "Enter") {
      e.preventDefault();
      handlers.onOpenPublishPreview?.();
      return;
    }

    // Alt + 1/2/3 -> switch clinical tabs; Alt + A -> focus active red-flag alert
    if (e.altKey && !e.metaKey && !e.ctrlKey) {
      if (e.code === "Digit1" || e.key === "1") {
        e.preventDefault();
        handlers.onTab?.(1);
        return;
      }
      if (e.code === "Digit2" || e.key === "2") {
        e.preventDefault();
        handlers.onTab?.(2);
        return;
      }
      if (e.code === "Digit3" || e.key === "3") {
        e.preventDefault();
        handlers.onTab?.(3);
        return;
      }
      if (e.code === "KeyA" || e.key.toLowerCase() === "a") {
        e.preventDefault();
        handlers.onFocusAlert?.();
        return;
      }
    }

    // Non-modifier keys disabled while typing in inputs/textareas
    if (editable) return;

    // Shift + ? -> toggle keyboard shortcuts cheatsheet
    if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      handlers.onHelp?.();
    }
  });

  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
