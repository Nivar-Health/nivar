"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { GOOGLE_MAPS_BROWSER_KEY } from "@/components/live/google-maps-loader";
import type { FleetMapInnerProps } from "./fleet-map-inner";

function FleetMapSkeleton({ height }: { height: number | string }) {
  return (
    <div className="relative flex w-full items-center justify-center rounded-xl border border-border bg-wash" style={{ height }}>
      <span className="text-sm font-medium text-muted-foreground">Loading Bengaluru Fleet Map...</span>
    </div>
  );
}

const FleetMapInner = dynamic(() => import("./fleet-map-inner"), {
  ssr: false,
  loading: () => <FleetMapSkeleton height="100%" />,
});

const GoogleFleetMapInner = dynamic(() => import("./google-fleet-map-inner"), {
  ssr: false,
  loading: () => <FleetMapSkeleton height="100%" />,
});

/** Client-only Bengaluru Fleet Map rendering service zones, active visits, and RNs (Google Maps JS with Leaflet fallback). */
export function FleetMap(props: FleetMapInnerProps) {
  const [googleFailed, setGoogleFailed] = useState(false);
  const handleGoogleLoadError = useCallback(() => setGoogleFailed(true), []);
  const useGoogleMap = Boolean(GOOGLE_MAPS_BROWSER_KEY) && !googleFailed;

  return (
    <div
      className="relative isolate overflow-hidden rounded-[14px] border border-border bg-muted shadow-soft"
      style={{ height: props.height }}
    >
      {useGoogleMap ? (
        <GoogleFleetMapInner {...props} height="100%" onLoadError={handleGoogleLoadError} />
      ) : (
        <FleetMapInner {...props} height="100%" />
      )}
    </div>
  );
}
