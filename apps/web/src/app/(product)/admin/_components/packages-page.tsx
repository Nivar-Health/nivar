"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  FileText,
  Loader2,
  MapPinned,
  PackageOpen,
  Pencil,
  Plus,
  Radio,
  Stethoscope,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, errorMessage } from "@/lib/api";
import { formatINR } from "@/lib/format";
import type { Package, Service } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ErrorState, PageHeader, Panel } from "./admin-ui";
import { PackageDialog } from "./package-dialog";
import { ServiceDialog } from "./service-dialog";
import { useAdminResource } from "./use-admin-data";

interface CatalogData {
  packages: Package[];
  services: Service[];
}

function PackageCard({
  pkg,
  services,
  onEdit,
  onToggle,
  busy,
}: {
  pkg: Package;
  services: Service[];
  onEdit: () => void;
  onToggle: (v: boolean) => void;
  busy: boolean;
}) {
  const discount = pkg.mrp > pkg.price ? Math.round(((pkg.mrp - pkg.price) / pkg.mrp) * 100) : 0;
  const names = pkg.serviceCodes.map((c) => services.find((s) => s.code === c)?.name ?? c);
  return (
    <article
      className={cn(
        "relative flex flex-col rounded-[14px] border bg-card shadow-soft",
        pkg.popular ? "border-foreground" : "border-border",
      )}
    >
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={cn("text-[15px] leading-tight font-semibold", !pkg.isActive && "text-muted-foreground")}>{pkg.name}</h3>
            {pkg.popular && (
              <span className="rounded-full bg-foreground px-2 py-px text-[10.5px] font-medium text-background">
                Popular
              </span>
            )}
            {!pkg.isActive && (
              <span className="rounded bg-muted px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">Hidden</span>
            )}
          </div>
          {pkg.tagline && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{pkg.tagline}</p>}
        </div>
        <Switch
          checked={pkg.isActive}
          disabled={busy}
          onCheckedChange={onToggle}
          aria-label={`${pkg.isActive ? "Hide" : "Show"} ${pkg.name}`}
          className="mt-0.5"
        />
      </div>
      <div className="flex items-baseline gap-2 px-4 pt-3">
        <span className="text-2xl font-semibold tracking-tight tabular-nums">{formatINR(pkg.price)}</span>
        {discount > 0 && (
          <>
            <span className="text-sm text-muted-foreground line-through tabular-nums">{formatINR(pkg.mrp)}</span>
            <span className="text-xs font-medium text-success">{discount}% off</span>
          </>
        )}
      </div>
      <ul className="flex flex-1 flex-col gap-1 px-4 pt-3 pb-4">
        {names.map((n) => (
          <li key={n} className="flex items-center gap-2 text-[13px] text-foreground/85">
            <Check className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={2.5} />
            {n}
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between border-t border-border/70 px-4 py-2.5">
        <span className="text-xs text-muted-foreground">{pkg.serviceCodes.length} services</span>
        <Button size="sm" variant="ghost" onClick={onEdit} className="-mr-1.5">
          <Pencil />
          Edit
        </Button>
      </div>
    </article>
  );
}

function PriceCell({ service, onSaved }: { service: Service; onSaved: (s: Service) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(service.price));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const price = Number(value);
    if (!value || !(price >= 0)) {
      toast.error("Enter a valid price");
      return;
    }
    if (price === service.price) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      const res = await api.patch<{ service: Service }>(`/admin/services/${service.code}`, { price });
      onSaved(res.service);
      toast.success(`${service.name} now ${formatINR(res.service.price)}`);
      setEditing(false);
    } catch (err) {
      toast.error("Couldn't update the price", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  if (service.pricingMode === "quote_required") {
    return (
      <span className="inline-flex items-center rounded-full border border-warning/45 bg-warning-bg px-2 py-0.5 text-[11px] font-medium text-warning">
        Quote on Rx
      </span>
    );
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setValue(String(service.price));
          setEditing(true);
        }}
        className="group nv-touch inline-flex h-8 items-center gap-2 rounded-md px-2 text-sm font-semibold tabular-nums outline-none hover:bg-muted focus-ring"
        aria-label={`Edit price of ${service.name}`}
      >
        {formatINR(service.price)}
        <Pencil className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    );
  }
  return (
    <form
      method="post"
      className="inline-flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
        <Input
          autoFocus
          type="number"
          min={0}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
          className="h-8 w-24 pl-6 text-right tabular-nums"
          aria-label={`Price of ${service.name}`}
          disabled={saving}
        />
      </div>
      <Button type="submit" size="icon-sm" aria-label="Save price" disabled={saving}>
        {saving ? <Loader2 className="animate-spin" /> : <Check />}
      </Button>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Cancel" onClick={() => setEditing(false)} disabled={saving}>
        <X />
      </Button>
    </form>
  );
}

export function PackagesPage() {
  const { data, error, reload } = useAdminResource<CatalogData>("/admin/packages");
  const [patches, setPatches] = useState<{ packages: Record<string, Package>; services: Record<string, Service> }>({
    packages: {},
    services: {},
  });
  const [pkgDialog, setPkgDialog] = useState<{ open: boolean; pkg: Package | null; n: number }>({
    open: false,
    pkg: null,
    n: 0,
  });
  const [svcDialog, setSvcDialog] = useState<{ open: boolean; svc: Service | null; n: number }>({
    open: false,
    svc: null,
    n: 0,
  });
  const [busy, setBusy] = useState<string | null>(null);

  const packages = useMemo(() => {
    const list = (data?.packages ?? []).map((p) => patches.packages[p.id] ?? p);
    for (const p of Object.values(patches.packages)) if (!list.some((x) => x.id === p.id)) list.push(p);
    return list.sort((a, b) => a.sortOrder - b.sortOrder || a.price - b.price);
  }, [data, patches.packages]);

  const services = useMemo(() => {
    const list = (data?.services ?? []).map((s) => patches.services[s.code] ?? s);
    for (const s of Object.values(patches.services)) if (!list.some((x) => x.code === s.code)) list.push(s);
    return list.sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
  }, [data, patches.services]);

  const savePackage = (p: Package) => setPatches((x) => ({ ...x, packages: { ...x.packages, [p.id]: p } }));
  const saveService = (s: Service) => setPatches((x) => ({ ...x, services: { ...x.services, [s.code]: s } }));

  const togglePackage = async (pkg: Package, isActive: boolean) => {
    setBusy(pkg.id);
    savePackage({ ...pkg, isActive });
    try {
      const res = await api.patch<{ package: Package }>(`/admin/packages/${pkg.id}`, { isActive });
      savePackage(res.package);
      toast.success(`${pkg.name} ${isActive ? "is live" : "hidden"}`);
    } catch (err) {
      savePackage(pkg);
      toast.error("Couldn't update the package", { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const toggleServiceActive = async (svc: Service, isActive: boolean) => {
    setBusy(`svc:${svc.code}`);
    saveService({ ...svc, isActive });
    try {
      const res = await api.patch<{ service: Service }>(`/admin/services/${svc.code}`, { isActive });
      saveService(res.service);
      toast.success(`${svc.name} ${isActive ? "activated" : "hidden"}`);
    } catch (err) {
      saveService(svc);
      toast.error("Couldn't update service", { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const activeCount = packages.filter((p) => p.isActive).length;

  return (
    <>
      <PageHeader
        title="Services, Procedures & Packages"
        description={
          data
            ? `${activeCount} of ${packages.length} packages live · ${services.length} services & nursing procedures`
            : "Configure fixed-price checkups and quote-on-Rx nursing procedures live"
        }
        actions={
          <>
            <Link
              href="/admin/zones"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <MapPinned className="size-3.5 text-primary" />
              Service Zones
            </Link>
            <Button
              variant="outline"
              className="h-9 px-3"
              onClick={() => setSvcDialog((d) => ({ open: true, svc: null, n: d.n + 1 }))}
              disabled={!data}
            >
              <Plus />
              Add service
            </Button>
            <Button
              className="h-9 px-3.5"
              onClick={() => setPkgDialog((d) => ({ open: true, pkg: null, n: d.n + 1 }))}
              disabled={!data}
            >
              <Plus />
              New package
            </Button>
          </>
        }
      />

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={reload} />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 min-[1400px]:grid-cols-4">
        {!data
          ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-72 rounded-[14px]" />)
          : packages.map((p) => (
              <PackageCard
                key={p.id}
                pkg={p}
                services={services}
                busy={busy === p.id}
                onToggle={(v) => togglePackage(p, v)}
                onEdit={() => setPkgDialog((d) => ({ open: true, pkg: p, n: d.n + 1 }))}
              />
            ))}
      </div>

      <Panel
        title="Individual services & nursing procedures"
        description="Edit pricing mode (Fixed vs Quote on Rx), Rx requirement, duration, or active state live."
        icon={<PackageOpen />}
        className="mt-6"
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => setSvcDialog((d) => ({ open: true, svc: null, n: d.n + 1 }))}
            disabled={!data}
          >
            <Plus />
            Add service
          </Button>
        }
      >
        {!data ? (
          <div className="flex flex-col gap-3 p-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-6" />
            ))}
          </div>
        ) : (
          <Table className="min-w-[820px]">
            <TableHeader className="bg-muted/40 [&_tr]:border-border/70">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-5 text-xs font-medium text-muted-foreground">Service</TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">Category & Mode</TableHead>
                <TableHead className="text-xs font-medium text-muted-foreground">Equipment / Duration</TableHead>
                <TableHead className="text-center text-xs font-medium text-muted-foreground">Active</TableHead>
                <TableHead className="text-right text-xs font-medium text-muted-foreground">Price</TableHead>
                <TableHead className="pr-5 text-right text-xs font-medium text-muted-foreground">Edit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {services.map((s) => (
                <TableRow
                  key={s.code}
                  className={cn("border-border/70 hover:bg-muted/30", s.isActive === false && "opacity-60")}
                >
                  <TableCell className="max-w-[22rem] py-3 pl-5 whitespace-normal">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-muted px-1.5 py-px font-mono text-[11px] font-semibold text-muted-foreground">
                        {s.code}
                      </span>
                      <span className="text-[13px] font-medium">{s.name}</span>
                      {s.requiresRx && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-aqua px-1.5 py-px text-[10.5px] font-semibold text-primary">
                          <FileText className="size-2.5" /> Rx
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{s.description}</p>
                  </TableCell>
                  <TableCell className="py-3 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-border bg-background px-2 py-0.5 font-medium capitalize">
                        {s.category ?? "diagnostic"}
                      </span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 font-medium",
                          s.pricingMode === "quote_required"
                            ? "border-warning/45 bg-warning-bg text-warning"
                            : "border-success/35 bg-success-bg text-success",
                        )}
                      >
                        {s.pricingMode === "quote_required" ? "Quote on Rx" : "Fixed"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="py-3 text-xs text-muted-foreground">
                    <div className="flex flex-col gap-0.5">
                      <span>
                        {s.requiresDevice ? (
                          <span className="inline-flex items-center gap-1 text-foreground">
                            {s.requiresDevice === "ecg" ? <Radio className="size-3" /> : <Stethoscope className="size-3" />}
                            {s.requiresDevice === "ecg" ? "Smart ECG" : "Smart Stethoscope"}
                          </span>
                        ) : (
                          "Standard kit"
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="size-3" /> {s.durationMin} min
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="py-3 text-center">
                    <Switch
                      checked={s.isActive !== false}
                      disabled={busy === `svc:${s.code}`}
                      aria-label={`Toggle ${s.name}`}
                      onCheckedChange={(v) => void toggleServiceActive(s, v)}
                    />
                  </TableCell>
                  <TableCell className="py-2 text-right">
                    <PriceCell service={s} onSaved={saveService} />
                  </TableCell>
                  <TableCell className="py-2 pr-5 text-right">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Edit ${s.name}`}
                      onClick={() => setSvcDialog((d) => ({ open: true, svc: s, n: d.n + 1 }))}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <PackageDialog
        key={pkgDialog.n}
        pkg={pkgDialog.pkg}
        services={services}
        open={pkgDialog.open}
        onOpenChange={(open) => setPkgDialog((d) => ({ ...d, open }))}
        onSaved={savePackage}
      />

      <ServiceDialog
        key={svcDialog.n}
        service={svcDialog.svc}
        open={svcDialog.open}
        onOpenChange={(open) => setSvcDialog((d) => ({ ...d, open }))}
        onSaved={saveService}
      />
    </>
  );
}
