"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import type { DeviceKind, PricingMode, Service, ServiceCategory } from "@/lib/types";

const CATEGORIES: { value: ServiceCategory; label: string }[] = [
  { value: "vital", label: "Vital check" },
  { value: "diagnostic", label: "Diagnostic" },
  { value: "nursing", label: "Nursing procedure" },
  { value: "lab", label: "Lab / blood sample" },
  { value: "consult", label: "Doctor consult" },
];

/**
 * Add (`service = null`) or Edit a Service / Nursing Procedure (`POST /api/admin/services` | `PATCH /api/admin/services/[code]`).
 * Supports flipping `pricingMode` between `quote_required` and `fixed` live without code deploys!
 */
export function ServiceDialog({
  service,
  open,
  onOpenChange,
  onSaved,
}: {
  service: Service | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (svc: Service) => void;
}) {
  const [code, setCode] = useState(service?.code ?? "");
  const [name, setName] = useState(service?.name ?? "");
  const [shortName, setShortName] = useState(service?.shortName ?? "");
  const [description, setDescription] = useState(service?.description ?? "");
  const [category, setCategory] = useState<ServiceCategory>(service?.category ?? "nursing");
  const [pricingMode, setPricingMode] = useState<PricingMode>(service?.pricingMode ?? "fixed");
  const [price, setPrice] = useState(String(service?.price ?? 0));
  const [durationMin, setDurationMin] = useState(String(service?.durationMin ?? 20));
  const [requiresDevice, setRequiresDevice] = useState<"none" | DeviceKind>(service?.requiresDevice ?? "none");
  const [requiresRx, setRequiresRx] = useState(service?.requiresRx ?? false);
  const [isActive, setIsActive] = useState(service?.isActive !== false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const upperCode = code.trim().toUpperCase();
    if (!service && !/^[A-Z0-9_]{2,32}$/.test(upperCode)) {
      setError("Code must be 2–32 uppercase letters, digits, or underscores (e.g. CATHETER_CARE).");
      return;
    }
    if (!name.trim() || !shortName.trim()) {
      setError("Service name and short label are required.");
      return;
    }
    const numPrice = Number(price);
    const numDur = Number(durationMin);
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError("Enter a valid non-negative price (0 is allowed for quote-on-Rx services).");
      return;
    }
    if (!Number.isFinite(numDur) || numDur < 1 || numDur > 240) {
      setError("Duration must be between 1 and 240 minutes.");
      return;
    }

    setSaving(true);
    try {
      const res = service
        ? await api.patch<{ service: Service }>(`/admin/services/${service.code}`, {
            name: name.trim(),
            shortName: shortName.trim(),
            description: description.trim(),
            category,
            pricingMode,
            price: numPrice,
            durationMin: Math.round(numDur),
            requiresRx,
            isActive,
          })
        : await api.post<{ service: Service }>("/admin/services", {
            code: upperCode,
            name: name.trim(),
            shortName: shortName.trim(),
            description: description.trim(),
            category,
            pricingMode,
            price: numPrice,
            durationMin: Math.round(numDur),
            requiresDevice: requiresDevice === "none" ? null : requiresDevice,
            requiresRx,
            isActive,
          });
      toast.success(service ? `${res.service.name} updated` : `${res.service.name} created`);
      onSaved(res.service);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't save service."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[540px]">
        <form onSubmit={submit} noValidate>
          <DialogHeader className="px-5 pt-5">
            <DialogTitle className="text-lg">{service ? `Edit ${service.name}` : "Add service or procedure"}</DialogTitle>
            <DialogDescription>
              Configure fixed self-serve pricing or quote-on-prescription nursing flows dynamically.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3.5 px-5 py-4 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor="svc-code" className="text-xs">Service code *</Label>
              <Input
                id="svc-code"
                value={code}
                disabled={Boolean(service)}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="INJECTION"
                className="h-9 font-mono text-xs"
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="svc-short" className="text-xs">Short label *</Label>
              <Input
                id="svc-short"
                value={shortName}
                onChange={(e) => setShortName(e.target.value)}
                placeholder="Injection"
                className="h-9"
              />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="svc-name" className="text-xs">Full display name *</Label>
              <Input
                id="svc-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Injection / Vaccine at Home"
                className="h-9"
              />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="svc-desc" className="text-xs">Description</Label>
              <Textarea
                id="svc-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="min-h-16"
              />
            </div>

            <div className="grid gap-1">
              <Label htmlFor="svc-cat" className="text-xs">Category</Label>
              <Select value={category} onValueChange={(v) => v && setCategory(v as ServiceCategory)}>
                <SelectTrigger id="svc-cat" className="h-9 bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1">
              <Label htmlFor="svc-pmode" className="text-xs">Pricing mode</Label>
              <Select value={pricingMode} onValueChange={(v) => v && setPricingMode(v as PricingMode)}>
                <SelectTrigger id="svc-pmode" className="h-9 bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fixed">Fixed price (self-serve checkout)</SelectItem>
                  <SelectItem value="quote_required">Quote on Rx (routes to Rx upload)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1">
              <Label htmlFor="svc-price" className="text-xs">
                Price (₹) {pricingMode === "quote_required" && <span className="text-muted-foreground">(0 for quote)</span>}
              </Label>
              <Input
                id="svc-price"
                type="number"
                min={0}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="h-9 tabular-nums"
              />
            </div>

            <div className="grid gap-1">
              <Label htmlFor="svc-dur" className="text-xs">Duration (min)</Label>
              <Input
                id="svc-dur"
                type="number"
                min={1}
                max={240}
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
                className="h-9 tabular-nums"
              />
            </div>

            {!service && (
              <div className="grid gap-1 sm:col-span-2">
                <Label htmlFor="svc-dev" className="text-xs">Connected device</Label>
                <Select value={requiresDevice} onValueChange={(v) => v && setRequiresDevice(v as "none" | DeviceKind)}>
                  <SelectTrigger id="svc-dev" className="h-9 bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Standard RN kit</SelectItem>
                    <SelectItem value="ecg">Smart ECG</SelectItem>
                    <SelectItem value="stethoscope">Smart Stethoscope</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid divide-y divide-border/70 rounded-xl border border-border sm:col-span-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                <span>
                  <span className="block text-xs font-semibold">Requires doctor prescription</span>
                  <span className="block text-[11px] text-muted-foreground">Shows Rx badge and prompts prescription upload.</span>
                </span>
                <Switch checked={requiresRx} onCheckedChange={setRequiresRx} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5">
                <span>
                  <span className="block text-xs font-semibold">Active in catalog</span>
                  <span className="block text-[11px] text-muted-foreground">Inactive services are hidden from booking flows.</span>
                </span>
                <Switch checked={isActive} onCheckedChange={setIsActive} />
              </label>
            </div>

            {error && (
              <p className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs font-medium text-danger sm:col-span-2">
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
              {service ? "Save service" : "Create service"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
