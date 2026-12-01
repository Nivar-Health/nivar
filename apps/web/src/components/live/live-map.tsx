"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Navigation } from "lucide-react";
import { encodeDigipin, type RouteEtaResult } from "@/lib/maps";
import { cn } from "@/lib/utils";
import {
  etaMinutes,
  formatDistance,
  haversineKm,
  minDistanceToPolylineKm,
  polylineDistanceKm,
  sliceRemainingRoute,
  type LatLng,
} from "./geo";
import { GOOGLE_MAPS_BROWSER_KEY } from "./google-maps-loader";

export {
  buildRoute,
  etaMinutes,
  formatDistance,
  haversineKm,
  interpolateAlongRoute,
  minDistanceToPolylineKm,
  polylineDistanceKm,
  simulateDrive,
  sliceRemainingRoute,
} from "./geo";
export type { DriveOptions, LatLng } from "./geo";
export { fetchRoadRoute } from "./route-fetch";

export type LiveMapProps = {
  home: LatLng & { label?: string };
  nurse?: LatLng | null;
  nurseName?: string;
  /** Map height (px or CSS length). Default 320. */
  height?: number | string;
  /** Show the distance / ETA chip when the nurse position is known. Default true. */
  showEta?: boolean;
  /**
   * On touch screens, let a finger on the map scroll the page instead of panning the map, so the map
   * never traps a page it sits in the middle of. The map already refits itself to keep the nurse and
   * the home in view; the zoom buttons stay, at a size a thumb can hit. Default false.
   */
  touchScrollsPage?: boolean;
  /** Smaller marker names and chip text, for dense staff screens. Default false (14px). */
  dense?: boolean;
  className?: string;
};

/** Touches pass through the map surface and its markers; Leaflet's controls keep their own taps. */
const TOUCH_SCROLLS_PAGE =
  "pointer-coarse:[&_.leaflet-container]:pointer-events-none! pointer-coarse:[&_.leaflet-container]:touch-auto! pointer-coarse:[&_.leaflet-marker-icon]:pointer-events-none! pointer-coarse:[&_.leaflet-bar_a]:size-11! pointer-coarse:[&_.leaflet-bar_a]:leading-[2.75rem]!";

/**
 * Re-fetch Google Routes traffic ETA when:
 *  - No road-snapped polyline yet and nurse moved >= 120m, OR
 *  - Nurse deviated > 80m off the active road polyline (real-world detour), OR
 *  - >= 60s elapsed (live Bengaluru traffic refresh).
 */
const ETA_MIN_MOVE_KM = 0.12;
const ETA_OFF_ROUTE_KM = 0.08;
const ETA_MIN_INTERVAL_MS = 60_000;

function MapSkeleton({ height }: { height: number | string }) {
  return (
    <div className="relative h-full w-full overflow-hidden bg-wash" style={{ height }} aria-busy="true">
      <div
        className="absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "linear-gradient(var(--hairline) 1px, transparent 1px), linear-gradient(90deg, var(--hairline) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
        }}
      />
      <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-white/0 via-white/40 to-white/0" />
      <div className="absolute inset-0 flex items-center justify-center text-sm font-medium text-muted-foreground">
        Loading map...
      </div>
    </div>
  );
}

const LiveMapInner = dynamic(() => import("./live-map-inner"), {
  ssr: false,
  loading: () => <MapSkeleton height="100%" />,
});

const GoogleLiveMapInner = dynamic(() => import("./google-live-map-inner"), {
  ssr: false,
  loading: () => <MapSkeleton height="100%" />,
});

/**
 * Live tracking map: patient home pin, nurse avatar that glides between
 * position updates, traffic-aware two-wheeler ETA, road-snapped polyline,
 * and India Post DIGIPIN chip. Client-only (Google Maps JS with Leaflet fallback).
 */
export function LiveMap({
  home,
  nurse,
  nurseName,
  height = 320,
  showEta = true,
  touchScrollsPage = false,
  dense = false,
  className,
}: LiveMapProps) {
  const hasValidHome = Number.isFinite(home.lat) && Number.isFinite(home.lng);
  const hasValidNurse = Boolean(nurse && Number.isFinite(nurse.lat) && Number.isFinite(nurse.lng));
  const km = hasValidHome && hasValidNurse && nurse ? haversineKm(nurse, home) : null;
  const shouldFetchRoute = Boolean(hasValidHome && hasValidNurse && km !== null && km >= 0.08);
  const first = nurseName?.trim().split(/\s+/)[0];

  const [googleFailed, setGoogleFailed] = useState(false);
  const handleGoogleLoadError = useCallback(() => setGoogleFailed(true), []);
  const useGoogleMap = Boolean(GOOGLE_MAPS_BROWSER_KEY) && !googleFailed;

  const [routeState, setRouteState] = useState<{
    homeLat: number;
    homeLng: number;
    data: RouteEtaResult;
  } | null>(null);

  const lastFetchRef = useRef<{ nurse: LatLng; home: LatLng; at: number } | null>(null);
  const activePolylineRef = useRef<LatLng[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const coordsRef = useRef<{ home: LatLng; nurse: LatLng | null }>({
    home: { lat: home.lat, lng: home.lng },
    nurse: nurse ? { lat: nurse.lat, lng: nurse.lng } : null,
  });

  useEffect(() => {
    coordsRef.current = {
      home: { lat: home.lat, lng: home.lng },
      nurse: nurse ? { lat: nurse.lat, lng: nurse.lng } : null,
    };
  }, [home.lat, home.lng, nurse]);

  // Abort any in-flight ETA request and reset throttle state on unmount (StrictMode-safe)
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      lastFetchRef.current = null;
      activePolylineRef.current = null;
    };
  }, []);

  const nurseLat = nurse?.lat;
  const nurseLng = nurse?.lng;

  useEffect(() => {
    if (!shouldFetchRoute || nurseLat === undefined || nurseLng === undefined) {
      abortRef.current?.abort();
      abortRef.current = null;
      lastFetchRef.current = null;
      activePolylineRef.current = null;
      return;
    }

    const runFetch = (fromPt: LatLng, toPt: LatLng) => {
      const now = Date.now();
      const last = lastFetchRef.current;
      const movedKm = last ? haversineKm(last.nurse, fromPt) : Infinity;
      const homeChanged = last ? haversineKm(last.home, toPt) >= 0.02 : true;
      const elapsedMs = last ? now - last.at : Infinity;

      if (last && !homeChanged && elapsedMs < ETA_MIN_INTERVAL_MS) {
        const currentPoly = activePolylineRef.current;
        if (currentPoly && currentPoly.length >= 3) {
          // Stay locked onto the active Google road polyline while the nurse remains on-road (< 80m).
          if (minDistanceToPolylineKm(currentPoly, fromPt) <= ETA_OFF_ROUTE_KM) {
            return;
          }
        } else if (movedKm < ETA_MIN_MOVE_KM) {
          return;
        }
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      lastFetchRef.current = { nurse: fromPt, home: toPt, at: now };
      const seq = ++reqSeqRef.current;

      const params = new URLSearchParams({
        fromLat: String(fromPt.lat),
        fromLng: String(fromPt.lng),
        toLat: String(toPt.lat),
        toLng: String(toPt.lng),
        mode: "two_wheeler",
      });

      fetch(`/api/maps/eta?${params.toString()}`, { signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<RouteEtaResult>) : null))
        .then((data) => {
          if (controller.signal.aborted || seq !== reqSeqRef.current || !data) return;
          if (typeof data.durationMin === "number" && Number.isFinite(data.durationMin)) {
            activePolylineRef.current = data.polyline && data.polyline.length >= 3 ? data.polyline : null;
            setRouteState({
              homeLat: toPt.lat,
              homeLng: toPt.lng,
              data,
            });
          }
        })
        .catch(() => {
          // Keep instant Haversine ETA seamlessly on network/abort errors
        });
    };

    runFetch({ lat: nurseLat, lng: nurseLng }, { lat: home.lat, lng: home.lng });
  }, [shouldFetchRoute, nurseLat, nurseLng, home.lat, home.lng]);

  // Also refresh live traffic ETA every 60s if nurse pauses at a traffic signal
  useEffect(() => {
    if (!shouldFetchRoute) return;
    const interval = setInterval(() => {
      const cur = coordsRef.current;
      if (!cur.nurse) return;
      const last = lastFetchRef.current;
      if (last && Date.now() - last.at < ETA_MIN_INTERVAL_MS) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      lastFetchRef.current = { nurse: cur.nurse, home: cur.home, at: Date.now() };
      const seq = ++reqSeqRef.current;

      const params = new URLSearchParams({
        fromLat: String(cur.nurse.lat),
        fromLng: String(cur.nurse.lng),
        toLat: String(cur.home.lat),
        toLng: String(cur.home.lng),
        mode: "two_wheeler",
      });

      fetch(`/api/maps/eta?${params.toString()}`, { signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<RouteEtaResult>) : null))
        .then((data) => {
          if (controller.signal.aborted || seq !== reqSeqRef.current || !data) return;
          if (typeof data.durationMin === "number" && Number.isFinite(data.durationMin)) {
            activePolylineRef.current = data.polyline && data.polyline.length >= 3 ? data.polyline : null;
            setRouteState({
              homeLat: cur.home.lat,
              homeLng: cur.home.lng,
              data,
            });
          }
        })
        .catch(() => {
          // Keep current ETA cleanly
        });
    }, ETA_MIN_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [shouldFetchRoute]);

  const route =
    shouldFetchRoute && routeState && routeState.homeLat === home.lat && routeState.homeLng === home.lng
      ? routeState.data
      : null;

  // Compute remaining road distance and scaled ETA smoothly along the active street polyline
  const { etaMin, displayDistKm } = useMemo(() => {
    if (route && nurse && route.polyline && route.polyline.length >= 3) {
      const fullKm = polylineDistanceKm(route.polyline);
      const remainingPoly = sliceRemainingRoute(route.polyline, nurse);
      const remKm = polylineDistanceKm(remainingPoly);
      if (fullKm > 0.05 && remKm > 0) {
        const ratio = Math.min(1, remKm / fullKm);
        return {
          displayDistKm: Math.min(route.distanceKm, Math.max(km ?? 0, remKm)),
          etaMin: Math.max(1, Math.round(route.durationMin * ratio)),
        };
      }
    }
    return {
      etaMin: route?.durationMin ?? (km !== null ? etaMinutes(km) : 0),
      displayDistKm: route?.distanceKm ?? km,
    };
  }, [route, nurse, km]);
  const homeDigipin = useMemo(
    () => (hasValidHome ? encodeDigipin(home.lat, home.lng) : null),
    [hasValidHome, home.lat, home.lng],
  );

  return (
    <div
      className={cn(
        "relative isolate overflow-hidden rounded-2xl border border-border bg-muted",
        touchScrollsPage && !useGoogleMap && TOUCH_SCROLLS_PAGE,
        className,
      )}
      style={{ height }}
    >
      {useGoogleMap ? (
        <GoogleLiveMapInner
          home={home}
          nurse={nurse}
          nurseName={nurseName}
          routePoints={route?.polyline}
          height="100%"
          dense={dense}
          touchScrollsPage={touchScrollsPage}
          onLoadError={handleGoogleLoadError}
        />
      ) : (
        <LiveMapInner
          home={home}
          nurse={nurse}
          nurseName={nurseName}
          routePoints={route?.polyline}
          height="100%"
          dense={dense}
        />
      )}
      {showEta && km !== null && (
        <div className="pointer-events-none absolute top-3 left-3 z-[500] flex items-center gap-2.5 rounded-xl border border-border bg-card/95 px-3 py-2 shadow-soft backdrop-blur">
          <span className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Navigation className="size-3.5" />
          </span>
          <div className="leading-tight">
            {km < 0.08 ? (
              <div className="text-sm font-semibold text-foreground">{first ?? "Nurse"} has arrived</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground tabular-nums">
                  <span>{etaMin} min away</span>
                  {route?.trafficAware && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-1.5 py-0.5 text-[10px] font-semibold tracking-tight text-success">
                      <span className="size-1.5 rounded-full bg-success" aria-hidden />
                      Live traffic
                    </span>
                  )}
                </div>
                <div className={cn("text-muted-foreground tabular-nums", dense ? "text-[11px]" : "text-sm")}>
                  {first ? `${first} is ` : ""}
                  {displayDistKm !== null ? formatDistance(displayDistKm) : ""} from home
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {homeDigipin && (
        <div className="pointer-events-none absolute bottom-7 left-3 z-[500] inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-card/90 px-2.5 py-1 shadow-soft backdrop-blur sm:bottom-3">
          <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">DIGIPIN</span>
          <span className={cn("font-mono font-semibold tracking-wide text-foreground", dense ? "text-[11px]" : "text-xs")}>
            {homeDigipin}
          </span>
        </div>
      )}
    </div>
  );
}
