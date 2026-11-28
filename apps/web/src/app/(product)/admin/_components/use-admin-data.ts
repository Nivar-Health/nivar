"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useOnReconnect, useSocketEvent } from "@/lib/socket";
import type { AdminStats, Booking, ClinicalAlert, Lead, StaffMember } from "@/lib/types";

interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  /** When the data last arrived (ms since epoch), for "Updated just now". */
  fetchedAt: number | null;
  reload: () => void;
}

export interface LiveResourceOptions {
  debounceMs?: number;
  events?: Array<"booking:updated" | "lead:updated" | "alert:created">;
}

/**
 * GET a JSON resource and keep it fresh: re-fetches (debounced) on realtime events,
 * on tab visibility regain, and after reconnects.
 */
export function useAdminResource<T>(
  path: string | null,
  liveDebounceOrOpts?: number | LiveResourceOptions,
): Resource<T> {
  const opts: LiveResourceOptions =
    typeof liveDebounceOrOpts === "number"
      ? { debounceMs: liveDebounceOrOpts, events: ["booking:updated"] }
      : (liveDebounceOrOpts ?? {});
  const debounceMs = opts.debounceMs;
  const listenBooking = debounceMs !== undefined && (opts.events ?? ["booking:updated"]).includes("booking:updated");
  const listenLead = debounceMs !== undefined && (opts.events ?? []).includes("lead:updated");
  const listenAlert = debounceMs !== undefined && (opts.events ?? []).includes("alert:created");

  const [state, setState] = useState<{
    path: string | null;
    data: T | null;
    error: string | null;
    fetchedAt: number | null;
  }>({
    path: null,
    data: null,
    error: null,
    fetchedAt: null,
  });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api
      .get<T>(path, { signal: controller.signal })
      .then((data) => setState({ path, data, error: null, fetchedAt: Date.now() }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState((prev) => ({
          path,
          data: prev.path === path ? prev.data : null,
          error: errorMessage(err, "Couldn't load this data."),
          fetchedAt: prev.path === path ? prev.fetchedAt : null,
        }));
      });
    return () => controller.abort();
  }, [path, nonce]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleReload = useCallback(() => {
    if (debounceMs === undefined) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(reload, debounceMs);
  }, [debounceMs, reload]);

  useSocketEvent("booking:updated", () => {
    if (listenBooking) scheduleReload();
  });
  useSocketEvent("lead:updated", () => {
    if (listenLead) scheduleReload();
  });
  useSocketEvent("alert:created", () => {
    if (listenAlert) scheduleReload();
  });

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && path) reload();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [path, reload]);

  useOnReconnect(reload);

  const current = state.path === path ? state : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: Boolean(path) && !current,
    fetchedAt: current?.fetchedAt ?? null,
    reload,
  };
}

export function useAdminStats() {
  return useAdminResource<AdminStats>("/admin/stats", {
    debounceMs: 500,
    events: ["booking:updated", "lead:updated", "alert:created"],
  });
}

export function useStaff(role: "nurse" | "doctor" | "admin" | null, live = true) {
  const res = useAdminResource<{ staff: StaffMember[] }>(
    role ? `/admin/staff?role=${role}` : "/admin/staff",
    live ? 800 : undefined,
  );
  return { ...res, staff: res.data?.staff ?? null };
}

export type BookingChange = (next: Booking, prev: Booking | undefined) => void;

function mergePopulatedBooking(next: Booking, prev: Booking | undefined): Booking {
  const merged: Booking = { ...next };
  for (const key of ["customer", "nurse", "doctor"] as const) {
    const incoming = next[key];
    const existing = prev?.[key];
    if (typeof incoming === "string" && existing && typeof existing === "object" && existing.id === incoming) {
      (merged as unknown as Record<string, unknown>)[key] = existing;
    }
  }
  return merged;
}

/**
 * Active or scoped admin bookings feed, upserted live from `booking:updated` and `alert:created`.
 * Defaults to `?scope=active&limit=100` to avoid pulling unbounded history on Dashboard / Fleet Map.
 */
export function useAdminBookings(
  onChange?: BookingChange,
  query = "?scope=active&limit=100",
) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const known = useRef(new Map<string, Booking>());
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(() => new Set());
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<{ bookings: Booking[] }>(`/bookings${query}`, { signal: controller.signal })
      .then(({ bookings }) => {
        known.current = new Map(bookings.map((b) => [b.id, b]));
        setBookings(bookings);
        setError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(err, "Couldn't load bookings."));
      });
    return () => controller.abort();
  }, [nonce, query]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const flash = useCallback((id: string) => {
    setFlashing((f) => new Set(f).add(id));
    setTimeout(() => {
      setFlashing((f) => {
        const copy = new Set(f);
        copy.delete(id);
        return copy;
      });
    }, 2200);
  }, []);

  useSocketEvent<{ booking: Booking }>("booking:updated", (payload) => {
    const next = payload?.booking;
    if (!next?.id) return;
    const prev = known.current.get(next.id);
    const merged = mergePopulatedBooking(next, prev);
    known.current.set(next.id, merged);
    setBookings((list) => {
      if (!list) return list;
      const idx = list.findIndex((b) => b.id === next.id);
      if (idx === -1) return [merged, ...list];
      const copy = list.slice();
      copy[idx] = merged;
      return copy;
    });
    flash(next.id);
    onChangeRef.current?.(merged, prev);
  });

  useSocketEvent<{ alert: ClinicalAlert }>("alert:created", (payload) => {
    const alert = payload?.alert;
    if (!alert?.bookingId) return;
    flash(alert.bookingId);
    reload();
  });

  useOnReconnect(reload);

  return { bookings, error, loading: bookings === null && !error, reload, flashing };
}

export interface PaginatedBookingsResult {
  bookings: Booking[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Server-side paginated bookings table hook (`GET /api/bookings?...`),
 * syncing live updates via `booking:updated` and `alert:created`.
 */
export function useAdminBookingsPage(queryString: string) {
  const path = `/bookings${queryString}`;
  const [state, setState] = useState<{
    path: string | null;
    data: PaginatedBookingsResult | null;
    error: string | null;
  }>({ path: null, data: null, error: null });
  const [nonce, setNonce] = useState(0);
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(() => new Set());
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<PaginatedBookingsResult>(path, { signal: controller.signal })
      .then((data) => setState({ path, data, error: null }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState((prev) => ({
          path,
          data: prev.path === path ? prev.data : null,
          error: errorMessage(err, "Couldn't load bookings."),
        }));
      });
    return () => controller.abort();
  }, [path, nonce]);

  const scheduleReload = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(reload, 450);
  }, [reload]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useSocketEvent<{ booking: Booking }>("booking:updated", (payload) => {
    const next = payload?.booking;
    if (!next?.id) return;
    setState((prev) => {
      if (!prev.data) return prev;
      const idx = prev.data.bookings.findIndex((b) => b.id === next.id);
      if (idx === -1) return prev;
      const copy = prev.data.bookings.slice();
      copy[idx] = mergePopulatedBooking(next, copy[idx]);
      return { ...prev, data: { ...prev.data, bookings: copy } };
    });
    setFlashing((f) => new Set(f).add(next.id));
    setTimeout(() => {
      setFlashing((f) => {
        const copy = new Set(f);
        copy.delete(next.id);
        return copy;
      });
    }, 2200);
    scheduleReload();
  });

  useSocketEvent<{ alert: ClinicalAlert }>("alert:created", () => {
    scheduleReload();
  });

  useOnReconnect(reload);

  const current = state.path === path ? state : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    loading: !current,
    reload,
    flashing,
  };
}

export interface PaginatedLeadsResult {
  leads: Lead[];
  total: number;
  page: number;
  limit: number;
}

/** Realtime-powered paginated leads hook subscribing to `lead:updated` (replaces 60s polling). */
export function useAdminLeadsPage(queryString: string, onLeadEvent?: (lead: Lead) => void) {
  const path = `/admin/leads${queryString}`;
  const res = useAdminResource<PaginatedLeadsResult>(path, {
    debounceMs: 300,
    events: ["lead:updated"],
  });
  const onEventRef = useRef(onLeadEvent);
  useEffect(() => {
    onEventRef.current = onLeadEvent;
  });
  useSocketEvent<{ lead: Lead }>("lead:updated", (payload) => {
    if (payload?.lead) onEventRef.current?.(payload.lead);
  });
  return res;
}

/** A clock that re-renders every `ms` for relative timestamps. */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
