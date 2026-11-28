import type { Metadata } from "next";
import { ZonesPage } from "../_components/zones-page";

export const metadata: Metadata = { title: "Service Zones" };

export default function AdminZonesPage() {
  return <ZonesPage />;
}
