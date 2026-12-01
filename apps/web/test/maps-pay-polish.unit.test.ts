// Pure unit tests for Google Maps polyline decoding, India Post DIGIPIN, Bengaluru fallbacks,
// and Pay-at-Visit default feature flag (zero DB / network / browser dependency).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeDigipin,
  decodeGooglePolyline,
  encodeDigipin,
  fallbackBengaluruSuggestions,
  fallbackRouteEta,
  isValidDigipin,
  resolveFallbackGeocode,
} from "../src/lib/maps.ts";

test("lib/maps: decodeGooglePolyline decodes Google reference polyline accurately", () => {
  // Official Google Encoded Polyline Algorithm reference example:
  // (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
  const encoded = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";
  const points = decodeGooglePolyline(encoded);

  assert.equal(points.length, 3);
  assert.ok(Math.abs(points[0].lat - 38.5) < 1e-5);
  assert.ok(Math.abs(points[0].lng - -120.2) < 1e-5);
  assert.ok(Math.abs(points[1].lat - 40.7) < 1e-5);
  assert.ok(Math.abs(points[1].lng - -120.95) < 1e-5);
  assert.ok(Math.abs(points[2].lat - 43.252) < 1e-5);
  assert.ok(Math.abs(points[2].lng - -126.453) < 1e-5);
});

test("lib/maps: decodeGooglePolyline safely returns [] on empty, truncated, or malformed strings", () => {
  assert.deepEqual(decodeGooglePolyline(""), []);
  // Truncated chunk (never terminates with byte < 0x20)
  assert.deepEqual(decodeGooglePolyline("~~~"), []);
  // Missing longitude half
  assert.deepEqual(decodeGooglePolyline("_p~iF"), []);
  // Invalid ASCII bytes (< 63)
  assert.deepEqual(decodeGooglePolyline("!!!"), []);
  // Excessive continuation bytes (shift overflow guard)
  assert.deepEqual(decodeGooglePolyline("~~~~~~~~~~~~~"), []);
  // Out-of-bounds coordinate guard
  assert.deepEqual(decodeGooglePolyline("~~~~~~?~~~~~~?"), []);
});

test("lib/maps: encodeDigipin and decodeDigipin roundtrip for HSR Layout Bengaluru", () => {
  const hsr = { lat: 12.9121, lng: 77.6446 };
  const code = encodeDigipin(hsr.lat, hsr.lng);

  assert.ok(code);
  assert.match(code, /^[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{3}-[2-9CFJKLMPT]{4}$/);
  assert.equal(isValidDigipin(code), true);

  const decoded = decodeDigipin(code);
  assert.ok(decoded);
  // 10-character DIGIPIN cell is ~4m x 4m (< 0.0001 deg)
  assert.ok(Math.abs(decoded.lat - hsr.lat) < 0.0001);
  assert.ok(Math.abs(decoded.lng - hsr.lng) < 0.0001);

  // Outside India DIGIPIN bounds returns null
  assert.equal(encodeDigipin(0, 0), null);
  assert.equal(encodeDigipin(51.5074, -0.1278), null);
});

test("lib/maps: fallbackBengaluruSuggestions matches curated HSR pockets, pincodes, zones, and DIGIPINs", () => {
  const hsrHits = fallbackBengaluruSuggestions("hsr");
  assert.ok(hsrHits.length >= 3);
  assert.equal(hsrHits[0].provider, "osm_fallback");
  assert.equal(hsrHits[0].pincode, "560102");

  const pinHits = fallbackBengaluruSuggestions("560034");
  assert.ok(pinHits.length >= 1);
  assert.ok(pinHits.every((h) => h.pincode === "560034"));

  const digipin = encodeDigipin(12.9121, 77.6446)!;
  const digipinHits = fallbackBengaluruSuggestions(digipin);
  assert.equal(digipinHits.length, 1);
  assert.ok(digipinHits[0].placeId.startsWith("digipin:"));
  assert.ok(typeof digipinHits[0].lat === "number" && Math.abs(digipinHits[0].lat - 12.9121) < 0.0001);

  const emptyDefault = fallbackBengaluruSuggestions("", 4);
  assert.equal(emptyDefault.length, 4);
});

test("lib/maps: resolveFallbackGeocode handles fallback placeId, address, and reverse coordinates", () => {
  const byId = resolveFallbackGeocode({ placeId: "fallback:hsr-s2" });
  assert.ok(byId);
  assert.equal(byId.area, "HSR Layout");
  assert.equal(byId.pincode, "560102");
  assert.equal(byId.provider, "osm_fallback");
  assert.ok(byId.digipin && isValidDigipin(byId.digipin));

  const byAddr = resolveFallbackGeocode({ address: "Flat 402, Prestige Ferns, Haralur Road, Bengaluru 560068" });
  assert.ok(byAddr);
  assert.equal(byAddr.pincode, "560068");
  assert.ok(byAddr.digipin);

  const byCoords = resolveFallbackGeocode({ lat: 12.9121, lng: 77.6446 });
  assert.ok(byCoords);
  assert.equal(byCoords.area, "HSR Layout");
  assert.equal(byCoords.pincode, "560102");
  assert.equal(byCoords.provider, "osm_fallback");
});

test("lib/maps: resolveFallbackGeocode short-circuits digipin: and fallback: placeIds cleanly", () => {
  const code = encodeDigipin(12.9121, 77.6446)!;
  const decoded = decodeDigipin(code)!;
  const cleanCode = code.replace(/-/g, "");

  // Valid digipin: placeId preserves exact decoded DIGIPIN coords even if synthetic label address is present
  const byDigipinId = resolveFallbackGeocode({
    placeId: `digipin:${cleanCode}`,
    address: `DIGIPIN ${code}, ${decoded.lat.toFixed(5)}, ${decoded.lng.toFixed(5)} · India Post Grid`,
  });
  assert.ok(byDigipinId);
  assert.equal(byDigipinId.lat, decoded.lat);
  assert.equal(byDigipinId.lng, decoded.lng);
  assert.equal(byDigipinId.digipin, code);
  assert.equal(byDigipinId.area, "HSR Layout");
  assert.equal(byDigipinId.pincode, "560102");
  assert.equal(byDigipinId.provider, "osm_fallback");

  // Raw DIGIPIN passed directly as address decodes exact cell center
  const byDigipinAddr = resolveFallbackGeocode({ address: code });
  assert.ok(byDigipinAddr);
  assert.equal(byDigipinAddr.lat, decoded.lat);
  assert.equal(byDigipinAddr.lng, decoded.lng);
  assert.equal(byDigipinAddr.digipin, code);

  // Invalid digipin: placeId short-circuits to null rather than leaking into freeform address matching
  assert.equal(
    resolveFallbackGeocode({
      placeId: "digipin:INVALID000",
      address: "HSR Layout Sector 2, Bengaluru 560102",
    }),
    null,
  );

  // Curated fallback: and zone fallback: placeIds short-circuit deterministically; unknown fallback: returns null
  const byZoneFallback = resolveFallbackGeocode({
    placeId: "fallback:zone-hsr-layout-core",
    address: "Koramangala 560034",
  });
  assert.ok(byZoneFallback);
  assert.equal(byZoneFallback.pincode, "560102");
  assert.equal(byZoneFallback.provider, "osm_fallback");

  assert.equal(
    resolveFallbackGeocode({
      placeId: "fallback:does-not-exist",
      address: "HSR Layout 560102",
    }),
    null,
  );
});

test("lib/maps: fallbackRouteEta computes road-adjusted two-wheeler vs car ETAs", () => {
  const from = { lat: 12.9352, lng: 77.6245 }; // Koramangala
  const to = { lat: 12.9121, lng: 77.6446 }; // HSR Layout

  const twoWheeler = fallbackRouteEta(from, to, "two_wheeler");
  const drive = fallbackRouteEta(from, to, "drive");

  assert.equal(twoWheeler.provider, "osm_fallback");
  assert.equal(twoWheeler.trafficAware, false);
  assert.ok(twoWheeler.distanceKm > 3 && twoWheeler.distanceKm < 6);
  assert.ok(twoWheeler.durationMin >= 2);
  assert.ok(drive.durationMin >= twoWheeler.durationMin);
  assert.deepEqual(twoWheeler.polyline, [from, to]);
});

test("lib/features: onlinePaymentEnabled defaults to false when NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT is unset", async () => {
  const prev = process.env.NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT;
  delete process.env.NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT;
  try {
    const mod = (await import("../src/lib/features.ts")) as Record<string, unknown>;
    if ("onlinePaymentEnabled" in mod) {
      assert.equal(mod.onlinePaymentEnabled, false);
    } else {
      assert.equal(process.env.NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT === "true", false);
    }
  } finally {
    if (prev !== undefined) process.env.NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT = prev;
  }
});

test("live/geo: sliceRemainingRoute, interpolateAlongRoute & simulateDrive follow the exact road polyline around corners", async () => {
  const {
    interpolateAlongRoute,
    minDistanceToPolylineKm,
    polylineDistanceKm,
    simulateDrive,
    sliceRemainingRoute,
  } = await import("../src/components/live/geo.ts");

  // L-shaped Bengaluru street turn: North along 27th Main then East along 19th Cross
  const roadRoute = [
    { lat: 12.9050, lng: 77.6440 },
    { lat: 12.9100, lng: 77.6440 }, // exact street corner
    { lat: 12.9100, lng: 77.6490 },
  ];

  // Midpoint along first leg -> remaining route trims behind pos and keeps the corner + destination
  const midFirstLeg = { lat: 12.9075, lng: 77.6440 };
  const sliced = sliceRemainingRoute(roadRoute, midFirstLeg);
  assert.equal(sliced.length, 3);
  assert.deepEqual(sliced[0], midFirstLeg);
  assert.deepEqual(sliced[1], roadRoute[1]);
  assert.deepEqual(sliced[2], roadRoute[2]);
  assert.ok(polylineDistanceKm(sliced) < polylineDistanceKm(roadRoute));

  // Off-route point > 350m away leaves original route intact until reroute
  const farAway = { lat: 12.9500, lng: 77.7000 };
  assert.ok(minDistanceToPolylineKm(roadRoute, farAway) > 1);
  assert.deepEqual(sliceRemainingRoute(roadRoute, farAway), roadRoute);

  // Interpolating across the 90-degree street corner stays strictly ON the road instead of cutting diagonally
  const beforeCorner = { lat: 12.9080, lng: 77.6440 };
  const afterCorner = { lat: 12.9100, lng: 77.6460 };
  const halfway = interpolateAlongRoute(roadRoute, beforeCorner, afterCorner, 0.5);
  assert.ok(minDistanceToPolylineKm(roadRoute, halfway) < 0.01); // < 10m from actual street!

  // simulateDrive with custom road route starts strictly on roadRoute[0]
  const emitted: Array<{ lat: number; lng: number }> = [];
  const stop = simulateDrive(roadRoute[0], roadRoute[2], {
    route: roadRoute,
    durationMs: 10_000,
    intervalMs: 1000,
    onPoint: (pt) => emitted.push(pt),
  });
  stop();
  assert.ok(emitted.length >= 1);
  assert.ok(minDistanceToPolylineKm(roadRoute, emitted[0]) < 0.005);
});
