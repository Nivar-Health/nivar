import "server-only";
import {
  encodeDigipin,
  fallbackBengaluruSuggestions,
  fallbackRouteEta,
  type GeocodeResult,
  type PlaceSuggestion,
  type RouteEtaResult,
  type TravelMode,
} from "@/lib/maps";
import type { GeoPoint } from "@/lib/types";
import { HSR_CENTER } from "@/lib/zones";

// Cached Server-Side Maps Proxy Adapter (#15A).
// Priority: Google Maps Platform (India INR tier: Places New + Routes TWO_WHEELER TRAFFIC_AWARE)
// -> optional Mappls -> deterministic Bengaluru/HSR + India Post DIGIPIN fallback.

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE = 400;
const autocompleteCache = new Map<string, CacheEntry<PlaceSuggestion[]>>();
const etaCache = new Map<string, CacheEntry<RouteEtaResult>>();

function cacheGet<T>(store: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    store.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet<T>(store: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (store.size >= MAX_CACHE) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function googleKey(): string | null {
  return (process.env.GOOGLE_MAPS_SERVER_KEY || "").trim() || null;
}

/** Address autocomplete biased to Bengaluru / HSR Layout (cached 10 minutes). */
export async function searchPlacesAutocomplete(
  query: string,
  sessionToken?: string,
): Promise<{ suggestions: PlaceSuggestion[]; provider: "google" | "osm_fallback" }> {
  const q = query.trim();
  if (q.length < 2) {
    return { suggestions: fallbackBengaluruSuggestions(q), provider: "osm_fallback" };
  }

  const key = googleKey();
  if (!key) {
    return { suggestions: fallbackBengaluruSuggestions(q), provider: "osm_fallback" };
  }

  const cacheKey = q.toLowerCase();
  const cached = cacheGet(autocompleteCache, cacheKey);
  if (cached) return { suggestions: cached, provider: "google" };

  try {
    const res = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
      },
      body: JSON.stringify({
        input: q,
        includedRegionCodes: ["in"],
        locationBias: {
          circle: {
            center: { latitude: HSR_CENTER.lat, longitude: HSR_CENTER.lng },
            radius: 18000.0,
          },
        },
        ...(sessionToken ? { sessionToken } : {}),
      }),
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      console.error("[maps] Google Places Autocomplete error:", res.status);
      return { suggestions: fallbackBengaluruSuggestions(q), provider: "osm_fallback" };
    }

    const data = (await res.json()) as {
      suggestions?: Array<{
        placePrediction?: {
          placeId?: string;
          structuredFormat?: {
            mainText?: { text?: string };
            secondaryText?: { text?: string };
          };
          text?: { text?: string };
        };
      }>;
    };

    const mapped: PlaceSuggestion[] = (data.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => Boolean(p?.placeId))
      .slice(0, 6)
      .map((p) => {
        const secondary = p.structuredFormat?.secondaryText?.text ?? "";
        const pinMatch = secondary.match(/\b(56\d{4})\b/);
        return {
          placeId: p.placeId!,
          primaryText: p.structuredFormat?.mainText?.text || p.text?.text || "",
          secondaryText: secondary,
          pincode: pinMatch?.[1],
          provider: "google",
        };
      });

    if (mapped.length) {
      cacheSet(autocompleteCache, cacheKey, mapped, 10 * 60_000);
      return { suggestions: mapped, provider: "google" };
    }
  } catch (err) {
    console.error("[maps] Google autocomplete exception:", err);
  }

  return { suggestions: fallbackBengaluruSuggestions(q), provider: "osm_fallback" };
}

/** Compute traffic-aware two-wheeler or car ETA (cached 90 seconds per ~200m grid cell). */
export async function computeRouteEta(
  from: GeoPoint,
  to: GeoPoint,
  mode: TravelMode = "two_wheeler",
): Promise<RouteEtaResult> {
  const key = googleKey();
  if (!key) {
    return fallbackRouteEta(from, to, mode);
  }

  // Round coords to 3 decimals (~110m cell) for high cache hit rate during live nurse tracking
  const cacheKey = `${mode}:${from.lat.toFixed(3)},${from.lng.toFixed(3)}->${to.lat.toFixed(3)},${to.lng.toFixed(3)}`;
  const cached = cacheGet(etaCache, cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
        destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
        travelMode: mode === "two_wheeler" ? "TWO_WHEELER" : "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
        languageCode: "en-IN",
        units: "METRIC",
      }),
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      console.error("[maps] Google Routes API error:", res.status);
      return fallbackRouteEta(from, to, mode);
    }

    const data = (await res.json()) as {
      routes?: Array<{ distanceMeters?: number; duration?: string }>;
    };
    const route = data.routes?.[0];
    if (route && typeof route.distanceMeters === "number" && route.duration) {
      const seconds = Number.parseInt(route.duration.replace(/s$/i, ""), 10);
      if (Number.isFinite(seconds) && seconds > 0) {
        const result: RouteEtaResult = {
          distanceKm: Math.round((route.distanceMeters / 1000) * 100) / 100,
          durationMin: Math.max(1, Math.round(seconds / 60)),
          trafficAware: true,
          polyline: [from, to],
          provider: "google",
        };
        cacheSet(etaCache, cacheKey, result, 90_000);
        return result;
      }
    }
  } catch (err) {
    console.error("[maps] Google Routes exception:", err);
  }

  return fallbackRouteEta(from, to, mode);
}

/** Build a DIGIPIN-enriched GeocodeResult from coordinates. */
export function buildGeocodeResult(
  lat: number,
  lng: number,
  formattedAddress: string,
  opts: { area?: string; pincode?: string; provider?: "google" | "mappls" | "osm_fallback" } = {},
): GeocodeResult {
  return {
    lat,
    lng,
    formattedAddress,
    area: opts.area,
    pincode: opts.pincode,
    digipin: encodeDigipin(lat, lng),
    provider: opts.provider ?? "osm_fallback",
  };
}
