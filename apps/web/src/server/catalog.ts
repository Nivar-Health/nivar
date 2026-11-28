import "server-only";
import { FALLBACK_PACKAGES, FALLBACK_SERVICES } from "@/lib/fallback-catalog";
import type { Catalog } from "@/lib/types";
import { packageToApi, serviceToApi, type PackageRow, type ServiceRow } from "@/server/mappers";
import {
  clearLocalSupabaseOffline,
  isLocalSupabaseInOfflineCooldown,
  isSupabaseUnreachableError,
  markLocalSupabaseOffline,
} from "@/server/offline-fallback";
import { hasSupabasePublic, supabasePublic } from "@/server/supabase";

export type ServerCatalogResult = Catalog & { fallback?: boolean };

function catalogFallback(): ServerCatalogResult {
  markLocalSupabaseOffline("catalog");
  return {
    services: FALLBACK_SERVICES,
    packages: FALLBACK_PACKAGES,
    fallback: true,
  };
}

export async function loadCatalog(): Promise<ServerCatalogResult> {
  if (!hasSupabasePublic() || isLocalSupabaseInOfflineCooldown()) {
    return catalogFallback();
  }

  try {
    const sb = supabasePublic();
    const [services, packages] = await Promise.all([
      sb
        .from("services")
        .select("*")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("code", { ascending: true }),
      sb
        .from("packages")
        .select("*")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("price", { ascending: true }),
    ]);
    if (services.error) throw services.error;
    if (packages.error) throw packages.error;
    clearLocalSupabaseOffline();
    return {
      services: ((services.data ?? []) as ServiceRow[]).map(serviceToApi),
      packages: ((packages.data ?? []) as PackageRow[]).map(packageToApi),
    };
  } catch (err) {
    if (isSupabaseUnreachableError(err)) return catalogFallback();
    throw err;
  }
}
