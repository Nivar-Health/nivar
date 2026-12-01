"use client";

import "@/components/live/live-map.css";

import { useEffect, useRef, useState } from "react";
import {
  createHtmlMarkerOverlay,
  GOOGLE_MAPS_BROWSER_KEY,
  loadGoogleMapsJs,
  NIVAR_GOOGLE_MAP_STYLES,
  onGoogleMapsAuthFailure,
  type GoogleMapsCircle,
  type GoogleMapsEventListener,
  type GoogleMapsInfoWindow,
  type GoogleMapsMap,
  type GoogleMapsNamespace,
  type HtmlMarkerOverlayHandle,
} from "@/components/live/google-maps-loader";
import { STATUS_META, slotLabel } from "@/lib/format";
import { populated, type Booking, type ServiceZone, type StaffMember } from "@/lib/types";
import { HSR_CENTER } from "@/lib/zones";
import type { FleetMapInnerProps } from "./fleet-map-inner";

export type GoogleFleetMapInnerProps = FleetMapInnerProps & {
  onLoadError?: () => void;
};

function nurseInitials(name?: string): string {
  if (!name) return "RN";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "RN";
}

function pinColors(b: Booking): { bg: string; ring: string; label: string } {
  if (b.highestAlertSeverity === "critical") {
    return { bg: "#a63228", ring: "#fdf3f2", label: "STAT" };
  }
  if (b.highestAlertSeverity === "warning") {
    return { bg: "#8a5200", ring: "#fbf1df", label: "WARN" };
  }
  switch (b.status) {
    case "confirmed":
      return { bg: "#6b4304", ring: "#fbf1df", label: "NEW" };
    case "assigned":
      return { bg: "#014c5e", ring: "#e4eff2", label: "ASGN" };
    case "en_route":
      return { bg: "#0b7148", ring: "#e6f2ec", label: "TRIP" };
    case "arrived":
    case "testing":
    case "consult":
      return { bg: "#016a80", ring: "#e4eff2", label: "LIVE" };
    case "reporting":
      return { bg: "#2f6db5", ring: "#e6f0fb", label: "RPT" };
    default:
      return { bg: "#4f6973", ring: "#edf4f6", label: "VISIT" };
  }
}

function createVisitPinElement(b: Booking, selected: boolean): HTMLButtonElement {
  const { bg, ring, label } = pinColors(b);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", `Visit ${b.code} - ${b.patient.name}`);
  btn.style.cssText = [
    "position:relative",
    "display:inline-flex",
    "align-items:center",
    "gap:4px",
    "padding:3px 7px",
    "border-radius:9999px",
    `background:${bg}`,
    "color:#ffffff",
    "font-size:10.5px",
    "font-weight:700",
    "line-height:1.25",
    "letter-spacing:0.01em",
    `border:2px solid ${ring}`,
    "box-shadow:0 3px 10px rgba(1,43,54,0.28)",
    "white-space:nowrap",
    "cursor:pointer",
    "font-family:inherit",
    selected ? "transform:scale(1.12)" : "",
  ]
    .filter(Boolean)
    .join(";");

  if (b.highestAlertSeverity === "critical") {
    const pulse = document.createElement("span");
    pulse.setAttribute("aria-hidden", "true");
    pulse.style.cssText =
      "position:absolute;inset:-5px;border-radius:9999px;border:2px solid #a63228;opacity:0.55;pointer-events:none;";
    btn.appendChild(pulse);
  }

  const labelEl = document.createElement("span");
  labelEl.textContent = label;
  btn.appendChild(labelEl);

  const codeEl = document.createElement("span");
  codeEl.style.cssText = "opacity:0.85;font-weight:600;";
  codeEl.textContent = b.code.replace(/^NV-/, "");
  btn.appendChild(codeEl);

  return btn;
}

function createRnPinElement(nurse: StaffMember, onVisit: boolean): HTMLButtonElement {
  const dotColor =
    nurse.dutyStatus === "off_duty"
      ? "#6c8f9a"
      : nurse.dutyStatus === "on_break"
        ? "#a86a12"
        : onVisit
          ? "#2f6db5"
          : "#14794f";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", `${nurse.name} (RN)`);
  btn.style.cssText =
    "position:relative;width:32px;height:32px;border-radius:9999px;background:#012b36;color:#f0f7f9;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;border:2px solid #ffffff;box-shadow:0 2px 8px rgba(1,43,54,0.3);cursor:pointer;padding:0;font-family:inherit;";
  btn.textContent = nurseInitials(nurse.name);

  const dot = document.createElement("span");
  dot.setAttribute("aria-hidden", "true");
  dot.style.cssText = `position:absolute;right:-2px;bottom:-2px;width:10px;height:10px;border-radius:9999px;background:${dotColor};border:2px solid #ffffff;`;
  btn.appendChild(dot);

  return btn;
}

function buildZoneInfoNode(zone: ServiceZone): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "text-xs leading-snug";
  root.style.cssText = "min-width:180px;color:#0e252c;padding:2px 2px 4px;";

  const title = document.createElement("div");
  title.style.cssText = "font-weight:600;color:#0e252c;";
  title.textContent = zone.name;
  root.appendChild(title);

  const meta = document.createElement("div");
  meta.style.cssText = "margin-top:2px;color:#4f6973;";
  meta.textContent = `${zone.isActive ? "Active coverage" : "Waitlist expansion"} · ${zone.radiusKm} km radius`;
  root.appendChild(meta);

  const pins = document.createElement("div");
  pins.style.cssText = "margin-top:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#1d3d47;";
  pins.textContent = zone.pincodes.join(", ");
  root.appendChild(pins);

  return root;
}

function buildVisitInfoNode(b: Booking, onAssign: (booking: Booking) => void): HTMLDivElement {
  const nurse = populated(b.nurse);
  const doctor = populated(b.doctor);
  const meta = STATUS_META[b.status];
  const canAssign = b.status === "confirmed" || b.status === "assigned" || b.status === "en_route";

  const root = document.createElement("div");
  root.className = "min-w-48 text-xs leading-snug";
  root.style.cssText = "min-width:200px;color:#0e252c;padding:2px 2px 4px;";

  // Header row: booking code + status badge
  const header = document.createElement("div");
  header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;";

  const code = document.createElement("span");
  code.style.cssText = "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;color:#0e252c;";
  code.textContent = b.code;
  header.appendChild(code);

  const badge = document.createElement("span");
  badge.style.cssText =
    "border-radius:4px;background:#edf3f5;padding:2px 6px;font-size:10.5px;font-weight:600;color:#27444d;";
  badge.textContent = meta?.staffLabel ?? b.status;
  header.appendChild(badge);
  root.appendChild(header);

  // Patient name + age/sex
  const patient = document.createElement("div");
  patient.style.cssText = "margin-top:4px;font-weight:600;color:#0e252c;";
  const sexInitial = b.patient.gender?.[0]?.toUpperCase() ?? "";
  patient.textContent = `${b.patient.name} (${b.patient.age}${sexInitial})`;
  root.appendChild(patient);

  // Area & slot
  const areaSlot = document.createElement("div");
  areaSlot.style.cssText = "color:#4f6973;";
  areaSlot.textContent = `${b.address.area} · ${slotLabel(b.slot)}`;
  root.appendChild(areaSlot);

  // Clinical red flag / warning + NEWS2
  if (b.highestAlertSeverity && b.highestAlertSeverity !== "none") {
    const alert = document.createElement("div");
    const isCritical = b.highestAlertSeverity === "critical";
    alert.style.cssText = `margin-top:4px;border-radius:4px;padding:2px 6px;font-weight:600;background:${
      isCritical ? "#fdf3f2" : "#fbf1df"
    };color:${isCritical ? "#a63228" : "#8a5200"};`;
    const scorePart = typeof b.news2Score === "number" ? ` · NEWS2 ${b.news2Score}` : "";
    alert.textContent = `${isCritical ? "STAT RED FLAG" : "CLINICAL WARNING"}${scorePart}`;
    root.appendChild(alert);
  }

  // Care team
  const team = document.createElement("div");
  team.style.cssText = "margin-top:6px;font-size:11px;color:#4f6973;line-height:1.45;";

  const rnLine = document.createElement("div");
  rnLine.append(document.createTextNode("RN: "));
  const rnStrong = document.createElement("strong");
  rnStrong.style.color = "#0e252c";
  rnStrong.textContent = nurse?.name ?? "Unassigned";
  rnLine.appendChild(rnStrong);
  team.appendChild(rnLine);

  const docLine = document.createElement("div");
  docLine.append(document.createTextNode("Doctor: "));
  const docStrong = document.createElement("strong");
  docStrong.style.color = "#0e252c";
  docStrong.textContent = doctor?.name ?? "Unassigned";
  docLine.appendChild(docStrong);
  team.appendChild(docLine);
  root.appendChild(team);

  // Actions row: Inspect link + live DOM-bound Assign/Reassign button
  const actions = document.createElement("div");
  actions.style.cssText = "margin-top:8px;display:flex;align-items:center;gap:8px;";

  const inspectLink = document.createElement("a");
  inspectLink.href = `/admin/bookings/${encodeURIComponent(b.id)}`;
  inspectLink.textContent = "Inspect";
  inspectLink.style.cssText =
    "display:inline-flex;height:28px;align-items:center;border-radius:6px;background:#014c5e;padding:0 10px;font-size:11px;font-weight:600;color:#ffffff;text-decoration:none;";
  actions.appendChild(inspectLink);

  if (canAssign) {
    const assignBtn = document.createElement("button");
    assignBtn.type = "button";
    assignBtn.textContent = b.nurse ? "Reassign" : "Assign";
    assignBtn.style.cssText =
      "display:inline-flex;height:28px;cursor:pointer;align-items:center;border-radius:6px;border:1px solid #d0dde0;background:#ffffff;padding:0 10px;font-size:11px;font-weight:600;color:#0e252c;font-family:inherit;";
    assignBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      onAssign(b);
    });
    actions.appendChild(assignBtn);
  }

  root.appendChild(actions);
  return root;
}

function buildRnInfoNode(nurse: StaffMember, liveBooking?: Booking): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "text-xs leading-snug";
  root.style.cssText = "min-width:170px;color:#0e252c;padding:2px 2px 4px;";

  const name = document.createElement("div");
  name.style.cssText = "font-weight:600;color:#0e252c;";
  name.textContent = `${nurse.name} (RN)`;
  root.appendChild(name);

  const statusLine = document.createElement("div");
  statusLine.style.cssText = "margin-top:2px;color:#4f6973;";
  statusLine.append(document.createTextNode("Status: "));
  const statusSpan = document.createElement("span");
  statusSpan.style.textTransform = "capitalize";
  statusSpan.textContent = (nurse.dutyStatus ?? "available").replace("_", " ");
  statusLine.appendChild(statusSpan);
  statusLine.append(document.createTextNode(` · ${nurse.activeBookings} active`));
  root.appendChild(statusLine);

  if (liveBooking) {
    const visitLine = document.createElement("div");
    visitLine.style.cssText = "margin-top:4px;color:#014c5e;font-weight:500;";
    visitLine.textContent = `On visit ${liveBooking.code} (${liveBooking.address.area})`;
    root.appendChild(visitLine);
  } else if (nurse.baseLocation?.label) {
    const hubLine = document.createElement("div");
    hubLine.style.cssText = "margin-top:4px;color:#4f6973;";
    hubLine.textContent = nurse.baseLocation.label;
    root.appendChild(hubLine);
  }

  return root;
}

type FleetMapContext = {
  map: GoogleMapsMap;
  gmaps: GoogleMapsNamespace;
  infoWindow: GoogleMapsInfoWindow;
};

export default function GoogleFleetMapInner({
  zones,
  bookings,
  nurses,
  showWaitlistZones,
  showNurses,
  selectedBookingId,
  onSelectBooking,
  onAssignBooking,
  height,
  onLoadError,
}: GoogleFleetMapInnerProps) {
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  const [ctx, setCtx] = useState<FleetMapContext | null>(null);

  const onSelectBookingRef = useRef(onSelectBooking);
  const onAssignBookingRef = useRef(onAssignBooking);
  const onLoadErrorRef = useRef(onLoadError);

  useEffect(() => {
    onSelectBookingRef.current = onSelectBooking;
  }, [onSelectBooking]);

  useEffect(() => {
    onAssignBookingRef.current = onAssignBooking;
  }, [onAssignBooking]);

  useEffect(() => {
    onLoadErrorRef.current = onLoadError;
  }, [onLoadError]);

  const lastPannedRef = useRef<{ id: string; lat: number; lng: number } | null>(null);

  // 1. Initialize Google Map & shared InfoWindow once
  useEffect(() => {
    let cancelled = false;
    let mapInstance: GoogleMapsMap | null = null;
    let gmapsRef: GoogleMapsNamespace | null = null;
    let infoWindowInstance: GoogleMapsInfoWindow | null = null;
    let mapClickListener: GoogleMapsEventListener | null = null;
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
            center: { lat: HSR_CENTER.lat, lng: HSR_CENTER.lng },
            zoom: 13,
            styles: NIVAR_GOOGLE_MAP_STYLES,
            gestureHandling: "greedy",
            zoomControl: true,
            zoomControlOptions: { position: gmaps.ControlPosition.RIGHT_BOTTOM },
            streetViewControl: false,
            mapTypeControl: false,
            fullscreenControl: false,
            clickableIcons: false,
            backgroundColor: "#f4f7f7",
          });

          const infoWindow = new gmaps.InfoWindow({ maxWidth: 280 });
          mapClickListener = map.addListener("click", () => {
            infoWindow.close();
          });

          mapInstance = map;
          gmapsRef = gmaps;
          infoWindowInstance = infoWindow;

          if (typeof ResizeObserver !== "undefined") {
            ro = new ResizeObserver(() => {
              gmaps.event.trigger(map, "resize");
            });
            ro.observe(container);
          }

          setCtx({ map, gmaps, infoWindow });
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
      ro?.disconnect();
      mapClickListener?.remove();
      if (infoWindowInstance) {
        infoWindowInstance.close();
        infoWindowInstance.setContent(null);
      }
      if (mapInstance && gmapsRef) {
        gmapsRef.event.clearInstanceListeners(mapInstance);
      }
      setCtx(null);
    };
  }, []);

  // 2. Render Bengaluru ServiceZone circles
  useEffect(() => {
    if (!ctx) return;
    const { map, gmaps, infoWindow } = ctx;
    const visibleZones = zones.filter((z) => z.isActive || showWaitlistZones);

    const circles: GoogleMapsCircle[] = [];
    const listeners: GoogleMapsEventListener[] = [];

    for (const zone of visibleZones) {
      if (!Number.isFinite(zone.centerLat) || !Number.isFinite(zone.centerLng) || !Number.isFinite(zone.radiusKm)) {
        continue;
      }
      const isCore = zone.matchMode === "pincode_instant" && zone.isActive;
      const color = !zone.isActive ? "#6c8f9a" : isCore ? "#014c5e" : "#016a80";

      const circle = new gmaps.Circle({
        map,
        center: { lat: zone.centerLat, lng: zone.centerLng },
        radius: zone.radiusKm * 1000,
        strokeColor: color,
        strokeWeight: zone.isActive ? 2 : 1.25,
        strokeOpacity: !zone.isActive ? 0.55 : isCore ? 0.85 : 0.7,
        fillColor: color,
        fillOpacity: !zone.isActive ? 0.05 : isCore ? 0.1 : 0.06,
        clickable: true,
        zIndex: !zone.isActive ? 1 : isCore ? 5 : 3,
      });

      const listener = circle.addListener("click", (event) => {
        const anchorPos = event?.latLng ?? { lat: zone.centerLat, lng: zone.centerLng };
        infoWindow.setOptions({ pixelOffset: new gmaps.Size(0, 0) });
        infoWindow.setContent(buildZoneInfoNode(zone));
        infoWindow.setPosition(anchorPos);
        infoWindow.open({ map });
      });

      circles.push(circle);
      listeners.push(listener);
    }

    return () => {
      for (const l of listeners) l.remove();
      for (const c of circles) {
        gmaps.event.clearInstanceListeners(c);
        c.setMap(null);
      }
    };
  }, [ctx, zones, showWaitlistZones]);

  // 3. Render Active Visit pill markers
  useEffect(() => {
    if (!ctx) return;
    const { map, gmaps, infoWindow } = ctx;

    const overlays: Array<{ overlay: HtmlMarkerOverlayHandle; btn: HTMLButtonElement; onClick: (e: MouseEvent) => void }> = [];

    for (const b of bookings) {
      if (!Number.isFinite(b.address?.lat) || !Number.isFinite(b.address?.lng)) continue;
      const selected = b.id === selectedBookingId;
      const zIndex = b.highestAlertSeverity === "critical" ? 1500 : selected ? 1200 : 500;
      const btn = createVisitPinElement(b, selected);

      const onClick = (ev: MouseEvent) => {
        ev.stopPropagation();
        onSelectBookingRef.current(b);
        infoWindow.setOptions({ pixelOffset: new gmaps.Size(0, -18) });
        infoWindow.setContent(buildVisitInfoNode(b, (target) => onAssignBookingRef.current(target)));
        infoWindow.setPosition({ lat: b.address.lat, lng: b.address.lng });
        infoWindow.open({ map });
      };
      btn.addEventListener("click", onClick);

      const overlay = createHtmlMarkerOverlay(gmaps, {
        position: { lat: b.address.lat, lng: b.address.lng },
        content: btn,
        anchor: "center",
        pane: "overlayMouseTarget",
        zIndex,
        interactive: true,
      });
      overlay.setMap(map);
      overlays.push({ overlay, btn, onClick });
    }

    return () => {
      for (const item of overlays) {
        item.btn.removeEventListener("click", item.onClick);
        item.overlay.destroy();
      }
    };
  }, [ctx, bookings, selectedBookingId]);

  // 4. Render Active RN markers
  useEffect(() => {
    if (!ctx || !showNurses) return;
    const { map, gmaps, infoWindow } = ctx;

    const activeVisitByNurse = new Map<string, Booking>();
    for (const b of bookings) {
      const n = populated(b.nurse);
      if (n && ["en_route", "arrived", "testing", "consult"].includes(b.status)) {
        activeVisitByNurse.set(n.id, b);
      }
    }

    const overlays: Array<{ overlay: HtmlMarkerOverlayHandle; btn: HTMLButtonElement; onClick: (e: MouseEvent) => void }> = [];

    for (const nurse of nurses) {
      if (nurse.isActive === false) continue;
      const liveBooking = activeVisitByNurse.get(nurse.id);
      const pos =
        liveBooking?.nurseLocation?.lat && liveBooking?.nurseLocation?.lng
          ? { lat: liveBooking.nurseLocation.lat, lng: liveBooking.nurseLocation.lng }
          : liveBooking?.address?.lat && liveBooking?.address?.lng
            ? { lat: liveBooking.address.lat + 0.0012, lng: liveBooking.address.lng + 0.0012 }
            : nurse.baseLocation?.lat && nurse.baseLocation?.lng
              ? { lat: nurse.baseLocation.lat, lng: nurse.baseLocation.lng }
              : null;

      if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) continue;

      const btn = createRnPinElement(nurse, Boolean(liveBooking));
      const onClick = (ev: MouseEvent) => {
        ev.stopPropagation();
        infoWindow.setOptions({ pixelOffset: new gmaps.Size(0, -18) });
        infoWindow.setContent(buildRnInfoNode(nurse, liveBooking));
        infoWindow.setPosition(pos);
        infoWindow.open({ map });
      };
      btn.addEventListener("click", onClick);

      const overlay = createHtmlMarkerOverlay(gmaps, {
        position: pos,
        content: btn,
        anchor: "center",
        pane: "overlayMouseTarget",
        zIndex: 900,
        interactive: true,
      });
      overlay.setMap(map);
      overlays.push({ overlay, btn, onClick });
    }

    return () => {
      for (const item of overlays) {
        item.btn.removeEventListener("click", item.onClick);
        item.overlay.destroy();
      }
    };
  }, [ctx, nurses, bookings, showNurses]);

  // 5. Smooth pan when selectedBookingId changes
  useEffect(() => {
    if (!ctx) return;
    if (!selectedBookingId) {
      lastPannedRef.current = null;
      return;
    }
    const booking = bookings.find((b) => b.id === selectedBookingId);
    if (!booking?.address) return;
    const { lat, lng } = booking.address;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    const prev = lastPannedRef.current;
    if (prev && prev.id === booking.id && prev.lat === lat && prev.lng === lng) return;

    lastPannedRef.current = { id: booking.id, lat, lng };
    ctx.map.panTo({ lat, lng });
  }, [ctx, selectedBookingId, bookings]);

  return (
    <div className="nivar-map nivar-map--dense relative z-0 h-full w-full" style={{ height }}>
      <div ref={mapDivRef} className="h-full w-full" style={{ borderRadius: "inherit" }} />
      {!ctx && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-wash text-sm font-medium text-muted-foreground"
          aria-busy="true"
        >
          Loading Bengaluru Fleet Map...
        </div>
      )}
    </div>
  );
}
