"use client";

import "leaflet/dist/leaflet.css";
import "./live-map.css";

import { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import { MapContainer, Marker, TileLayer, ZoomControl, useMap } from "react-leaflet";
import { interpolateAlongRoute, sliceRemainingRoute, type LatLng } from "./geo";

export type LiveMapInnerProps = {
  home: LatLng & { label?: string };
  nurse?: LatLng | null;
  nurseName?: string;
  /** Optional road-snapped polyline points from Google Routes API (>= 3 points renders solid route). */
  routePoints?: LatLng[];
  height: number | string;
  /** Smaller marker labels, for staff screens with a lot on them. */
  dense?: boolean;
  className?: string;
};

/**
 * OpenStreetMap standard tiles (CARTO basemaps now require an API key and
 * serve an "API key required" placeholder without one). The tile pane is
 * softly desaturated in live-map.css for a calmer, on-brand look. Override
 * with NEXT_PUBLIC_MAP_TILE_URL (+ NEXT_PUBLIC_MAP_TILE_ATTRIBUTION) if a
 * keyed provider is available.
 */
const TILES = {
  url: process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution:
    process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION ||
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
};

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

function initials(name?: string) {
  if (!name) return "RN";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "RN";
}

function homeIcon(label?: string) {
  return L.divIcon({
    className: "nivar-icon",
    iconSize: [38, 48],
    iconAnchor: [19, 46],
    html: `<div class="nivar-home">
      <svg width="38" height="48" viewBox="0 0 38 48" aria-hidden="true">
        <path d="M19 47c-1-1.6-15-17.4-15-28.2C4 9.9 10.7 3 19 3s15 6.9 15 15.8C34 29.6 20 45.4 19 47z" style="fill: var(--primary); stroke: var(--primary-foreground)" stroke-width="2.5"/>
        <g transform="translate(10.5 10)" fill="none" style="stroke: var(--primary-foreground)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M1.5 7.5 8.5 1.6l7 5.9"/>
          <path d="M3.4 6.2V15h10.2V6.2"/>
          <path d="M7 15v-4.2h3V15"/>
        </g>
      </svg>
      ${label ? `<span class="nivar-home__label">${escapeHtml(label)}</span>` : ""}
    </div>`,
  });
}

function nurseIcon(name?: string) {
  return L.divIcon({
    className: "nivar-icon",
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `<div class="nivar-nurse">
      <span class="nivar-nurse__ring"></span>
      <span class="nivar-nurse__ring nivar-nurse__ring--late"></span>
      <span class="nivar-nurse__dot">${escapeHtml(initials(name))}</span>
      ${name ? `<span class="nivar-nurse__name">${escapeHtml(name)}</span>` : ""}
    </div>`,
  });
}

// Extra room below: the names hang under the markers, and the attribution sits at the bottom edge.
const FIT_PADDING = { paddingTopLeft: [56, 56] as L.PointTuple, paddingBottomRight: [56, 84] as L.PointTuple };

/** Imperative nurse marker: animates between updates without React re-renders. */
function NurseLayer({
  home,
  nurse,
  nurseName,
  routePoints,
}: {
  home: LatLng;
  nurse: LatLng;
  nurseName?: string;
  routePoints?: LatLng[];
}) {
  const map = useMap();
  const markerRef = useRef<L.Marker | null>(null);
  const dashedLineRef = useRef<L.Polyline | null>(null);
  const roadLineRef = useRef<L.Polyline | null>(null);
  const validRouteRef = useRef<LatLng[]>([]);
  const hasRoadRouteRef = useRef(false);
  const animRef = useRef<number>(0);
  const fittedRef = useRef(false);
  const lastRefitRef = useRef(0);

  // Create nurse marker and fallback dashed connector once.
  useEffect(() => {
    const marker = L.marker([nurse.lat, nurse.lng], { icon: nurseIcon(nurseName), zIndexOffset: 1000, keyboard: false });
    const dashedLine = L.polyline(
      [
        [nurse.lat, nurse.lng],
        [home.lat, home.lng],
      ],
      // Coloured by .nivar-route in live-map.css, so it follows the palette.
      { className: "nivar-route", weight: 3, opacity: 0.7, dashArray: "2 9", lineCap: "round", interactive: false },
    );
    dashedLine.addTo(map);
    marker.addTo(map);
    markerRef.current = marker;
    dashedLineRef.current = dashedLine;
    return () => {
      cancelAnimationFrame(animRef.current);
      marker.remove();
      dashedLine.remove();
      roadLineRef.current?.remove();
      markerRef.current = null;
      dashedLineRef.current = null;
      roadLineRef.current = null;
      validRouteRef.current = [];
      hasRoadRouteRef.current = false;
    };
    // Layers are created once; position/name/route updates are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  useEffect(() => {
    markerRef.current?.setIcon(nurseIcon(nurseName));
  }, [nurseName]);

  // Swap smoothly between road-snapped route polyline (>= 3 points) and 2-point dashed connector.
  useEffect(() => {
    const validPoints =
      routePoints && routePoints.length >= 3
        ? routePoints.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        : [];

    if (validPoints.length >= 3) {
      validRouteRef.current = validPoints;
      const curLL = markerRef.current?.getLatLng();
      const trimmed = curLL
        ? sliceRemainingRoute(validPoints, { lat: curLL.lat, lng: curLL.lng })
        : validPoints;
      const latLngs: L.LatLngTuple[] = trimmed.map((p) => [p.lat, p.lng]);
      hasRoadRouteRef.current = true;
      if (dashedLineRef.current && map.hasLayer(dashedLineRef.current)) {
        dashedLineRef.current.remove();
      }
      if (roadLineRef.current) {
        roadLineRef.current.setLatLngs(latLngs);
        if (!map.hasLayer(roadLineRef.current)) {
          roadLineRef.current.addTo(map);
        }
      } else {
        const roadLine = L.polyline(latLngs, {
          color: "#014c5e",
          weight: 4,
          opacity: 0.85,
          lineCap: "round",
          lineJoin: "round",
          interactive: false,
        });
        roadLine.addTo(map);
        roadLineRef.current = roadLine;
      }
    } else {
      validRouteRef.current = [];
      hasRoadRouteRef.current = false;
      if (roadLineRef.current) {
        roadLineRef.current.remove();
        roadLineRef.current = null;
      }
      const dashedLine = dashedLineRef.current;
      const marker = markerRef.current;
      if (dashedLine && marker) {
        dashedLine.setLatLngs([marker.getLatLng(), L.latLng(home.lat, home.lng)]);
        if (!map.hasLayer(dashedLine)) {
          dashedLine.addTo(map);
        }
      }
    }
  }, [routePoints, home.lat, home.lng, map]);

  // Animate to each new position along the active road polyline and keep both points in view.
  useEffect(() => {
    const marker = markerRef.current;
    const dashedLine = dashedLineRef.current;
    if (!marker || !dashedLine) return;
    const fromLL = marker.getLatLng();
    const fromPt: LatLng = { lat: fromLL.lat, lng: fromLL.lng };
    const toPt: LatLng = { lat: nurse.lat, lng: nurse.lng };
    const to = L.latLng(nurse.lat, nurse.lng);
    const homeLL = L.latLng(home.lat, home.lng);
    cancelAnimationFrame(animRef.current);

    const bounds = L.latLngBounds([to, homeLL]);
    if (!fittedRef.current) {
      fittedRef.current = true;
      map.invalidateSize({ pan: false });
      map.fitBounds(bounds, { ...FIT_PADDING, maxZoom: 16, animate: false });
    } else {
      const outOfView = !map.getBounds().pad(-0.08).contains(to) || !map.getBounds().contains(homeLL);
      // Zoom in step by step as the nurse closes in, at most every few seconds so the map stays calm.
      const canZoomIn =
        map.getBoundsZoom(bounds, false, L.point(FIT_PADDING.paddingTopLeft).add(FIT_PADDING.paddingBottomRight)) >= map.getZoom() + 1 &&
        performance.now() - lastRefitRef.current > 4000;
      if (outOfView || canZoomIn) {
        lastRefitRef.current = performance.now();
        map.fitBounds(bounds, { ...FIT_PADDING, maxZoom: 17, animate: true, duration: 0.8 });
      }
    }

    // Once the nurse is at the door, the markers overlap: hide the home label.
    const near = to.distanceTo(homeLL) < 150;
    map.getContainer().classList.toggle("nivar-map--near", near);

    const updateActiveLine = (pos: LatLng) => {
      if (hasRoadRouteRef.current && roadLineRef.current && validRouteRef.current.length >= 3) {
        const remaining = sliceRemainingRoute(validRouteRef.current, pos);
        roadLineRef.current.setLatLngs(remaining.map((pt) => [pt.lat, pt.lng] as L.LatLngTuple));
      } else if (!hasRoadRouteRef.current) {
        dashedLine.setLatLngs([L.latLng(pos.lat, pos.lng), homeLL]);
      }
    };

    const dist = fromLL.distanceTo(to);
    // Jumps over ~5 km are teleports (e.g. first fix); don't animate across the city.
    if (dist < 1 || dist > 5000) {
      marker.setLatLng(to);
      updateActiveLine(toPt);
      return;
    }
    const start = performance.now();
    const duration = 820;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const pt = interpolateAlongRoute(validRouteRef.current, fromPt, toPt, e);
      marker.setLatLng(L.latLng(pt.lat, pt.lng));
      updateActiveLine(pt);
      if (t < 1) animRef.current = requestAnimationFrame(step);
    };
    animRef.current = requestAnimationFrame(step);
  }, [nurse.lat, nurse.lng, home.lat, home.lng, map]);

  return null;
}

/** Keeps Leaflet's cached size in sync with the container (dynamic layouts, tabs, panels). */
function SizeWatcher() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

/** Centres on home when there is no nurse position. */
function HomeOnlyView({ home, active }: { home: LatLng; active: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (active) map.setView([home.lat, home.lng], 15, { animate: false });
  }, [active, home.lat, home.lng, map]);
  return null;
}

export default function LiveMapInner({ home, nurse, nurseName, routePoints, height, dense, className }: LiveMapInnerProps) {
  const icon = useMemo(() => homeIcon(home.label), [home.label]);
  const hasNurse = !!nurse && Number.isFinite(nurse.lat) && Number.isFinite(nurse.lng);

  return (
    <div className={["nivar-map", dense && "nivar-map--dense", className].filter(Boolean).join(" ")} style={{ height }}>
      <MapContainer
        center={[home.lat, home.lng]}
        zoom={15}
        zoomControl={false}
        scrollWheelZoom={false}
        attributionControl
        style={{ height: "100%", width: "100%", borderRadius: "inherit" }}
      >
        <TileLayer url={TILES.url} attribution={TILES.attribution} maxZoom={19} />
        <SizeWatcher />
        <ZoomControl position="bottomright" />
        <Marker position={[home.lat, home.lng]} icon={icon} keyboard={false} />
        {hasNurse && nurse ? (
          <NurseLayer home={home} nurse={nurse} nurseName={nurseName} routePoints={routePoints} />
        ) : null}
        <HomeOnlyView home={home} active={!hasNurse} />
      </MapContainer>
    </div>
  );
}
