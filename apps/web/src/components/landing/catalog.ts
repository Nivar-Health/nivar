import { API_ORIGIN } from "@/lib/api";
import { FALLBACK_PACKAGES, FALLBACK_SERVICES } from "@/lib/fallback-catalog";
import type { Catalog } from "@/lib/types";
import { hasSupabasePublic } from "@/server/supabase";
import { unstable_rethrow } from "next/navigation";

export type LandingCatalog = Catalog & { live: boolean };

/**
 * Live catalogue from the API (so admin price edits show up immediately),
 * with a short timeout and a static fallback if the API is down. The fallback is logged on the
 * server, because the page then shows the snapshot's prices with nothing on it to say so.
 */
export async function getCatalog(): Promise<LandingCatalog> {
  if (!process.env.NEXT_PUBLIC_API_URL && !hasSupabasePublic()) {
    return { services: FALLBACK_SERVICES, packages: FALLBACK_PACKAGES, live: false };
  }
  try {
    const res = await fetch(`${API_ORIGIN}/api/catalog`, {
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`catalog ${res.status}`);
    const data = (await res.json()) as Partial<Catalog> & { fallback?: boolean };
    const services = Array.isArray(data.services) ? data.services : [];
    const packages = Array.isArray(data.packages) ? data.packages.filter((p) => p.isActive !== false) : [];
    if (packages.length === 0 && services.length === 0) throw new Error("empty catalog");
    return {
      services: services.length ? services : FALLBACK_SERVICES,
      packages: [...packages].sort((a, b) => a.sortOrder - b.sortOrder),
      live: data.fallback !== true,
    };
  } catch (err) {
    // The build's static-render probe stops an uncached fetch by throwing: that one is the
    // framework's to handle (the page is rendered per request), not an API failure to fall back from.
    unstable_rethrow(err);
    console.warn("[catalog] API unreachable, showing the fallback snapshot:", err instanceof Error ? err.message : err);
    return { services: FALLBACK_SERVICES, packages: FALLBACK_PACKAGES, live: false };
  }
}
