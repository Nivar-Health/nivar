"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, Map, MapPinned, Pencil, Plus, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { HSR_CENTER } from "@/lib/zones";
import type { ServiceZone, ZoneMatchMode } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader } from "./admin-ui";
import { useAdminResource } from "./use-admin-data";

type ZoneTab = "all" | "active" | "waitlist";

interface ZoneFormState {
  slug: string;
  name: string;
  city: string;
  matchMode: ZoneMatchMode;
  radiusKm: string;
  centerLat: string;
  centerLng: string;
  pincodesText: string;
  localitiesText: string;
  isActive: boolean;
  expressEnabled: boolean;
}

function formFromZone(zone: ServiceZone | null): ZoneFormState {
  return {
    slug: zone?.slug ?? "",
    name: zone?.name ?? "",
    city: zone?.city ?? "Bengaluru",
    matchMode: zone?.matchMode ?? "radius_or_locality",
    radiusKm: String(zone?.radiusKm ?? 3.8),
    centerLat: String(zone?.centerLat ?? HSR_CENTER.lat),
    centerLng: String(zone?.centerLng ?? HSR_CENTER.lng),
    pincodesText: (zone?.pincodes ?? []).join(", "),
    localitiesText: (zone?.approvedLocalities ?? []).join("\n"),
    isActive: zone?.isActive ?? false,
    expressEnabled: zone?.expressEnabled ?? false,
  };
}

function ZoneEditDialog({
  zone,
  open,
  onOpenChange,
  onSaved,
}: {
  zone: ServiceZone | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (z: ServiceZone) => void;
}) {
  const [form, setForm] = useState<ZoneFormState>(() => formFromZone(zone));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const pincodes = form.pincodesText
      .split(/[\s,]+/)
      .map((s) => s.replace(/\D/g, ""))
      .filter((s) => /^\d{6}$/.test(s));
    const approvedLocalities = form.localitiesText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const radiusKm = Number(form.radiusKm);
    const centerLat = Number(form.centerLat);
    const centerLng = Number(form.centerLng);

    if (!form.name.trim()) {
      setError("Zone name is required.");
      return;
    }
    if (!zone && !/^[a-z0-9-]+$/.test(form.slug.trim().toLowerCase())) {
      setError("Slug must contain lowercase letters, numbers, and dashes only.");
      return;
    }
    if (pincodes.length === 0) {
      setError("Enter at least one valid 6-digit Indian pincode.");
      return;
    }
    if (!(radiusKm >= 0.5 && radiusKm <= 50)) {
      setError("Radius must be between 0.5 and 50 km.");
      return;
    }
    if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) {
      setError("Enter valid center latitude and longitude.");
      return;
    }

    setSaving(true);
    try {
      const res = zone
        ? await api.patch<{ zone: ServiceZone }>(`/admin/zones/${zone.id}`, {
            name: form.name.trim(),
            pincodes,
            matchMode: form.matchMode,
            approvedLocalities,
            radiusKm,
            centerLat,
            centerLng,
            isActive: form.isActive,
            expressEnabled: form.expressEnabled,
          })
        : await api.post<{ zone: ServiceZone }>("/admin/zones", {
            slug: form.slug.trim().toLowerCase(),
            name: form.name.trim(),
            city: form.city.trim() || "Bengaluru",
            pincodes,
            matchMode: form.matchMode,
            approvedLocalities,
            radiusKm,
            centerLat,
            centerLng,
            isActive: form.isActive,
            expressEnabled: form.expressEnabled,
          });
      toast.success(zone ? `${res.zone.name} updated` : `${res.zone.name} added`);
      onSaved(res.zone);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't save service zone."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[560px]">
        <form onSubmit={submit} noValidate>
          <DialogHeader className="px-5 pt-5">
            <DialogTitle className="text-lg">{zone ? `Edit ${zone.name}` : "Add service zone"}</DialogTitle>
            <DialogDescription>
              Controls live coverage in `/book`, pincode validation, border-radius precision, and waitlist routing.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3.5 px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="z-name" className="text-xs">Zone name *</Label>
                <Input
                  id="z-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Koramangala (HSR Border)"
                  className="h-9"
                />
              </div>
              {!zone ? (
                <div className="grid gap-1">
                  <Label htmlFor="z-slug" className="text-xs">Slug *</Label>
                  <Input
                    id="z-slug"
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    placeholder="sarjapur-border"
                    className="h-9 font-mono text-xs"
                  />
                </div>
              ) : (
                <div className="grid gap-1">
                  <Label className="text-xs">Zone slug</Label>
                  <Input value={zone.slug} disabled className="h-9 bg-muted font-mono text-xs" />
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="z-mode" className="text-xs">Matching precision</Label>
                <Select
                  value={form.matchMode}
                  onValueChange={(v) => v && setForm({ ...form, matchMode: v as ZoneMatchMode })}
                >
                  <SelectTrigger id="z-mode" className="h-9 bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pincode_instant">Instant by pincode (Core)</SelectItem>
                    <SelectItem value="radius_or_locality">Radius or locality (Border pocket)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="z-rad" className="text-xs">Coverage radius (km) *</Label>
                <Input
                  id="z-rad"
                  type="number"
                  step="0.1"
                  min={0.5}
                  max={50}
                  value={form.radiusKm}
                  onChange={(e) => setForm({ ...form, radiusKm: e.target.value })}
                  className="h-9 tabular-nums"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="z-lat" className="text-xs">Center latitude</Label>
                <Input
                  id="z-lat"
                  type="number"
                  step="0.0001"
                  value={form.centerLat}
                  onChange={(e) => setForm({ ...form, centerLat: e.target.value })}
                  className="h-9 font-mono text-xs"
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="z-lng" className="text-xs">Center longitude</Label>
                <Input
                  id="z-lng"
                  type="number"
                  step="0.0001"
                  value={form.centerLng}
                  onChange={(e) => setForm({ ...form, centerLng: e.target.value })}
                  className="h-9 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid gap-1">
              <Label htmlFor="z-pins" className="text-xs">Pincodes (comma or space separated, 6 digits) *</Label>
              <Input
                id="z-pins"
                value={form.pincodesText}
                onChange={(e) => setForm({ ...form, pincodesText: e.target.value })}
                placeholder="560102, 560034"
                className="h-9 font-mono text-xs"
              />
            </div>

            <div className="grid gap-1">
              <Label htmlFor="z-locs" className="text-xs">Approved border localities (one per line or comma separated)</Label>
              <Textarea
                id="z-locs"
                value={form.localitiesText}
                onChange={(e) => setForm({ ...form, localitiesText: e.target.value })}
                placeholder={"Koramangala 1st Block\nKoramangala 2nd Block\nJakkasandra"}
                className="min-h-24 text-xs"
              />
            </div>

            <div className="grid divide-y divide-border/70 rounded-xl border border-border">
              <label className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                <span>
                  <span className="block text-xs font-semibold">Zone active (accept bookings)</span>
                  <span className="block text-[11px] text-muted-foreground">Inactive zones route visitors cleanly to the expansion waitlist.</span>
                </span>
                <Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                <span>
                  <span className="block text-xs font-semibold">Express visits enabled</span>
                  <span className="block text-[11px] text-muted-foreground">Allow same-day ~35–55 min express visits in this zone.</span>
                </span>
                <Switch checked={form.expressEnabled} onCheckedChange={(v) => setForm({ ...form, expressEnabled: v })} />
              </label>
            </div>

            {error && (
              <p className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs font-medium text-danger">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="mx-0 mb-0 px-5">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              {zone ? "Save zone" : "Create zone"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ZonesPage() {
  const { data, error, reload } = useAdminResource<{ zones: ServiceZone[] }>("/admin/zones");
  const [patches, setPatches] = useState<Record<string, ServiceZone>>({});
  const [tab, setTab] = useState<ZoneTab>("all");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ open: boolean; zone: ServiceZone | null; n: number }>({
    open: false,
    zone: null,
    n: 0,
  });

  const zones = useMemo(() => {
    const list = (data?.zones ?? []).map((z) => patches[z.id] ?? z);
    for (const p of Object.values(patches)) if (!list.some((x) => x.id === p.id)) list.push(p);
    return list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [data, patches]);

  const activeCount = zones.filter((z) => z.isActive).length;
  const waitlistCount = zones.length - activeCount;

  const visible = zones.filter((z) => {
    if (tab === "active") return z.isActive;
    if (tab === "waitlist") return !z.isActive;
    return true;
  });

  const quickToggle = async (zone: ServiceZone, field: "isActive" | "expressEnabled", value: boolean) => {
    const key = `${zone.id}:${field}`;
    setBusyKey(key);
    const optimistic = { ...zone, [field]: value };
    setPatches((p) => ({ ...p, [zone.id]: optimistic }));
    try {
      const res = await api.patch<{ zone: ServiceZone }>(`/admin/zones/${zone.id}`, { [field]: value });
      setPatches((p) => ({ ...p, [zone.id]: res.zone }));
      toast.success(
        field === "isActive"
          ? `${zone.name} ${value ? "is now live" : "moved to waitlist"}`
          : `Express ${value ? "enabled" : "paused"} in ${zone.name}`,
      );
    } catch (err) {
      setPatches((p) => ({ ...p, [zone.id]: zone }));
      toast.error("Couldn't update service zone", { description: errorMessage(err) });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Bengaluru Service Zones"
        description={
          data
            ? `${activeCount} live coverage zones (HSR Core + border pockets) · ${waitlistCount} expansion waitlist zones`
            : "Config-driven coverage gating for /book, border precision, and expansion waitlist"
        }
        actions={
          <>
            <Link
              href="/admin/map"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <Map className="size-3.5 text-primary" />
              View on Fleet Map
            </Link>
            <Button
              className="h-9 px-3.5"
              onClick={() => setDialog((d) => ({ open: true, zone: null, n: d.n + 1 }))}
            >
              <Plus />
              Add zone
            </Button>
          </>
        }
      />

      <div className="mb-4">
        <Tabs value={tab} onValueChange={(v) => setTab(v as ZoneTab)}>
          <TabsList className="h-9 bg-muted/80 p-1">
            <TabsTrigger value="all" className="px-3 text-xs">
              All zones ({zones.length})
            </TabsTrigger>
            <TabsTrigger value="active" className="px-3 text-xs">
              Active live ({activeCount})
            </TabsTrigger>
            <TabsTrigger value="waitlist" className="px-3 text-xs">
              Waitlist ({waitlistCount})
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={reload} />
        </div>
      )}

      {!data ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-52 rounded-[14px]" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-[14px] border border-border bg-card">
          <EmptyState icon={<MapPinned />} title="No zones in this tab" />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((zone) => (
            <article
              key={zone.id}
              className={cn(
                "flex flex-col rounded-[14px] border bg-card shadow-soft",
                zone.isActive ? "border-primary/40" : "border-border opacity-90",
              )}
            >
              <div className="flex items-start justify-between gap-2 p-4 pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-[15px] font-semibold leading-tight">{zone.name}</h3>
                    <span
                      className={cn(
                        "rounded-full border px-2 py-px text-[10.5px] font-semibold",
                        zone.isActive
                          ? "border-success/40 bg-success-bg text-success"
                          : "border-border bg-muted text-muted-foreground",
                      )}
                    >
                      {zone.isActive ? "Live" : "Waitlist"}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="rounded bg-muted px-1.5 py-px font-mono text-[11px] font-medium text-foreground">
                      {zone.pincodes.join(", ")}
                    </span>
                    <span>·</span>
                    <span>
                      {zone.matchMode === "pincode_instant" ? "Instant pincode" : `Border ≤ ${zone.radiusKm} km`}
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Edit ${zone.name}`}
                  onClick={() => setDialog((d) => ({ open: true, zone, n: d.n + 1 }))}
                >
                  <Pencil className="size-3.5" />
                </Button>
              </div>

              <div className="flex-1 px-4 pb-3">
                <div className="text-[11px] font-medium text-muted-foreground">Approved localities</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {zone.approvedLocalities.length > 0 ? (
                    zone.approvedLocalities.map((loc) => (
                      <span
                        key={loc}
                        className="rounded-md border border-border bg-background px-1.5 py-0.5 text-[11px] text-foreground/85"
                      >
                        {loc}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-muted-foreground">Any locality in pincode</span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 divide-x divide-border/70 border-t border-border/70 text-xs">
                <label className="flex cursor-pointer items-center justify-between gap-2 px-4 py-2.5">
                  <span className="font-medium text-foreground">Active</span>
                  <Switch
                    checked={zone.isActive}
                    disabled={busyKey === `${zone.id}:isActive`}
                    onCheckedChange={(v) => void quickToggle(zone, "isActive", v)}
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2 px-4 py-2.5">
                  <span className="inline-flex items-center gap-1 font-medium text-foreground">
                    <Zap className="size-3 text-primary" />
                    Express
                  </span>
                  <Switch
                    checked={zone.expressEnabled}
                    disabled={busyKey === `${zone.id}:expressEnabled`}
                    onCheckedChange={(v) => void quickToggle(zone, "expressEnabled", v)}
                  />
                </label>
              </div>
            </article>
          ))}
        </div>
      )}

      <ZoneEditDialog
        key={dialog.n}
        zone={dialog.zone}
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        onSaved={(z) => setPatches((p) => ({ ...p, [z.id]: z }))}
      />
    </>
  );
}
