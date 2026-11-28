"use client";

import "leaflet/dist/leaflet.css";
import "@/components/live/live-map.css";

import { useEffect } from "react";
import L from "leaflet";
import { Circle, MapContainer, Marker, Popup, TileLayer, ZoomControl, useMap } from "react-leaflet";
import { HSR_CENTER } from "@/lib/zones";
import { STATUS_META, slotLabel } from "@/lib/format";
import { populated, type Booking, type ServiceZone, type StaffMember } from "@/lib/types";

export interface FleetMapInnerProps {
  zones: ServiceZone[];
  bookings: Booking[];
  nurses: StaffMember[];
  showWaitlistZones: boolean;
  showNurses: boolean;
  selectedBookingId: string | null;
  onSelectBooking: (booking: Booking) => void;
  onAssignBooking: (booking: Booking) => void;
  height: number | string;
}

const TILES = {
  url: process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution:
    process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION ||
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
};

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

function nurseInitials(name?: string) {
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

function visitPinIcon(b: Booking, selected: boolean) {
  const { bg, ring, label } = pinColors(b);
  const pulse =
    b.highestAlertSeverity === "critical"
      ? `<span style="position:absolute;inset:-5px;border-radius:9999px;border:2px solid #a63228;opacity:0.55;"></span>`
      : "";
  const scale = selected ? "transform:scale(1.12);" : "";
  return L.divIcon({
    className: "nivar-icon",
    iconSize: [54, 30],
    iconAnchor: [27, 15],
    html: `<div style="position:relative;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:9999px;background:${bg};color:#fff;font-size:10.5px;font-weight:700;letter-spacing:0.01em;border:2px solid ${ring};box-shadow:0 3px 10px rgba(1,43,54,0.28);white-space:nowrap;${scale}">
      ${pulse}
      <span>${escapeHtml(label)}</span>
      <span style="opacity:0.85;font-weight:600;">${escapeHtml(b.code.replace(/^NV-/, ""))}</span>
    </div>`,
  });
}

function rnPinIcon(nurse: StaffMember, onVisit: boolean) {
  const dotColor =
    nurse.dutyStatus === "off_duty"
      ? "#6c8f9a"
      : nurse.dutyStatus === "on_break"
        ? "#a86a12"
        : onVisit
          ? "#2f6db5"
          : "#14794f";
  return L.divIcon({
    className: "nivar-icon",
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<div style="position:relative;width:32px;height:32px;border-radius:9999px;background:#012b36;color:#f0f7f9;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;border:2px solid #ffffff;box-shadow:0 2px 8px rgba(1,43,54,0.3);">
      ${escapeHtml(nurseInitials(nurse.name))}
      <span style="position:absolute;right:-2px;bottom:-2px;width:10px;height:10px;border-radius:9999px;background:${dotColor};border:2px solid #ffffff;"></span>
    </div>`,
  });
}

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

function FocusSelected({ booking }: { booking: Booking | null }) {
  const map = useMap();
  useEffect(() => {
    if (!booking?.address) return;
    const { lat, lng } = booking.address;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      map.panTo([lat, lng], { animate: true, duration: 0.5 });
    }
  }, [booking, map]);
  return null;
}

export default function FleetMapInner({
  zones,
  bookings,
  nurses,
  showWaitlistZones,
  showNurses,
  selectedBookingId,
  onSelectBooking,
  onAssignBooking,
  height,
}: FleetMapInnerProps) {
  const visibleZones = zones.filter((z) => z.isActive || showWaitlistZones);
  const selectedBooking = selectedBookingId ? (bookings.find((b) => b.id === selectedBookingId) ?? null) : null;

  // Map live nurse coordinates from active visits first, else baseLocation hub.
  const activeVisitByNurse = new Map<string, Booking>();
  for (const b of bookings) {
    const n = populated(b.nurse);
    if (n && ["en_route", "arrived", "testing", "consult"].includes(b.status)) {
      activeVisitByNurse.set(n.id, b);
    }
  }

  return (
    <div className="nivar-map nivar-map--dense" style={{ height }}>
      <MapContainer
        center={[HSR_CENTER.lat, HSR_CENTER.lng]}
        zoom={13}
        zoomControl={false}
        scrollWheelZoom
        attributionControl
        style={{ height: "100%", width: "100%", borderRadius: "inherit" }}
      >
        <TileLayer url={TILES.url} attribution={TILES.attribution} maxZoom={19} />
        <SizeWatcher />
        <ZoomControl position="bottomright" />
        <FocusSelected booking={selectedBooking} />

        {/* Bengaluru Service Zone circles */}
        {visibleZones.map((zone) => {
          const isCore = zone.matchMode === "pincode_instant" && zone.isActive;
          const color = !zone.isActive ? "#6c8f9a" : isCore ? "#014c5e" : "#016a80";
          return (
            <Circle
              key={zone.id}
              center={[zone.centerLat, zone.centerLng]}
              radius={zone.radiusKm * 1000}
              pathOptions={{
                color,
                weight: zone.isActive ? 2 : 1.25,
                dashArray: !zone.isActive ? "6 6" : isCore ? undefined : "4 6",
                fillColor: color,
                fillOpacity: !zone.isActive ? 0.05 : isCore ? 0.1 : 0.06,
              }}
            >
              <Popup>
                <div className="text-xs leading-snug">
                  <div className="font-semibold text-foreground">{zone.name}</div>
                  <div className="mt-0.5 text-muted-foreground">
                    {zone.isActive ? "Active coverage" : "Waitlist expansion"} · {zone.radiusKm} km radius
                  </div>
                  <div className="mt-1 font-mono text-[11px]">{zone.pincodes.join(", ")}</div>
                </div>
              </Popup>
            </Circle>
          );
        })}

        {/* Active Visit pins */}
        {bookings
          .filter((b) => Number.isFinite(b.address?.lat) && Number.isFinite(b.address?.lng))
          .map((b) => {
            const nurse = populated(b.nurse);
            const doctor = populated(b.doctor);
            const meta = STATUS_META[b.status];
            const canAssign = b.status === "confirmed" || b.status === "assigned" || b.status === "en_route";
            return (
              <Marker
                key={b.id}
                position={[b.address.lat, b.address.lng]}
                icon={visitPinIcon(b, b.id === selectedBookingId)}
                zIndexOffset={b.highestAlertSeverity === "critical" ? 1500 : b.id === selectedBookingId ? 1200 : 500}
                eventHandlers={{
                  click: () => onSelectBooking(b),
                }}
              >
                <Popup>
                  <div className="min-w-48 text-xs leading-snug">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-foreground">{b.code}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium">
                        {meta.staffLabel}
                      </span>
                    </div>
                    <div className="mt-1 font-semibold text-foreground">
                      {b.patient.name} ({b.patient.age}
                      {b.patient.gender?.[0]?.toUpperCase()})
                    </div>
                    <div className="text-muted-foreground">
                      {b.address.area} · {slotLabel(b.slot)}
                    </div>
                    {b.highestAlertSeverity && b.highestAlertSeverity !== "none" && (
                      <div className="mt-1 rounded bg-danger-bg px-1.5 py-0.5 font-semibold text-danger">
                        {b.highestAlertSeverity === "critical" ? "STAT RED FLAG" : "CLINICAL WARNING"}
                        {typeof b.news2Score === "number" ? ` · NEWS2 ${b.news2Score}` : ""}
                      </div>
                    )}
                    <div className="mt-1.5 text-[11px] text-muted-foreground">
                      RN: <strong className="text-foreground">{nurse?.name ?? "Unassigned"}</strong>
                      <br />
                      Doctor: <strong className="text-foreground">{doctor?.name ?? "Unassigned"}</strong>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <a
                        href={`/admin/bookings/${b.id}`}
                        className="inline-flex h-7 items-center rounded-md bg-primary px-2.5 text-[11px] font-semibold text-white no-underline"
                      >
                        Inspect
                      </a>
                      {canAssign && (
                        <button
                          type="button"
                          onClick={() => onAssignBooking(b)}
                          className="inline-flex h-7 cursor-pointer items-center rounded-md border border-border bg-card px-2.5 text-[11px] font-semibold text-foreground"
                        >
                          {b.nurse ? "Reassign" : "Assign"}
                        </button>
                      )}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

        {/* Active RN markers */}
        {showNurses &&
          nurses
            .filter((n) => n.isActive !== false)
            .map((nurse) => {
              const liveBooking = activeVisitByNurse.get(nurse.id);
              const pos =
                liveBooking?.nurseLocation?.lat && liveBooking?.nurseLocation?.lng
                  ? { lat: liveBooking.nurseLocation.lat, lng: liveBooking.nurseLocation.lng }
                  : liveBooking?.address?.lat && liveBooking?.address?.lng
                    ? { lat: liveBooking.address.lat + 0.0012, lng: liveBooking.address.lng + 0.0012 }
                    : nurse.baseLocation?.lat && nurse.baseLocation?.lng
                      ? { lat: nurse.baseLocation.lat, lng: nurse.baseLocation.lng }
                      : null;
              if (!pos) return null;
              return (
                <Marker
                  key={`rn-${nurse.id}`}
                  position={[pos.lat, pos.lng]}
                  icon={rnPinIcon(nurse, Boolean(liveBooking))}
                  zIndexOffset={900}
                >
                  <Popup>
                    <div className="text-xs leading-snug">
                      <div className="font-semibold text-foreground">{nurse.name} (RN)</div>
                      <div className="mt-0.5 text-muted-foreground">
                        Status: <span className="capitalize">{(nurse.dutyStatus ?? "available").replace("_", " ")}</span> ·{" "}
                        {nurse.activeBookings} active
                      </div>
                      {liveBooking ? (
                        <div className="mt-1 text-primary">
                          On visit {liveBooking.code} ({liveBooking.address.area})
                        </div>
                      ) : (
                        nurse.baseLocation?.label && (
                          <div className="mt-1 text-muted-foreground">{nurse.baseLocation.label}</div>
                        )
                      )}
                    </div>
                  </Popup>
                </Marker>
              );
            })}
      </MapContainer>
    </div>
  );
}
