// Maps provider abstraction + zero-API open-source India Post DIGIPIN encoder/decoder
// + curated Bengaluru HSR/border fallback address suggestions & two-wheeler ETA calculation.
import type { GeoPoint } from "@/lib/types";
import { FALLBACK_SERVICE_ZONES, haversineKm } from "@/lib/zones";

export type MapsProviderName = "google" | "mappls" | "osm_fallback";
export type TravelMode = "two_wheeler" | "drive";

export interface PlaceSuggestion {
  placeId: string;
  primaryText: string;
  secondaryText: string;
  pincode?: string;
  area?: string;
  lat?: number;
  lng?: number;
  provider: MapsProviderName;
}

export interface GeocodeResult {
  lat: number;
  lng: number;
  formattedAddress: string;
  displayName?: string;
  area?: string;
  pincode?: string;
  digipin: string | null;
  provider: MapsProviderName;
}

export interface RouteEtaResult {
  distanceKm: number;
  durationMin: number;
  trafficAware: boolean;
  polyline?: GeoPoint[];
  provider: MapsProviderName;
}

/**
 * Decode a Google Maps precision-5 encoded polyline string into `{ lat, lng }` coordinates.
 * Returns `[]` cleanly on empty or malformed input and guards bounds and iteration limits safely.
 */
export function decodeGooglePolyline(encoded: string): GeoPoint[] {
  if (typeof encoded !== "string" || encoded.length === 0) return [];

  const MAX_POINTS = 10_000;
  const points: GeoPoint[] = [];
  const len = encoded.length;
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < len && points.length < MAX_POINTS) {
    // Decode latitude delta
    let shift = 0;
    let result = 0;
    let terminated = false;
    while (index < len) {
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63 || shift >= 30) return [];
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) {
        terminated = true;
        break;
      }
    }
    if (!terminated) return [];
    const dLat = (result & 1) !== 0 ? ~(result >>> 1) : result >>> 1;
    lat += dLat;

    // Decode longitude delta
    shift = 0;
    result = 0;
    terminated = false;
    while (index < len) {
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63 || shift >= 30) return [];
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) {
        terminated = true;
        break;
      }
    }
    if (!terminated) return [];
    const dLng = (result & 1) !== 0 ? ~(result >>> 1) : result >>> 1;
    lng += dLng;

    const ptLat = lat / 1e5;
    const ptLng = lng / 1e5;
    if (
      !Number.isFinite(ptLat) ||
      !Number.isFinite(ptLng) ||
      ptLat < -90 ||
      ptLat > 90 ||
      ptLng < -180 ||
      ptLng > 180
    ) {
      return [];
    }

    points.push({ lat: ptLat, lng: ptLng });
  }

  return points;
}

// ---------------------------------------------------------------------------
// India Post / IIT Hyderabad DIGIPIN (10-character 4m x 4m India geo-grid)
// Spec bounds: Lat [2.5, 38.5], Lng [63.5, 99.5]
// ---------------------------------------------------------------------------

const DIGIPIN_BOUNDS = {
  minLat: 2.5,
  maxLat: 38.5,
  minLng: 63.5,
  maxLng: 99.5,
} as const;

const DIGIPIN_GRID: readonly (readonly string[])[] = [
  ["F", "C", "9", "8"],
  ["J", "3", "2", "7"],
  ["K", "4", "5", "6"],
  ["L", "M", "P", "T"],
];

const DIGIPIN_LOOKUP = new Map<string, { row: number; col: number }>();
DIGIPIN_GRID.forEach((rowChars, row) => {
  rowChars.forEach((ch, col) => {
    DIGIPIN_LOOKUP.set(ch, { row, col });
  });
});

/** Validate a 10-character India Post DIGIPIN (with or without dashes, e.g. "4P3-JK8-52C9"). */
export function isValidDigipin(code: string | null | undefined): boolean {
  if (!code) return false;
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length !== 10) return false;
  for (const ch of clean) {
    if (!DIGIPIN_LOOKUP.has(ch)) return false;
  }
  return true;
}

/**
 * Encode an Indian latitude/longitude into a formatted 10-char India Post DIGIPIN (`XXX-XXX-XXXX`).
 * Returns `null` if coordinates fall outside India's DIGIPIN bounding box (`2.5..38.5`, `63.5..99.5`).
 */
export function encodeDigipin(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (
    lat < DIGIPIN_BOUNDS.minLat ||
    lat > DIGIPIN_BOUNDS.maxLat ||
    lng < DIGIPIN_BOUNDS.minLng ||
    lng > DIGIPIN_BOUNDS.maxLng
  ) {
    return null;
  }

  let minLat: number = DIGIPIN_BOUNDS.minLat;
  let maxLat: number = DIGIPIN_BOUNDS.maxLat;
  let minLng: number = DIGIPIN_BOUNDS.minLng;
  let maxLng: number = DIGIPIN_BOUNDS.maxLng;
  let raw = "";

  for (let level = 0; level < 10; level++) {
    const latDiv = (maxLat - minLat) / 4;
    const lngDiv = (maxLng - minLng) / 4;

    let row = 3 - Math.floor((lat - minLat) / latDiv);
    let col = Math.floor((lng - minLng) / lngDiv);
    row = Math.max(0, Math.min(3, row));
    col = Math.max(0, Math.min(3, col));

    raw += DIGIPIN_GRID[row][col];

    // Row 0 is northernmost [maxLat - latDiv, maxLat], Row 3 is southernmost [minLat, minLat + latDiv]
    const nextMaxLat = maxLat - row * latDiv;
    const nextMinLat = nextMaxLat - latDiv;
    const nextMinLng = minLng + col * lngDiv;
    const nextMaxLng = nextMinLng + lngDiv;

    minLat = nextMinLat;
    maxLat = nextMaxLat;
    minLng = nextMinLng;
    maxLng = nextMaxLng;
  }

  return `${raw.slice(0, 3)}-${raw.slice(3, 6)}-${raw.slice(6, 10)}`;
}

/**
 * Decode an India Post DIGIPIN (`XXX-XXX-XXXX` or `XXXXXXXXXX`) to its cell center `{ lat, lng }`.
 * Returns `null` if the code is invalid.
 */
export function decodeDigipin(code: string | null | undefined): GeoPoint | null {
  if (!isValidDigipin(code)) return null;
  const clean = code!.toUpperCase().replace(/[^A-Z0-9]/g, "");

  let minLat: number = DIGIPIN_BOUNDS.minLat;
  let maxLat: number = DIGIPIN_BOUNDS.maxLat;
  let minLng: number = DIGIPIN_BOUNDS.minLng;
  let maxLng: number = DIGIPIN_BOUNDS.maxLng;

  for (const ch of clean) {
    const pos = DIGIPIN_LOOKUP.get(ch);
    if (!pos) return null;
    const latDiv = (maxLat - minLat) / 4;
    const lngDiv = (maxLng - minLng) / 4;

    const nextMaxLat = maxLat - pos.row * latDiv;
    const nextMinLat = nextMaxLat - latDiv;
    const nextMinLng = minLng + pos.col * lngDiv;
    const nextMaxLng = nextMinLng + lngDiv;

    minLat = nextMinLat;
    maxLat = nextMaxLat;
    minLng = nextMinLng;
    maxLng = nextMaxLng;
  }

  return {
    lat: Math.round(((minLat + maxLat) / 2) * 1_000_000) / 1_000_000,
    lng: Math.round(((minLng + maxLng) / 2) * 1_000_000) / 1_000_000,
  };
}

// ---------------------------------------------------------------------------
// Curated Bengaluru HSR / Border Fallback Suggestions & Haversine ETA
// ---------------------------------------------------------------------------

interface CuratedLocality {
  id: string;
  primaryText: string;
  secondaryText: string;
  area: string;
  pincode: string;
  lat: number;
  lng: number;
}

const CURATED_BENGALURU_LOCALITIES: CuratedLocality[] = [
  { id: "hsr-s1", primaryText: "HSR Layout Sector 1", secondaryText: "Bengaluru, Karnataka 560102", area: "HSR Layout", pincode: "560102", lat: 12.9102, lng: 77.6494 },
  { id: "hsr-s2", primaryText: "HSR Layout Sector 2", secondaryText: "27th Main Road, Bengaluru 560102", area: "HSR Layout", pincode: "560102", lat: 12.9081, lng: 77.6476 },
  { id: "hsr-s3", primaryText: "HSR Layout Sector 3", secondaryText: "BDA Complex, Bengaluru 560102", area: "HSR Layout", pincode: "560102", lat: 12.9125, lng: 77.6388 },
  { id: "hsr-s4", primaryText: "HSR Layout Sector 4", secondaryText: "14th Main Road, Bengaluru 560102", area: "HSR Layout", pincode: "560102", lat: 12.9163, lng: 77.6371 },
  { id: "hsr-s6", primaryText: "HSR Layout Sector 6", secondaryText: "Outer Ring Road, Bengaluru 560102", area: "HSR Layout", pincode: "560102", lat: 12.9158, lng: 77.6319 },
  { id: "hsr-s7", primaryText: "HSR Layout Sector 7", secondaryText: "Mangammanapalya Rd, Bengaluru 560102", area: "HSR Layout", pincode: "560102", lat: 12.9089, lng: 77.6327 },
  { id: "hsr-agara", primaryText: "Agara / HSR Ring Road", secondaryText: "Bengaluru, Karnataka 560102", area: "Agara", pincode: "560102", lat: 12.9228, lng: 77.6414 },
  { id: "kora-1", primaryText: "Koramangala 1st Block", secondaryText: "HSR Border, Bengaluru 560034", area: "Koramangala 1st Block", pincode: "560034", lat: 12.9279, lng: 77.6339 },
  { id: "kora-3", primaryText: "Koramangala 3rd Block", secondaryText: "HSR Border, Bengaluru 560034", area: "Koramangala 3rd Block", pincode: "560034", lat: 12.9296, lng: 77.6285 },
  { id: "kora-4", primaryText: "Koramangala 4th Block", secondaryText: "HSR Border, Bengaluru 560034", area: "Koramangala 4th Block", pincode: "560034", lat: 12.9336, lng: 77.6269 },
  { id: "btm-2", primaryText: "BTM 2nd Stage", secondaryText: "HSR Border, Bengaluru 560076", area: "BTM 2nd Stage", pincode: "560076", lat: 12.9125, lng: 77.6104 },
  { id: "bell-iblur", primaryText: "Iblur / Bellandur Gate", secondaryText: "Outer Ring Road, Bengaluru 560103", area: "Iblur", pincode: "560103", lat: 12.9212, lng: 77.6615 },
  { id: "haralur", primaryText: "Haralur Road", secondaryText: "HSR Extension, Bengaluru 560068", area: "Haralur Road", pincode: "560068", lat: 12.9008, lng: 77.6579 },
  { id: "kudlu", primaryText: "Kudlu Gate", secondaryText: "Hosur Road Border, Bengaluru 560068", area: "Kudlu Gate", pincode: "560068", lat: 12.8891, lng: 77.6391 },
];

/** Deterministic offline/no-key Bengaluru autocomplete suggestions. */
export function fallbackBengaluruSuggestions(query: string, limit = 6): PlaceSuggestion[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return CURATED_BENGALURU_LOCALITIES.slice(0, limit).map((loc) => ({
      placeId: `fallback:${loc.id}`,
      primaryText: loc.primaryText,
      secondaryText: loc.secondaryText,
      area: loc.area,
      pincode: loc.pincode,
      lat: loc.lat,
      lng: loc.lng,
      provider: "osm_fallback",
    }));
  }

  // If user pasted a valid DIGIPIN directly, decode it!
  if (isValidDigipin(query)) {
    const pt = decodeDigipin(query);
    if (pt) {
      return [
        {
          placeId: `digipin:${query.toUpperCase().replace(/[^A-Z0-9]/g, "")}`,
          primaryText: `DIGIPIN ${encodeDigipin(pt.lat, pt.lng)}`,
          secondaryText: `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)} · India Post Grid`,
          lat: pt.lat,
          lng: pt.lng,
          provider: "osm_fallback",
        },
      ];
    }
  }

  const hits = CURATED_BENGALURU_LOCALITIES.filter(
    (loc) =>
      loc.primaryText.toLowerCase().includes(q) ||
      loc.secondaryText.toLowerCase().includes(q) ||
      loc.area.toLowerCase().includes(q) ||
      loc.pincode.startsWith(q),
  );

  // Also check FALLBACK_SERVICE_ZONES so waitlist pincodes return helpful suggestions
  if (hits.length < limit) {
    for (const z of FALLBACK_SERVICE_ZONES) {
      if (
        z.name.toLowerCase().includes(q) ||
        z.pincodes.some((p) => p.startsWith(q)) ||
        z.approvedLocalities.some((a) => a.toLowerCase().includes(q))
      ) {
        const pin = z.pincodes[0] ?? "";
        if (!hits.some((h) => h.primaryText.toLowerCase() === z.name.toLowerCase())) {
          hits.push({
            id: `zone-${z.slug}`,
            primaryText: z.name,
            secondaryText: `${z.city}, Karnataka ${pin}`,
            area: z.approvedLocalities[0] ?? z.name,
            pincode: pin,
            lat: z.centerLat,
            lng: z.centerLng,
          });
        }
      }
    }
  }

  return hits.slice(0, limit).map((loc) => ({
    placeId: `fallback:${loc.id}`,
    primaryText: loc.primaryText,
    secondaryText: loc.secondaryText,
    area: loc.area,
    pincode: loc.pincode,
    lat: loc.lat,
    lng: loc.lng,
    provider: "osm_fallback",
  }));
}

/**
 * Resolve a fallback Bengaluru place from a `fallback:...` / `digipin:...` placeId,
 * a freeform address string, or coordinates (pure, zero-API, never throws).
 */
export function resolveFallbackGeocode(opts: {
  placeId?: string;
  address?: string;
  lat?: number;
  lng?: number;
}): GeocodeResult | null {
  const nearestCurated = (lat: number, lng: number, maxKm = 8): CuratedLocality | null => {
    let best: { loc: CuratedLocality; km: number } | null = null;
    for (const loc of CURATED_BENGALURU_LOCALITIES) {
      const km = haversineKm(lat, lng, loc.lat, loc.lng);
      if (km <= maxKm && (!best || km < best.km)) {
        best = { loc, km };
      }
    }
    if (best) return best.loc;
    let bestZone: { loc: CuratedLocality; km: number } | null = null;
    for (const z of FALLBACK_SERVICE_ZONES) {
      const km = haversineKm(lat, lng, z.centerLat, z.centerLng);
      if (km <= maxKm && (!bestZone || km < bestZone.km)) {
        const pin = z.pincodes[0] ?? "";
        bestZone = {
          loc: {
            id: `zone-${z.slug}`,
            primaryText: z.name,
            secondaryText: `${z.city}, Karnataka ${pin}`.trim(),
            area: z.approvedLocalities[0] ?? z.name,
            pincode: pin,
            lat: z.centerLat,
            lng: z.centerLng,
          },
          km,
        };
      }
    }
    return bestZone?.loc ?? null;
  };

  const toResult = (
    lat: number,
    lng: number,
    formattedAddress: string,
    extra: { displayName?: string; area?: string; pincode?: string } = {},
  ): GeocodeResult => ({
    lat,
    lng,
    formattedAddress,
    displayName: extra.displayName,
    area: extra.area,
    pincode: extra.pincode,
    digipin: encodeDigipin(lat, lng),
    provider: "osm_fallback",
  });

  // 1. Explicit placeId (fallback:... or digipin:...)
  const pid = opts.placeId?.trim();
  if (pid) {
    if (pid.startsWith("digipin:")) {
      const pt = decodeDigipin(pid.slice("digipin:".length));
      if (pt) {
        const code = encodeDigipin(pt.lat, pt.lng);
        const near = nearestCurated(pt.lat, pt.lng);
        return toResult(
          pt.lat,
          pt.lng,
          near ? `${near.primaryText}, ${near.secondaryText}` : `DIGIPIN ${code ?? ""}`.trim(),
          {
            displayName: code ? `DIGIPIN ${code}` : undefined,
            area: near?.area,
            pincode: near?.pincode,
          },
        );
      }
    }

    if (pid.startsWith("fallback:")) {
      const id = pid.slice("fallback:".length);
      const curated = CURATED_BENGALURU_LOCALITIES.find((loc) => loc.id === id);
      if (curated) {
        return toResult(curated.lat, curated.lng, `${curated.primaryText}, ${curated.secondaryText}`, {
          displayName: curated.primaryText,
          area: curated.area,
          pincode: curated.pincode,
        });
      }
      if (id.startsWith("zone-")) {
        const slug = id.slice("zone-".length);
        const zone = FALLBACK_SERVICE_ZONES.find((z) => z.slug === slug);
        if (zone) {
          const pin = zone.pincodes[0] ?? "";
          return toResult(
            zone.centerLat,
            zone.centerLng,
            `${zone.name}, ${zone.city}, Karnataka${pin ? ` ${pin}` : ""}`,
            {
              displayName: zone.name,
              area: zone.approvedLocalities[0] ?? zone.name,
              pincode: pin || undefined,
            },
          );
        }
      }
    }
  }

  // 2. Direct coordinates (reverse geocode fallback)
  if (
    typeof opts.lat === "number" &&
    Number.isFinite(opts.lat) &&
    typeof opts.lng === "number" &&
    Number.isFinite(opts.lng) &&
    opts.lat >= -90 &&
    opts.lat <= 90 &&
    opts.lng >= -180 &&
    opts.lng <= 180
  ) {
    const near = nearestCurated(opts.lat, opts.lng);
    const formatted = near
      ? `${near.area}, Bengaluru, Karnataka ${near.pincode}`.trim()
      : `${opts.lat.toFixed(5)}, ${opts.lng.toFixed(5)}`;
    return toResult(opts.lat, opts.lng, formatted, {
      area: near?.area,
      pincode: near?.pincode,
    });
  }

  // 3. Freeform address string matching DIGIPIN, curated locality, or Bengaluru pincode
  const addr = opts.address?.trim();
  if (addr) {
    if (isValidDigipin(addr)) {
      const pt = decodeDigipin(addr);
      if (pt) {
        const code = encodeDigipin(pt.lat, pt.lng);
        const near = nearestCurated(pt.lat, pt.lng);
        return toResult(
          pt.lat,
          pt.lng,
          near ? `${near.primaryText}, ${near.secondaryText}` : `DIGIPIN ${code ?? ""}`.trim(),
          {
            displayName: code ? `DIGIPIN ${code}` : undefined,
            area: near?.area,
            pincode: near?.pincode,
          },
        );
      }
    }

    const lower = addr.toLowerCase();
    // Try direct suggestion match first (short queries like "HSR Sector 2" or "560102")
    const direct = fallbackBengaluruSuggestions(addr, 1)[0];
    if (direct && typeof direct.lat === "number" && typeof direct.lng === "number") {
      return toResult(direct.lat, direct.lng, `${direct.primaryText}, ${direct.secondaryText}`, {
        displayName: direct.primaryText,
        area: direct.area,
        pincode: direct.pincode,
      });
    }

    // Check if full address contains a known locality name or pincode
    const byLocality = CURATED_BENGALURU_LOCALITIES.find(
      (loc) =>
        lower.includes(loc.primaryText.toLowerCase()) ||
        lower.includes(loc.area.toLowerCase()),
    );
    if (byLocality) {
      return toResult(byLocality.lat, byLocality.lng, addr, {
        displayName: byLocality.primaryText,
        area: byLocality.area,
        pincode: byLocality.pincode,
      });
    }

    const pinMatch = addr.match(/\b(\d{6})\b/);
    if (pinMatch) {
      const pin = pinMatch[1];
      const byPin = CURATED_BENGALURU_LOCALITIES.find((loc) => loc.pincode === pin);
      if (byPin) {
        return toResult(byPin.lat, byPin.lng, addr, {
          displayName: byPin.primaryText,
          area: byPin.area,
          pincode: byPin.pincode,
        });
      }
      const zoneByPin = FALLBACK_SERVICE_ZONES.find((z) => z.pincodes.includes(pin));
      if (zoneByPin) {
        return toResult(zoneByPin.centerLat, zoneByPin.centerLng, addr, {
          displayName: zoneByPin.name,
          area: zoneByPin.approvedLocalities[0] ?? zoneByPin.name,
          pincode: pin,
        });
      }
    }

    const zoneByName = FALLBACK_SERVICE_ZONES.find(
      (z) =>
        lower.includes(z.name.toLowerCase()) ||
        z.approvedLocalities.some((a) => lower.includes(a.toLowerCase())),
    );
    if (zoneByName) {
      const pin = zoneByName.pincodes[0];
      return toResult(zoneByName.centerLat, zoneByName.centerLng, addr, {
        displayName: zoneByName.name,
        area: zoneByName.approvedLocalities[0] ?? zoneByName.name,
        pincode: pin,
      });
    }
  }

  return null;
}

/** Road-adjusted haversine ETA fallback tuned for Bengaluru two-wheeler vs car speed. */
export function fallbackRouteEta(from: GeoPoint, to: GeoPoint, mode: TravelMode = "two_wheeler"): RouteEtaResult {
  const straightKm = haversineKm(from.lat, from.lng, to.lat, to.lng);
  const roadKm = Math.round(straightKm * 1.32 * 100) / 100;
  // Bengaluru urban average: ~22 km/h two-wheeler, ~17 km/h car
  const avgKmph = mode === "two_wheeler" ? 22 : 17;
  const durationMin = Math.max(2, Math.round((roadKm / avgKmph) * 60));
  return {
    distanceKm: roadKm,
    durationMin,
    trafficAware: false,
    polyline: [from, to],
    provider: "osm_fallback",
  };
}
