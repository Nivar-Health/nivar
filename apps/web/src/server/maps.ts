import "server-only";
import {
  decodeDigipin,
  decodeGooglePolyline,
  encodeDigipin,
  fallbackBengaluruSuggestions,
  fallbackRouteEta,
  isValidDigipin,
  resolveFallbackGeocode,
  type GeocodeResult,
  type PlaceSuggestion,
  type RouteEtaResult,
  type TravelMode,
} from "@/lib/maps";
import type { GeoPoint } from "@/lib/types";
import { HSR_CENTER } from "@/lib/zones";

// Cached Server-Side Maps Proxy Adapter (#15A).
// Priority: Google Maps Platform (India INR tier: Places New + Geocoding + Routes TWO_WHEELER TRAFFIC_AWARE)
// -> deterministic Bengaluru/HSR + India Post DIGIPIN fallback.

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE = 400;
const GEOCODE_TTL_MS = 30 * 60_000;
const autocompleteCache = new Map<string, CacheEntry<PlaceSuggestion[]>>();
const etaCache = new Map<string, CacheEntry<RouteEtaResult>>();
const geocodeCache = new Map<string, CacheEntry<GeocodeResult>>();

function cacheGet<T>(store: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    store.delete(key);
    return null;
  }
  // Refresh recency for true LRU eviction
  store.delete(key);
  store.set(key, hit);
  return hit.value;
}

function cacheSet<T>(store: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (store.has(key)) store.delete(key);
  if (store.size >= MAX_CACHE) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function googleKey(): string | null {
  return (process.env.GOOGLE_MAPS_SERVER_KEY || "").trim() || null;
}

const AREA_TYPE_PRIORITY = [
  "sublocality_level_1",
  "sublocality_level_2",
  "neighborhood",
  "locality",
] as const;

function extractAreaAndPincode(
  components: Array<{ text?: string; types?: string[] }> | undefined,
  formattedAddress?: string,
): { area?: string; pincode?: string } {
  let area: string | undefined;
  let pincode: string | undefined;

  if (components?.length) {
    for (const wantedType of AREA_TYPE_PRIORITY) {
      const match = components.find(
        (c) => c.types?.includes(wantedType) && typeof c.text === "string" && c.text.trim().length > 0,
      );
      if (match?.text) {
        area = match.text.trim();
        break;
      }
    }

    const postal = components.find(
      (c) => c.types?.includes("postal_code") && typeof c.text === "string" && c.text.trim().length > 0,
    );
    const digits = postal?.text?.replace(/\D/g, "");
    if (digits && /^\d{6}$/.test(digits)) {
      pincode = digits;
    }
  }

  if (!pincode && formattedAddress) {
    const pinMatch = formattedAddress.match(/\b(\d{6})\b/);
    if (pinMatch) pincode = pinMatch[1];
  }

  return { area, pincode };
}

/** Address autocomplete biased to Bengaluru / HSR Layout (cached 10 minutes). */
export async function searchPlacesAutocomplete(
  query: string,
  sessionToken?: string,
): Promise<{ suggestions: PlaceSuggestion[]; provider: "google" | "osm_fallback" }> {
  const q = query.trim();
  if (q.length < 2 || isValidDigipin(q)) {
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

async function reverseGeocodeWithGoogle(
  lat: number,
  lng: number,
  key: string,
  displayName?: string,
): Promise<GeocodeResult | null> {
  const cacheKey = `rev:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = cacheGet(geocodeCache, cacheKey);
  if (cached) {
    // Always preserve exact caller/DIGIPIN coordinates even when reusing a ~11m reverse-geocode cache cell
    return buildGeocodeResult(lat, lng, cached.formattedAddress, {
      displayName: displayName ?? cached.displayName,
      area: cached.area,
      pincode: cached.pincode,
      provider: cached.provider,
    });
  }

  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${lat},${lng}`)}&key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(4000),
    });

    if (res.ok) {
      const data = (await res.json()) as {
        status?: string;
        results?: Array<{
          formatted_address?: string;
          geometry?: { location?: { lat?: number; lng?: number } };
          address_components?: Array<{
            long_name?: string;
            short_name?: string;
            types?: string[];
          }>;
        }>;
      };
      const first = data.status === "OK" ? data.results?.[0] : undefined;
      if (first) {
        const formattedAddress = first.formatted_address?.trim() || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        const { area, pincode } = extractAreaAndPincode(
          first.address_components?.map((c) => ({ text: c.long_name ?? c.short_name, types: c.types })),
          formattedAddress,
        );
        const cachedEntry = buildGeocodeResult(lat, lng, formattedAddress, {
          area,
          pincode,
          provider: "google",
        });
        cacheSet(geocodeCache, cacheKey, cachedEntry, GEOCODE_TTL_MS);
        return displayName
          ? buildGeocodeResult(lat, lng, formattedAddress, {
              displayName,
              area,
              pincode,
              provider: "google",
            })
          : cachedEntry;
      }
    } else {
      console.error("[maps] Google Reverse Geocode error:", res.status);
    }
  } catch (err) {
    console.error("[maps] Google Reverse Geocode exception:", err);
  }

  return null;
}

/**
 * Resolve a Google Place ID (Places API New), address (Geocoding API), or lat/lng (reverse geocode)
 * into a DIGIPIN-enriched `GeocodeResult`. Cached 30 min in an LRU cache (max 400 entries).
 * Falls back cleanly to curated Bengaluru / DIGIPIN resolution and never throws 500.
 */
export async function geocodePlace(opts: {
  placeId?: string;
  address?: string;
  lat?: number;
  lng?: number;
  sessionToken?: string;
}): Promise<GeocodeResult | null> {
  const placeId = opts.placeId?.trim() || undefined;
  const address = opts.address?.trim() || undefined;
  const sessionToken = opts.sessionToken?.trim() || undefined;
  const hasCoords =
    typeof opts.lat === "number" &&
    Number.isFinite(opts.lat) &&
    typeof opts.lng === "number" &&
    Number.isFinite(opts.lng) &&
    opts.lat >= -90 &&
    opts.lat <= 90 &&
    opts.lng >= -180 &&
    opts.lng <= 180;

  if (!placeId && !address && !hasCoords) {
    return null;
  }

  const key = googleKey();

  // Short-circuit synthetic India Post DIGIPIN place IDs before Google Place Details / Forward Geocode:
  // decode exact coordinates directly, optionally reverse-geocode those exact (lat, lng) for area/pincode,
  // and ALWAYS preserve the exact decoded DIGIPIN lat/lng.
  if (placeId?.startsWith("digipin:")) {
    const pt = decodeDigipin(placeId.slice("digipin:".length));
    if (!pt) return null;

    const canonical = encodeDigipin(pt.lat, pt.lng);
    const displayName = canonical ? `DIGIPIN ${canonical}` : undefined;
    if (key) {
      const enriched = await reverseGeocodeWithGoogle(pt.lat, pt.lng, key, displayName);
      if (enriched) return enriched;
    }

    const fallback = resolveFallbackGeocode({ placeId });
    if (!fallback) {
      return buildGeocodeResult(pt.lat, pt.lng, displayName ?? `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`, {
        displayName,
        provider: "osm_fallback",
      });
    }
    return buildGeocodeResult(pt.lat, pt.lng, fallback.formattedAddress, {
      displayName: fallback.displayName ?? displayName,
      area: fallback.area,
      pincode: fallback.pincode,
      provider: "osm_fallback",
    });
  }

  // Short-circuit curated Bengaluru fallback place IDs before Google Forward Geocode
  if (placeId?.startsWith("fallback:")) {
    const fallback = resolveFallbackGeocode({ placeId });
    if (!fallback) return null;
    return buildGeocodeResult(fallback.lat, fallback.lng, fallback.formattedAddress, {
      displayName: fallback.displayName,
      area: fallback.area,
      pincode: fallback.pincode,
      provider: "osm_fallback",
    });
  }

  // Path A: Google Places API (New) Place Details for real Google Place IDs
  if (placeId) {
    const cacheKey = `place:${placeId}`;
    const cached = cacheGet(geocodeCache, cacheKey);
    if (cached) return cached;

    if (key) {
      try {
        const qs = sessionToken ? `?sessionToken=${encodeURIComponent(sessionToken)}` : "";
        const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}${qs}`;
        const res = await fetch(url, {
          method: "GET",
          headers: {
            "X-Goog-Api-Key": key,
            "X-Goog-FieldMask": "id,displayName,formattedAddress,location,addressComponents",
          },
          signal: AbortSignal.timeout(4000),
        });

        if (res.ok) {
          const data = (await res.json()) as {
            id?: string;
            displayName?: { text?: string };
            formattedAddress?: string;
            location?: { latitude?: number; longitude?: number };
            addressComponents?: Array<{
              longText?: string;
              shortText?: string;
              types?: string[];
            }>;
          };

          const lat = data.location?.latitude;
          const lng = data.location?.longitude;
          if (typeof lat === "number" && Number.isFinite(lat) && typeof lng === "number" && Number.isFinite(lng)) {
            const displayName = data.displayName?.text?.trim() || undefined;
            const formattedAddress = data.formattedAddress?.trim() || displayName || "";
            const { area, pincode } = extractAreaAndPincode(
              data.addressComponents?.map((c) => ({ text: c.longText ?? c.shortText, types: c.types })),
              formattedAddress,
            );
            const result = buildGeocodeResult(lat, lng, formattedAddress, {
              displayName,
              area,
              pincode,
              provider: "google",
            });
            cacheSet(geocodeCache, cacheKey, result, GEOCODE_TTL_MS);
            return result;
          }
        } else {
          console.error("[maps] Google Place Details error:", res.status);
        }
      } catch (err) {
        console.error("[maps] Google Place Details exception:", err);
      }
    }
  }

  // Path B: Google Geocoding API for reverse (lat, lng) or forward (address) geocoding
  if (hasCoords && key) {
    const reversed = await reverseGeocodeWithGoogle(opts.lat!, opts.lng!, key);
    if (reversed) return reversed;
  }

  // Direct DIGIPIN address query (without placeId/coords): decode exact coords and enrich via reverse geocode
  if (!hasCoords && address && isValidDigipin(address)) {
    const pt = decodeDigipin(address);
    if (pt) {
      const canonical = encodeDigipin(pt.lat, pt.lng);
      const displayName = canonical ? `DIGIPIN ${canonical}` : undefined;
      if (key) {
        const enriched = await reverseGeocodeWithGoogle(pt.lat, pt.lng, key, displayName);
        if (enriched) return enriched;
      }
      const fallback = resolveFallbackGeocode({ address });
      if (fallback) {
        return buildGeocodeResult(pt.lat, pt.lng, fallback.formattedAddress, {
          displayName: fallback.displayName ?? displayName,
          area: fallback.area,
          pincode: fallback.pincode,
          provider: "osm_fallback",
        });
      }
    }
  }

  if (address && !isValidDigipin(address) && key) {
    const cacheKey = `addr:${address.toLowerCase()}`;
    const cached = cacheGet(geocodeCache, cacheKey);
    if (cached) return cached;

    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&components=country:IN&key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(4000),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          status?: string;
          results?: Array<{
            formatted_address?: string;
            geometry?: { location?: { lat?: number; lng?: number } };
            address_components?: Array<{
              long_name?: string;
              short_name?: string;
              types?: string[];
            }>;
          }>;
        };
        const first = data.status === "OK" ? data.results?.[0] : undefined;
        const resLat = first?.geometry?.location?.lat;
        const resLng = first?.geometry?.location?.lng;
        if (
          first &&
          typeof resLat === "number" &&
          Number.isFinite(resLat) &&
          typeof resLng === "number" &&
          Number.isFinite(resLng)
        ) {
          const formattedAddress = first.formatted_address?.trim() || address;
          const { area, pincode } = extractAreaAndPincode(
            first.address_components?.map((c) => ({ text: c.long_name ?? c.short_name, types: c.types })),
            formattedAddress,
          );
          const result = buildGeocodeResult(resLat, resLng, formattedAddress, {
            area,
            pincode,
            provider: "google",
          });
          cacheSet(geocodeCache, cacheKey, result, GEOCODE_TTL_MS);
          return result;
        }
      } else {
        console.error("[maps] Google Forward Geocode error:", res.status);
      }
    } catch (err) {
      console.error("[maps] Google Forward Geocode exception:", err);
    }
  }

  // Zero-Key / Error Fallback: resolve curated Bengaluru place, DIGIPIN, or coordinates cleanly
  const fallback = resolveFallbackGeocode({
    placeId,
    address,
    lat: hasCoords ? opts.lat : undefined,
    lng: hasCoords ? opts.lng : undefined,
  });
  if (!fallback) return null;

  return buildGeocodeResult(fallback.lat, fallback.lng, fallback.formattedAddress, {
    displayName: fallback.displayName,
    area: fallback.area,
    pincode: fallback.pincode,
    provider: "osm_fallback",
  });
}

/** Compute traffic-aware two-wheeler or car ETA + decoded road polyline (cached 90s per ~110m cell). */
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
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline",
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
      routes?: Array<{
        distanceMeters?: number;
        duration?: string;
        polyline?: { encodedPolyline?: string };
      }>;
    };
    const route = data.routes?.[0];
    if (route && typeof route.distanceMeters === "number" && route.duration) {
      const seconds = Number.parseInt(route.duration.replace(/s$/i, ""), 10);
      if (Number.isFinite(seconds) && seconds >= 0) {
        const decoded = route.polyline?.encodedPolyline
          ? decodeGooglePolyline(route.polyline.encodedPolyline)
          : [];
        const result: RouteEtaResult = {
          distanceKm: Math.round((route.distanceMeters / 1000) * 100) / 100,
          durationMin: Math.max(1, Math.round(seconds / 60)),
          trafficAware: true,
          polyline: decoded.length >= 2 ? decoded : [from, to],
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
  opts: {
    displayName?: string;
    area?: string;
    pincode?: string;
    provider?: "google" | "mappls" | "osm_fallback";
  } = {},
): GeocodeResult {
  return {
    lat,
    lng,
    formattedAddress,
    ...(opts.displayName ? { displayName: opts.displayName } : {}),
    area: opts.area,
    pincode: opts.pincode,
    digipin: encodeDigipin(lat, lng),
    provider: opts.provider ?? "osm_fallback",
  };
}
