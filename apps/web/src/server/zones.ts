import "server-only";
import type { ServiceZone, ZoneCheckResult } from "@/lib/types";
import { FALLBACK_SERVICE_ZONES, evaluateServiceZone, type ZoneCheckInput } from "@/lib/zones";
import { hasSupabasePublic, supabasePublic } from "./supabase";

export interface ServiceZoneRow {
  id: string;
  slug: string;
  name: string;
  city: string;
  pincodes: string[];
  match_mode: "pincode_instant" | "radius_or_locality";
  approved_localities: string[];
  center_lat: number;
  center_lng: number;
  radius_km: number | string;
  is_active: boolean;
  express_enabled: boolean;
  sort_order: number;
  updated_at?: string;
}

export const serviceZoneToApi = (r: ServiceZoneRow): ServiceZone => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  city: r.city,
  pincodes: r.pincodes ?? [],
  matchMode: r.match_mode,
  approvedLocalities: r.approved_localities ?? [],
  centerLat: Number(r.center_lat),
  centerLng: Number(r.center_lng),
  radiusKm: Number(r.radius_km),
  isActive: r.is_active,
  expressEnabled: r.express_enabled,
  sortOrder: r.sort_order,
  updatedAt: r.updated_at,
});

function isDevOfflineError(err: unknown): boolean {
  if (process.env.NODE_ENV !== "development") return false;
  const text = err instanceof Error ? err.message : String(err);
  return /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|is not set/i.test(text);
}

/** Load service zones from DB (falling back cleanly to static snapshot in offline local dev). */
export async function loadServiceZones({ activeOnly = false }: { activeOnly?: boolean } = {}): Promise<{
  zones: ServiceZone[];
  fallback?: boolean;
}> {
  if (process.env.NODE_ENV === "development" && !hasSupabasePublic()) {
    const zones = activeOnly ? FALLBACK_SERVICE_ZONES.filter((z) => z.isActive) : FALLBACK_SERVICE_ZONES;
    return { zones, fallback: true };
  }
  try {
    let q = supabasePublic()
      .from("service_zones")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (activeOnly) q = q.eq("is_active", true);
    const { data, error } = await q;
    if (error) throw error;
    const zones = ((data ?? []) as ServiceZoneRow[]).map(serviceZoneToApi);
    return { zones };
  } catch (err) {
    if (isDevOfflineError(err)) {
      const zones = activeOnly ? FALLBACK_SERVICE_ZONES.filter((z) => z.isActive) : FALLBACK_SERVICE_ZONES;
      return { zones, fallback: true };
    }
    throw err;
  }
}

/** Evaluate serviceability against live DB service_zones. */
export async function checkServiceability(input: ZoneCheckInput): Promise<ZoneCheckResult> {
  const { zones } = await loadServiceZones({ activeOnly: false });
  return evaluateServiceZone(input, zones);
}
