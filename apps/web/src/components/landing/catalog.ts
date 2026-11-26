import { connection } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { API_ORIGIN } from "@/lib/api";
import { FALLBACK_PACKAGES, FALLBACK_SERVICES } from "@/lib/fallback-catalog";
import type { Catalog } from "@/lib/types";
import { loadCatalog } from "@/server/catalog";

export type LandingCatalog = Catalog & { live: boolean };

/**
 * Live catalogue for the landing page (so admin price edits show up immediately),
 * calling the server loader directly when the API is co-located (no self-HTTP loopback
 * or cold-start timeout), or fetching `NEXT_PUBLIC_API_URL` when hosted separately.
 * Always falls back to the static snapshot if unreachable so the page never renders empty.
 */
export async function getCatalog(): Promise<LandingCatalog> {
  // Opt into per-request dynamic rendering so price edits and live catalog state stay fresh.
  await connection();

  try {
    const data: Partial<Catalog> & { fallback?: boolean } = process.env.NEXT_PUBLIC_API_URL
      ? await fetchRemoteCatalog()
      : await loadCatalog();

    const services = Array.isArray(data.services) ? data.services : [];
    const packages = Array.isArray(data.packages) ? data.packages.filter((p) => p.isActive !== false) : [];
    if (packages.length === 0 && services.length === 0) throw new Error("empty catalog");
    return {
      services: services.length ? services : FALLBACK_SERVICES,
      packages: [...packages].sort((a, b) => a.sortOrder - b.sortOrder),
      live: data.fallback !== true,
    };
  } catch (err) {
    // Let Next.js handle dynamic-rendering / prerender bailout signals rather than catching them.
    unstable_rethrow(err);
    console.warn("[catalog] Live catalog unavailable, showing the fallback snapshot:", err instanceof Error ? err.message : err);
    return { services: FALLBACK_SERVICES, packages: FALLBACK_PACKAGES, live: false };
  }
}

async function fetchRemoteCatalog(): Promise<Partial<Catalog> & { fallback?: boolean }> {
  const res = await fetch(`${API_ORIGIN}/api/catalog`, {
    cache: "no-store",
    signal: AbortSignal.timeout(2500),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`catalog ${res.status}`);
  return (await res.json()) as Partial<Catalog> & { fallback?: boolean };
}
