import "server-only";
import { FALLBACK_PACKAGES, FALLBACK_SERVICES } from "@/lib/fallback-catalog";
import type { Catalog } from "@/lib/types";
import { packageToApi, serviceToApi, type PackageRow, type ServiceRow } from "@/server/mappers";
import { hasSupabasePublic, supabasePublic } from "@/server/supabase";

/** Cooldown after a local-dev ECONNREFUSED so page loads stay instant, while recovering automatically after `pnpm setup`. */
const DEV_OFFLINE_COOLDOWN_MS = 30_000;

let warnedOfflineDev = false;
let devOfflineUntil = 0;

function isLocalSupabaseUrl(url: string | undefined): boolean {
  if (!url) return true;
  try {
    const { hostname } = new URL(url);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return true;
  }
}

function isLocalDevOfflineError(err: unknown): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  if (!hasSupabasePublic()) return true;
  if (!isLocalSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)) return false;
  const text =
    err instanceof Error
      ? `${err.message} ${err.cause instanceof Error ? err.cause.message : ""}`
      : typeof err === "object" && err !== null
        ? JSON.stringify(err)
        : String(err);
  return /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|is not set/i.test(text);
}

export type ServerCatalogResult = Catalog & { fallback?: boolean };

function devFallback(): ServerCatalogResult {
  devOfflineUntil = Date.now() + DEV_OFFLINE_COOLDOWN_MS;
  if (!warnedOfflineDev) {
    warnedOfflineDev = true;
    console.info("[catalog] Local Supabase is not running — serving static catalog snapshot (run `pnpm setup` for live DB).");
  }
  return {
    services: FALLBACK_SERVICES,
    packages: FALLBACK_PACKAGES,
    fallback: true,
  };
}

/**
 * Queries the public catalogue directly from Supabase (shared by `/api/catalog` and Server Components
 * to avoid a same-origin HTTP loopback). In local development only, falls back cleanly when the local
 * Docker Supabase stack is offline; in production, throws so API callers see genuine DB failures.
 */
export async function loadCatalog(): Promise<ServerCatalogResult> {
  if (process.env.NODE_ENV === "development") {
    if (!hasSupabasePublic() || (isLocalSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) && Date.now() < devOfflineUntil)) {
      return devFallback();
    }
  }

  try {
    const sb = supabasePublic();
    const [services, packages] = await Promise.all([
      sb.from("services").select("*").order("sort_order", { ascending: true }).order("code", { ascending: true }),
      sb
        .from("packages")
        .select("*")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("price", { ascending: true }),
    ]);
    if (services.error) throw services.error;
    if (packages.error) throw packages.error;
    devOfflineUntil = 0;
    return {
      services: ((services.data ?? []) as ServiceRow[]).map(serviceToApi),
      packages: ((packages.data ?? []) as PackageRow[]).map(packageToApi),
    };
  } catch (err) {
    if (isLocalDevOfflineError(err)) return devFallback();
    throw err;
  }
}
