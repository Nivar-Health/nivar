import type { Metadata } from "next";
import { CampSelector } from "./_components/camp-selector";

export const metadata: Metadata = {
  title: "Society Health Camps",
  description:
    "Pre-register for Nivar Health's society health camps in Bengaluru — starting with Salarpuria Sanctity. Free basic vitals, 100 FCFS free CBC tests, free doctor consultation & subsidized NABL lab panels.",
  robots: { index: true, follow: true },
};

export default function CampHubPage() {
  return <CampSelector />;
}
