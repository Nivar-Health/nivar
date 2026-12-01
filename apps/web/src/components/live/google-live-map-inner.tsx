"use client";

import "@/components/live/live-map.css";

import { useEffect, useRef, useState } from "react";
import { haversineKm, interpolateAlongRoute, sliceRemainingRoute, type LatLng } from "./geo";
import {
  createHtmlMarkerOverlay,
  GOOGLE_MAPS_BROWSER_KEY,
  loadGoogleMapsJs,
  NIVAR_GOOGLE_MAP_STYLES,
  onGoogleMapsAuthFailure,
  type GoogleMapsEventListener,
  type GoogleMapsLatLngBounds,
  type GoogleMapsMap,
  type GoogleMapsNamespace,
  type GoogleMapsPolyline,
  type HtmlMarkerOverlayHandle,
} from "./google-maps-loader";
import type { LiveMapInnerProps } from "./live-map-inner";

export type GoogleLiveMapInnerProps = LiveMapInnerProps & {
  touchScrollsPage?: boolean;
  onLoadError?: () => void;
};

const FALLBACK_CENTER: LatLng = { lat: 12.9121, lng: 77.6446 };
const FIT_PADDING = { top: 64, right: 56, bottom: 88, left: 56 };
const INITIAL_MAX_ZOOM = 16;
const REFIT_MAX_ZOOM = 17;
const HOME_ONLY_ZOOM = 15;
const GLIDE_DURATION_MS = 820;
const REFIT_COOLDOWN_MS = 4_000;
const NEAR_HOME_METERS = 150;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

function initials(name?: string): string {
  if (!name) return "RN";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "RN";
}

function homeHtml(label?: string): string {
  return `<div class="nivar-home">
    <svg width="38" height="48" viewBox="0 0 38 48" aria-hidden="true">
      <path d="M19 47c-1-1.6-15-17.4-15-28.2C4 9.9 10.7 3 19 3s15 6.9 15 15.8C34 29.6 20 45.4 19 47z" style="fill: var(--primary); stroke: var(--primary-foreground)" stroke-width="2.5"/>
      <g transform="translate(10.5 10)" fill="none" style="stroke: var(--primary-foreground)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
        <path d="M1.5 7.5 8.5 1.6l7 5.9"/>
        <path d="M3.4 6.2V15h10.2V6.2"/>
        <path d="M7 15v-4.2h3V15"/>
      </g>
    </svg>
    ${label ? `<span class="nivar-home__label">${escapeHtml(label)}</span>` : ""}
  </div>`;
}

function nurseHtml(name?: string): string {
  return `<div class="nivar-nurse">
    <span class="nivar-nurse__ring"></span>
    <span class="nivar-nurse__ring nivar-nurse__ring--late"></span>
    <span class="nivar-nurse__dot">${escapeHtml(initials(name))}</span>
    ${name ? `<span class="nivar-nurse__name">${escapeHtml(name)}</span>` : ""}
  </div>`;
}

function isPointInPaddedBounds(bounds: GoogleMapsLatLngBounds, pt: LatLng, padFraction: number): boolean {
  const ne = bounds.getNorthEast();
  const sw = bounds.getSouthWest();
  const latSpan = ne.lat() - sw.lat();
  const lngSpan = ne.lng() - sw.lng();
  const minLat = sw.lat() + latSpan * padFraction;
  const maxLat = ne.lat() - latSpan * padFraction;
  const minLng = sw.lng() + lngSpan * padFraction;
  const maxLng = ne.lng() - lngSpan * padFraction;
  if (minLat >= maxLat || minLng >= maxLng) return bounds.contains(pt);
  return pt.lat >= minLat && pt.lat <= maxLat && pt.lng >= minLng && pt.lng <= maxLng;
}

function estimateBoundsZoom(
  a: LatLng,
  b: LatLng,
  containerWidth: number,
  containerHeight: number,
  maxZoom: number,
): number {
  const availW = Math.max(64, containerWidth - FIT_PADDING.left - FIT_PADDING.right);
  const availH = Math.max(64, containerHeight - FIT_PADDING.top - FIT_PADDING.bottom);
  const latRad = (lat: number) => {
    const sin = Math.sin((lat * Math.PI) / 180);
    const radX2 = Math.log((1 + sin) / (1 - sin)) / 2;
    return Math.max(Math.min(radX2, Math.PI), -Math.PI) / 2;
  };
  const latFraction = Math.abs(latRad(a.lat) - latRad(b.lat)) / Math.PI;
  const lngFraction = Math.abs(a.lng - b.lng) / 360;
  const latZoom = latFraction > 1e-7 ? Math.floor(Math.log2(availH / 256 / latFraction)) : maxZoom;
  const lngZoom = lngFraction > 1e-7 ? Math.floor(Math.log2(availW / 256 / lngFraction)) : maxZoom;
  return Math.min(latZoom, lngZoom, maxZoom);
}

type MapContext = {
  map: GoogleMapsMap;
  gmaps: GoogleMapsNamespace;
};

export default function GoogleLiveMapInner({
  home,
  nurse,
  nurseName,
  routePoints,
  height,
  dense,
  className,
  touchScrollsPage = false,
  onLoadError,
}: GoogleLiveMapInnerProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const [ctx, setCtx] = useState<MapContext | null>(null);

  const onLoadErrorRef = useRef(onLoadError);
  useEffect(() => {
    onLoadErrorRef.current = onLoadError;
  }, [onLoadError]);

  const safeHomeLat = Number.isFinite(home.lat) ? home.lat : FALLBACK_CENTER.lat;
  const safeHomeLng = Number.isFinite(home.lng) ? home.lng : FALLBACK_CENTER.lng;
  const hasNurse = Boolean(nurse && Number.isFinite(nurse.lat) && Number.isFinite(nurse.lng));
  const nurseLat = hasNurse && nurse ? nurse.lat : null;
  const nurseLng = hasNurse && nurse ? nurse.lng : null;

  const initialCenterRef = useRef<LatLng>({ lat: safeHomeLat, lng: safeHomeLng });
  const initialTouchScrollsRef = useRef(touchScrollsPage);

  // Imperative overlay & polyline refs
  const homeOverlayRef = useRef<HtmlMarkerOverlayHandle | null>(null);
  const nurseOverlayRef = useRef<HtmlMarkerOverlayHandle | null>(null);
  const dashedLineRef = useRef<GoogleMapsPolyline | null>(null);
  const roadLineRef = useRef<GoogleMapsPolyline | null>(null);
  const validRouteRef = useRef<LatLng[]>([]);
  const hasRoadRouteRef = useRef(false);
  const animFrameRef = useRef<number>(0);
  const fittedRef = useRef(false);
  const lastRefitRef = useRef(0);
  const zoomClampListenerRef = useRef<GoogleMapsEventListener | null>(null);
  const zoomClampTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 1. Load Google Maps JS & create map instance once
  useEffect(() => {
    let cancelled = false;
    let mapInstance: GoogleMapsMap | null = null;
    let gmapsRef: GoogleMapsNamespace | null = null;
    let ro: ResizeObserver | null = null;

    const triggerFallback = () => {
      if (!cancelled) {
        onLoadErrorRef.current?.();
      }
    };

    const unsubAuth = onGoogleMapsAuthFailure(triggerFallback);

    loadGoogleMapsJs(GOOGLE_MAPS_BROWSER_KEY)
      .then((gmaps) => {
        if (cancelled) return;
        const container = mapDivRef.current;
        if (!container) return;

        try {
          const map = new gmaps.Map(container, {
            center: initialCenterRef.current,
            zoom: HOME_ONLY_ZOOM,
            styles: NIVAR_GOOGLE_MAP_STYLES,
            gestureHandling: initialTouchScrollsRef.current ? "cooperative" : "greedy",
            zoomControl: true,
            zoomControlOptions: { position: gmaps.ControlPosition.RIGHT_BOTTOM },
            streetViewControl: false,
            mapTypeControl: false,
            fullscreenControl: false,
            clickableIcons: false,
            backgroundColor: "#f4f7f7",
          });

          mapInstance = map;
          gmapsRef = gmaps;

          if (typeof ResizeObserver !== "undefined") {
            ro = new ResizeObserver(() => {
              gmaps.event.trigger(map, "resize");
            });
            ro.observe(container);
          }

          setCtx({ map, gmaps });
        } catch {
          triggerFallback();
        }
      })
      .catch(() => {
        triggerFallback();
      });

    return () => {
      cancelled = true;
      unsubAuth();
      cancelAnimationFrame(animFrameRef.current);
      zoomClampListenerRef.current?.remove();
      zoomClampListenerRef.current = null;
      if (zoomClampTimerRef.current) {
        clearTimeout(zoomClampTimerRef.current);
        zoomClampTimerRef.current = null;
      }
      ro?.disconnect();
      homeOverlayRef.current?.destroy();
      homeOverlayRef.current = null;
      nurseOverlayRef.current?.destroy();
      nurseOverlayRef.current = null;
      dashedLineRef.current?.setMap(null);
      dashedLineRef.current = null;
      roadLineRef.current?.setMap(null);
      roadLineRef.current = null;
      validRouteRef.current = [];
      hasRoadRouteRef.current = false;
      fittedRef.current = false;
      if (mapInstance && gmapsRef) {
        gmapsRef.event.clearInstanceListeners(mapInstance);
      }
      setCtx(null);
    };
  }, []);

  // 2. Keep gestureHandling in sync with touchScrollsPage
  useEffect(() => {
    if (!ctx) return;
    ctx.map.setOptions({
      gestureHandling: touchScrollsPage ? "cooperative" : "greedy",
    });
  }, [ctx, touchScrollsPage]);

  // 3. Home marker overlay lifecycle & updates
  useEffect(() => {
    if (!ctx) return;
    const overlay = createHtmlMarkerOverlay(ctx.gmaps, {
      position: { lat: safeHomeLat, lng: safeHomeLng },
      content: homeHtml(home.label),
      anchor: [19, 46],
      pane: "overlayMouseTarget",
      zIndex: 100,
    });
    overlay.setMap(ctx.map);
    homeOverlayRef.current = overlay;

    return () => {
      overlay.destroy();
      if (homeOverlayRef.current === overlay) {
        homeOverlayRef.current = null;
      }
    };
    // Created once per map instance; position and label updates run below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx]);

  useEffect(() => {
    homeOverlayRef.current?.setPosition(safeHomeLat, safeHomeLng);
  }, [safeHomeLat, safeHomeLng]);

  useEffect(() => {
    homeOverlayRef.current?.setContent(homeHtml(home.label));
  }, [home.label]);

  // 4. Center on home when no nurse is present
  useEffect(() => {
    if (!ctx || hasNurse) return;
    wrapperRef.current?.classList.remove("nivar-map--near");
    ctx.map.setCenter({ lat: safeHomeLat, lng: safeHomeLng });
    ctx.map.setZoom(HOME_ONLY_ZOOM);
  }, [ctx, hasNurse, safeHomeLat, safeHomeLng]);

  // 5. Nurse overlay + fallback dotted connector lifecycle (when nurse presence toggles)
  useEffect(() => {
    if (!ctx || !hasNurse || nurseLat === null || nurseLng === null) {
      cancelAnimationFrame(animFrameRef.current);
      zoomClampListenerRef.current?.remove();
      zoomClampListenerRef.current = null;
      if (zoomClampTimerRef.current) {
        clearTimeout(zoomClampTimerRef.current);
        zoomClampTimerRef.current = null;
      }
      nurseOverlayRef.current?.destroy();
      nurseOverlayRef.current = null;
      dashedLineRef.current?.setMap(null);
      dashedLineRef.current = null;
      roadLineRef.current?.setMap(null);
      roadLineRef.current = null;
      validRouteRef.current = [];
      hasRoadRouteRef.current = false;
      fittedRef.current = false;
      return;
    }

    const { map, gmaps } = ctx;
    const nurseOverlay = createHtmlMarkerOverlay(gmaps, {
      position: { lat: nurseLat, lng: nurseLng },
      content: nurseHtml(nurseName),
      anchor: [22, 22],
      pane: "overlayMouseTarget",
      zIndex: 1000,
    });
    nurseOverlay.setMap(map);
    nurseOverlayRef.current = nurseOverlay;

    const dashedLine = new gmaps.Polyline({
      map: hasRoadRouteRef.current ? null : map,
      path: [
        { lat: nurseLat, lng: nurseLng },
        { lat: safeHomeLat, lng: safeHomeLng },
      ],
      strokeColor: "#014c5e",
      strokeOpacity: 0,
      strokeWeight: 0,
      geodesic: false,
      clickable: false,
      zIndex: 15,
      icons: [
        {
          icon: {
            path: "M 0,-1 0,1",
            strokeColor: "#014c5e",
            strokeOpacity: 0.7,
            strokeWeight: 3,
            scale: 3,
          },
          offset: "0",
          repeat: "12px",
        },
      ],
    });
    dashedLineRef.current = dashedLine;

    return () => {
      cancelAnimationFrame(animFrameRef.current);
      zoomClampListenerRef.current?.remove();
      zoomClampListenerRef.current = null;
      if (zoomClampTimerRef.current) {
        clearTimeout(zoomClampTimerRef.current);
        zoomClampTimerRef.current = null;
      }
      nurseOverlay.destroy();
      dashedLine.setMap(null);
      roadLineRef.current?.setMap(null);
      nurseOverlayRef.current = null;
      dashedLineRef.current = null;
      roadLineRef.current = null;
      hasRoadRouteRef.current = false;
      fittedRef.current = false;
    };
    // Created once per map + nurse presence; position/name/route updates are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, hasNurse]);

  // 6. Keep nurse badge name synced
  useEffect(() => {
    nurseOverlayRef.current?.setContent(nurseHtml(nurseName));
  }, [nurseName]);

  // 7. Swap smoothly between road-snapped route polyline (>= 3 points) and dotted connector
  useEffect(() => {
    if (!ctx || !hasNurse) return;
    const { map, gmaps } = ctx;
    const validPoints =
      routePoints && routePoints.length >= 3
        ? routePoints.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        : [];

    if (validPoints.length >= 3) {
      validRouteRef.current = validPoints;
      const currentPos = nurseOverlayRef.current?.getPosition();
      const trimmed = currentPos ? sliceRemainingRoute(validPoints, currentPos) : validPoints;
      const path = trimmed.map((p) => ({ lat: p.lat, lng: p.lng }));
      hasRoadRouteRef.current = true;
      dashedLineRef.current?.setMap(null);

      if (roadLineRef.current) {
        roadLineRef.current.setPath(path);
        if (!roadLineRef.current.getMap()) {
          roadLineRef.current.setMap(map);
        }
      } else {
        roadLineRef.current = new gmaps.Polyline({
          map,
          path,
          strokeColor: "#014c5e",
          strokeOpacity: 0.88,
          strokeWeight: 4,
          geodesic: false,
          clickable: false,
          zIndex: 20,
        });
      }
    } else {
      validRouteRef.current = [];
      hasRoadRouteRef.current = false;
      if (roadLineRef.current) {
        roadLineRef.current.setMap(null);
        roadLineRef.current = null;
      }
      const dashedLine = dashedLineRef.current;
      const overlay = nurseOverlayRef.current;
      if (dashedLine && overlay) {
        dashedLine.setPath([overlay.getPosition(), { lat: safeHomeLat, lng: safeHomeLng }]);
        if (!dashedLine.getMap()) {
          dashedLine.setMap(map);
        }
      }
    }
  }, [ctx, hasNurse, routePoints, safeHomeLat, safeHomeLng]);

  // 8. Smooth road-snapped nurse glide animation, smart camera fitting, and near-home label toggle
  useEffect(() => {
    if (!ctx || !hasNurse || nurseLat === null || nurseLng === null) return;
    const overlay = nurseOverlayRef.current;
    const dashedLine = dashedLineRef.current;
    if (!overlay || !dashedLine) return;

    const { map, gmaps } = ctx;
    const from = overlay.getPosition();
    const to: LatLng = { lat: nurseLat, lng: nurseLng };
    const homePt: LatLng = { lat: safeHomeLat, lng: safeHomeLng };

    cancelAnimationFrame(animFrameRef.current);

    const fitBoundsWithCap = (maxZoom: number) => {
      const bounds = new gmaps.LatLngBounds();
      bounds.extend(to);
      bounds.extend(homePt);

      zoomClampListenerRef.current?.remove();
      if (zoomClampTimerRef.current) {
        clearTimeout(zoomClampTimerRef.current);
        zoomClampTimerRef.current = null;
      }

      zoomClampListenerRef.current = gmaps.event.addListenerOnce(map, "bounds_changed", () => {
        zoomClampListenerRef.current = null;
        if (zoomClampTimerRef.current) {
          clearTimeout(zoomClampTimerRef.current);
          zoomClampTimerRef.current = null;
        }
        const currentZoom = map.getZoom();
        if (typeof currentZoom === "number" && currentZoom > maxZoom) {
          map.setZoom(maxZoom);
        }
      });

      // Ensure a no-op fitBounds never leaves a stale bounds_changed listener attached
      zoomClampTimerRef.current = setTimeout(() => {
        zoomClampTimerRef.current = null;
        zoomClampListenerRef.current?.remove();
        zoomClampListenerRef.current = null;
      }, 1_200);

      map.fitBounds(bounds, FIT_PADDING);
    };

    if (!fittedRef.current) {
      fittedRef.current = true;
      fitBoundsWithCap(INITIAL_MAX_ZOOM);
    } else {
      const currentBounds = map.getBounds();
      const outOfView =
        !currentBounds ||
        !isPointInPaddedBounds(currentBounds, to, 0.08) ||
        !currentBounds.contains(homePt);

      const containerEl = mapDivRef.current;
      const currentZoom = map.getZoom();
      const canZoomIn =
        containerEl &&
        typeof currentZoom === "number" &&
        estimateBoundsZoom(to, homePt, containerEl.clientWidth, containerEl.clientHeight, REFIT_MAX_ZOOM) >=
          currentZoom + 1 &&
        performance.now() - lastRefitRef.current > REFIT_COOLDOWN_MS;

      if (outOfView || canZoomIn) {
        lastRefitRef.current = performance.now();
        fitBoundsWithCap(REFIT_MAX_ZOOM);
      }
    }

    const near = haversineKm(to, homePt) * 1000 < NEAR_HOME_METERS;
    wrapperRef.current?.classList.toggle("nivar-map--near", near);

    const updateActiveLine = (pos: LatLng) => {
      if (hasRoadRouteRef.current && roadLineRef.current && validRouteRef.current.length >= 3) {
        const remaining = sliceRemainingRoute(validRouteRef.current, pos);
        roadLineRef.current.setPath(remaining);
      } else if (!hasRoadRouteRef.current) {
        dashedLine.setPath([pos, homePt]);
      }
    };

    const distM = haversineKm(from, to) * 1000;
    if (distM < 1 || distM > 5000) {
      overlay.setPosition(to.lat, to.lng);
      updateActiveLine(to);
      return;
    }

    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_DURATION_MS);
      const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const pt = interpolateAlongRoute(validRouteRef.current, from, to, eased);
      overlay.setPosition(pt.lat, pt.lng);
      updateActiveLine(pt);
      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(step);
      }
    };
    animFrameRef.current = requestAnimationFrame(step);
  }, [ctx, hasNurse, nurseLat, nurseLng, safeHomeLat, safeHomeLng]);

  return (
    <div
      ref={wrapperRef}
      className={["nivar-map relative z-0 h-full w-full", dense && "nivar-map--dense", className]
        .filter(Boolean)
        .join(" ")}
      style={{ height }}
    >
      <div ref={mapDivRef} className="h-full w-full" style={{ borderRadius: "inherit" }} />
      {!ctx && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-wash text-sm font-medium text-muted-foreground"
          aria-busy="true"
        >
          Loading map...
        </div>
      )}
    </div>
  );
}
