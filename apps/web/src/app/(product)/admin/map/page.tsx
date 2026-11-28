import type { Metadata } from "next";
import { FleetMapPage } from "../_components/fleet-map-page";

export const metadata: Metadata = { title: "Fleet Map" };

export default function AdminMapPage() {
  return <FleetMapPage />;
}
