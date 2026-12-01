"use client";

import type { RouteEtaResult } from "@/lib/maps";
import type { LatLng } from "./geo";

/**
 * Fetches a real road-snapped two-wheeler route polyline from `/api/maps/eta`
 * (backed by Google Routes API v2 with 90s server cache). Returns `null` cleanly
 * on timeout, abort, or fallback (<= 2 points) so callers fall back seamlessly.
 */
export async function fetchRoadRoute(
  from: LatLng,
  to: LatLng,
  signal?: AbortSignal,
): Promise<LatLng[] | null> {
  if (!Number.isFinite(from.lat) || !Number.isFinite(from.lng) || !Number.isFinite(to.lat) || !Number.isFinite(to.lng)) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      return null;
    }
    signal.addEventListener("abort", onParentAbort, { once: true });
  }

  try {
    const params = new URLSearchParams({
      fromLat: String(from.lat),
      fromLng: String(from.lng),
      toLat: String(to.lat),
      toLng: String(to.lng),
      mode: "two_wheeler",
    });
    const res = await fetch(`/api/maps/eta?${params.toString()}`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as RouteEtaResult;
    const poly = Array.isArray(data.polyline)
      ? data.polyline.filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
      : [];
    return poly.length >= 3 ? poly : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }
}
