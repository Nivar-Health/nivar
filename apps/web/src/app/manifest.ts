import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Nivar Health — Nurse at Home",
    short_name: "Nivar",
    description:
      "A registered nurse at your home in HSR Layout, Bengaluru, for ECG, injections, IV drips, wound care, blood tests and health check-ups.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f6fafb",
    theme_color: "#ffffff",
    categories: ["medical", "health", "lifestyle"],
    icons: [
      {
        src: "/apple-icon.png",
        sizes: "180x180",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
