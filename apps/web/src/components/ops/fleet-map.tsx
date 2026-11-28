"use client";

import dynamic from "next/dynamic";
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

/** Client-only Bengaluru Fleet Map rendering service zones, active visits, and RNs (ssr: false). */
export function FleetMap(props: FleetMapInnerProps) {
  return (
    <div
      className="relative isolate overflow-hidden rounded-[14px] border border-border bg-muted shadow-soft"
      style={{ height: props.height }}
    >
      <FleetMapInner {...props} height="100%" />
    </div>
  );
}
