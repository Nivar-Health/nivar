// Shared hyperlocal Bengaluru service-zone evaluation & static fallback snapshot.
// Implements border-pincode precision:
//   - HSR Layout core (560102): instant pincode match (`pincode_instant`)
//   - Border pincodes (560034, 560076, 560103, 560068): require either
//     coordinate distance <= radiusKm from HSR center OR an approved border locality selection
//     so distant areas sharing those pincodes (e.g., Panathur in 560103, Begur in 560068) do not pass by pincode alone.
import type { ServiceZone, ZoneCheckResult } from "@/lib/types";

export const HSR_CENTER = { lat: 12.9121, lng: 77.6446 } as const;

export const FALLBACK_SERVICE_ZONES: ServiceZone[] = [
  {
    id: "hsr-layout-core",
    slug: "hsr-layout-core",
    name: "HSR Layout (Core)",
    city: "Bengaluru",
    pincodes: ["560102"],
    matchMode: "pincode_instant",
    approvedLocalities: ["HSR Layout", "HSR Sector 1-7", "Agara", "Somasundarapalya"],
    centerLat: 12.9121,
    centerLng: 77.6446,
    radiusKm: 3.5,
    isActive: true,
    expressEnabled: true,
    sortOrder: 1,
  },
  {
    id: "koramangala-border",
    slug: "koramangala-border",
    name: "Koramangala (HSR Border)",
    city: "Bengaluru",
    pincodes: ["560034"],
    matchMode: "radius_or_locality",
    approvedLocalities: [
      "Koramangala 1st Block",
      "Koramangala 2nd Block",
      "Koramangala 3rd Block",
      "Koramangala 4th Block",
      "Jakkasandra",
    ],
    centerLat: 12.9121,
    centerLng: 77.6446,
    radiusKm: 4.0,
    isActive: true,
    expressEnabled: true,
    sortOrder: 2,
  },
  {
    id: "btm-2nd-stage",
    slug: "btm-2nd-stage",
    name: "BTM 2nd Stage (HSR Border)",
    city: "Bengaluru",
    pincodes: ["560076"],
    matchMode: "radius_or_locality",
    approvedLocalities: ["BTM 2nd Stage", "BTM Layout 2nd Stage", "Madiwala Border"],
    centerLat: 12.9121,
    centerLng: 77.6446,
    radiusKm: 3.8,
    isActive: true,
    expressEnabled: true,
    sortOrder: 3,
  },
  {
    id: "bellandur-border",
    slug: "bellandur-border",
    name: "Bellandur (HSR / Iblur Border)",
    city: "Bengaluru",
    pincodes: ["560103"],
    matchMode: "radius_or_locality",
    approvedLocalities: ["Bellandur Gate", "Iblur", "Green Glen Layout", "Bellandur Border (ORR)"],
    centerLat: 12.9121,
    centerLng: 77.6446,
    radiusKm: 4.0,
    isActive: true,
    expressEnabled: true,
    sortOrder: 4,
  },
  {
    id: "haralur-kudlu-border",
    slug: "haralur-kudlu-border",
    name: "Haralur & Kudlu Gate (HSR Border)",
    city: "Bengaluru",
    pincodes: ["560068"],
    matchMode: "radius_or_locality",
    approvedLocalities: ["Haralur Road", "Kudlu Gate", "Somasundarapalya Border", "HSR Extension"],
    centerLat: 12.9121,
    centerLng: 77.6446,
    radiusKm: 4.0,
    isActive: true,
    expressEnabled: true,
    sortOrder: 5,
  },
  {
    id: "indiranagar",
    slug: "indiranagar",
    name: "Indiranagar",
    city: "Bengaluru",
    pincodes: ["560038"],
    matchMode: "pincode_instant",
    approvedLocalities: ["Indiranagar", "HAL 2nd Stage", "Domlur"],
    centerLat: 12.9719,
    centerLng: 77.6412,
    radiusKm: 4.0,
    isActive: false,
    expressEnabled: false,
    sortOrder: 10,
  },
  {
    id: "whitefield",
    slug: "whitefield",
    name: "Whitefield",
    city: "Bengaluru",
    pincodes: ["560066"],
    matchMode: "pincode_instant",
    approvedLocalities: ["Whitefield", "Brookefield", "ITPL"],
    centerLat: 12.9698,
    centerLng: 77.75,
    radiusKm: 5.0,
    isActive: false,
    expressEnabled: false,
    sortOrder: 11,
  },
  {
    id: "jayanagar",
    slug: "jayanagar",
    name: "Jayanagar",
    city: "Bengaluru",
    pincodes: ["560011", "560041"],
    matchMode: "pincode_instant",
    approvedLocalities: ["Jayanagar 1st-9th Block"],
    centerLat: 12.9308,
    centerLng: 77.5838,
    radiusKm: 4.0,
    isActive: false,
    expressEnabled: false,
    sortOrder: 12,
  },
  {
    id: "jp-nagar",
    slug: "jp-nagar",
    name: "JP Nagar",
    city: "Bengaluru",
    pincodes: ["560078"],
    matchMode: "pincode_instant",
    approvedLocalities: ["JP Nagar Phase 1-7"],
    centerLat: 12.9063,
    centerLng: 77.5857,
    radiusKm: 4.0,
    isActive: false,
    expressEnabled: false,
    sortOrder: 13,
  },
  {
    id: "malleshwaram",
    slug: "malleshwaram",
    name: "Malleshwaram",
    city: "Bengaluru",
    pincodes: ["560003"],
    matchMode: "pincode_instant",
    approvedLocalities: ["Malleshwaram"],
    centerLat: 13.0035,
    centerLng: 77.571,
    radiusKm: 4.0,
    isActive: false,
    expressEnabled: false,
    sortOrder: 14,
  },
  {
    id: "hebbal",
    slug: "hebbal",
    name: "Hebbal",
    city: "Bengaluru",
    pincodes: ["560024"],
    matchMode: "pincode_instant",
    approvedLocalities: ["Hebbal", "Sahakarnagar"],
    centerLat: 13.0358,
    centerLng: 77.597,
    radiusKm: 4.5,
    isActive: false,
    expressEnabled: false,
    sortOrder: 15,
  },
];

/** Haversine distance in kilometers between two lat/lng points. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100) / 100;
}

const norm = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function matchesApprovedLocality(input: string, approved: string[]): string | null {
  const target = norm(input);
  if (!target) return null;
  for (const loc of approved) {
    const nLoc = norm(loc);
    if (!nLoc) continue;
    if (target === nLoc || target.includes(nLoc) || nLoc.includes(target)) {
      return loc;
    }
  }
  return null;
}

export interface ZoneCheckInput {
  pincode?: string | null;
  area?: string | null;
  locality?: string | null;
  lat?: number | null;
  lng?: number | null;
}

/**
 * Pure deterministic serviceability evaluator.
 * 1. If pincode matches an active `pincode_instant` zone (e.g. HSR 560102) -> serviceable immediately (`instant`).
 * 2. If pincode matches an active `radius_or_locality` border zone (560034/560076/560103/560068):
 *    - If valid coordinates are provided AND distance <= zone.radiusKm -> serviceable (`border_confirmed`).
 *    - Else if coordinates are provided AND distance > zone.radiusKm -> NOT serviceable (`waitlist`), unless they picked an approved border locality without conflicting distant coords.
 *      Specifically: if coordinates ARE provided and exceed radiusKm, reject as `waitlist` so distant Panathur/Begur GPS pins cannot sneak through.
 *    - Else if an approved border locality matches `locality` or `area` -> serviceable (`border_confirmed`).
 *    - Else -> NOT yet confirmed (`border_needs_location`), returning `approvedLocalities` so the user can drop a GPS pin or pick their exact border pocket.
 * 3. If pincode matches an inactive zone -> `waitlist`.
 * 4. If no pincode was supplied, check coordinates against active zones or exact approved locality match.
 */
export function evaluateServiceZone(input: ZoneCheckInput, zones: ServiceZone[]): ZoneCheckResult {
  const pincode = (input.pincode ?? "").replace(/\D/g, "").slice(0, 6);
  const localityInput = (input.locality ?? input.area ?? "").trim();
  const hasCoords =
    typeof input.lat === "number" &&
    Number.isFinite(input.lat) &&
    typeof input.lng === "number" &&
    Number.isFinite(input.lng);

  const sorted = [...zones].sort((a, b) => a.sortOrder - b.sortOrder);

  // 1. Pincode match first (most common customer flow)
  if (pincode.length === 6) {
    const activeByPin = sorted.find((z) => z.isActive && z.pincodes.includes(pincode));
    if (activeByPin) {
      const dist = hasCoords
        ? haversineKm(input.lat!, input.lng!, activeByPin.centerLat, activeByPin.centerLng)
        : null;

      if (activeByPin.matchMode === "pincode_instant") {
        return {
          serviceable: true,
          zone: activeByPin,
          mode: "instant",
          distanceKm: dist,
          reason: `We serve ${activeByPin.name} (${pincode}) with full-time Nivar nurses.`,
        };
      }

      // Border zone: radius_or_locality precision check
      if (hasCoords && dist !== null) {
        if (dist <= activeByPin.radiusKm) {
          return {
            serviceable: true,
            zone: activeByPin,
            mode: "border_confirmed",
            distanceKm: dist,
            approvedLocalities: activeByPin.approvedLocalities,
            reason: `Confirmed within ${activeByPin.name} coverage (${dist.toFixed(1)} km from HSR hub).`,
          };
        }
        return {
          serviceable: false,
          zone: activeByPin,
          mode: "waitlist",
          distanceKm: dist,
          approvedLocalities: activeByPin.approvedLocalities,
          reason: `This location in ${pincode} is ${dist.toFixed(1)} km from our HSR Layout hub (currently serving border pockets within ${activeByPin.radiusKm} km). Join our waitlist or request a callback.`,
        };
      }

      const matchedLocality = matchesApprovedLocality(localityInput, activeByPin.approvedLocalities);
      if (matchedLocality) {
        return {
          serviceable: true,
          zone: activeByPin,
          mode: "border_confirmed",
          distanceKm: null,
          approvedLocalities: activeByPin.approvedLocalities,
          reason: `Confirmed in ${matchedLocality} (${activeByPin.name}).`,
        };
      }

      return {
        serviceable: false,
        zone: activeByPin,
        mode: "border_needs_location",
        distanceKm: null,
        approvedLocalities: activeByPin.approvedLocalities,
        reason: `We serve parts of ${pincode} bordering HSR Layout. Select your exact locality or share your location pin to confirm coverage.`,
      };
    }

    const inactiveByPin = sorted.find((z) => !z.isActive && z.pincodes.includes(pincode));
    if (inactiveByPin) {
      return {
        serviceable: false,
        zone: inactiveByPin,
        mode: "waitlist",
        distanceKm: hasCoords
          ? haversineKm(input.lat!, input.lng!, inactiveByPin.centerLat, inactiveByPin.centerLng)
          : null,
        reason: `We are expanding to ${inactiveByPin.name} (${pincode}) soon. Currently live in HSR Layout and immediate border pockets.`,
      };
    }

    return {
      serviceable: false,
      zone: null,
      mode: "waitlist",
      distanceKm: hasCoords ? haversineKm(input.lat!, input.lng!, HSR_CENTER.lat, HSR_CENTER.lng) : null,
      reason: `Pincode ${pincode} is outside our current HSR Layout coverage area. Leave your details to join the waitlist.`,
    };
  }

  // 2. Coordinate-only lookup (when GPS pin is dropped before typing pincode)
  if (hasCoords) {
    const activeZones = sorted.filter((z) => z.isActive);
    let best: { zone: ServiceZone; dist: number } | null = null;
    for (const z of activeZones) {
      const dist = haversineKm(input.lat!, input.lng!, z.centerLat, z.centerLng);
      if (dist <= z.radiusKm && (!best || dist < best.dist)) {
        best = { zone: z, dist };
      }
    }
    if (best) {
      return {
        serviceable: true,
        zone: best.zone,
        mode: best.zone.matchMode === "pincode_instant" ? "instant" : "border_confirmed",
        distanceKm: best.dist,
        approvedLocalities: best.zone.approvedLocalities,
        reason: `Confirmed in ${best.zone.name} (${best.dist.toFixed(1)} km from HSR hub).`,
      };
    }
    const distFromHsr = haversineKm(input.lat!, input.lng!, HSR_CENTER.lat, HSR_CENTER.lng);
    return {
      serviceable: false,
      zone: null,
      mode: "waitlist",
      distanceKm: distFromHsr,
      reason: `This pin is ${distFromHsr.toFixed(1)} km from our HSR Layout hub. We currently serve HSR Layout and immediate border pockets.`,
    };
  }

  // 3. Locality/area-only fallback
  if (localityInput) {
    for (const z of sorted.filter((x) => x.isActive)) {
      const matched = matchesApprovedLocality(localityInput, z.approvedLocalities);
      if (matched) {
        return {
          serviceable: true,
          zone: z,
          mode: z.matchMode === "pincode_instant" ? "instant" : "border_confirmed",
          distanceKm: null,
          approvedLocalities: z.approvedLocalities,
          reason: `Confirmed in ${matched} (${z.name}).`,
        };
      }
    }
    const inactiveByName = sorted.find(
      (z) => !z.isActive && (norm(z.name).includes(norm(localityInput)) || Boolean(matchesApprovedLocality(localityInput, z.approvedLocalities))),
    );
    if (inactiveByName) {
      return {
        serviceable: false,
        zone: inactiveByName,
        mode: "waitlist",
        reason: `We are expanding to ${inactiveByName.name} soon. Currently live in HSR Layout and immediate border pockets.`,
      };
    }
  }

  return {
    serviceable: false,
    zone: null,
    mode: "waitlist",
    reason: "Enter a 6-digit pincode or share your location to check Nivar coverage.",
  };
}
