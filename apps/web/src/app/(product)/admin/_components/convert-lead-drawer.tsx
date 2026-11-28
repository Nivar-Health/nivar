"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, FileText, Loader2, Sparkles, Zap } from "lucide-react";
import { toast } from "sonner";
import { FilePreviewDialog } from "@/components/ops/authenticated-file";
import { addDays, todayIST } from "@/components/ops/ist-utils";
import { LeadTypeBadge } from "@/components/ops/ops-badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { EXPRESS_SLOT, dayLabel, formatINR, formatPhone, slotLabel } from "@/lib/format";
import type { Booking, Gender, Lead, Package, PaymentMethod, PaymentMode, Relation, Service, Slot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAdminResource } from "./use-admin-data";

const CATEGORY_TO_CODE: Record<string, string> = {
  injections: "INJECTION",
  injection: "INJECTION",
  "iv-drips": "IV_DRIP",
  iv: "IV_DRIP",
  "wound-care": "WOUND_CARE",
  wound: "WOUND_CARE",
  "blood-tests": "BLOOD_TEST",
  blood: "BLOOD_TEST",
  ecg: "ECG",
  consult: "CONSULT",
};

function guessServiceCodesFromLead(lead: Lead): string[] {
  const cat = (lead.serviceCategory ?? "").toLowerCase().trim();
  if (cat && CATEGORY_TO_CODE[cat]) return [CATEGORY_TO_CODE[cat]];
  const msg = `${cat} ${lead.message ?? ""}`.toLowerCase();
  const out: string[] = [];
  if (/inject|vaccine/.test(msg)) out.push("INJECTION");
  if (/iv\b|drip|cannul/.test(msg)) out.push("IV_DRIP");
  if (/wound|dress|suture/.test(msg)) out.push("WOUND_CARE");
  if (/blood|lab/.test(msg)) out.push("BLOOD_TEST");
  if (/\becg\b|heart/.test(msg)) out.push("ECG");
  return out;
}

function guessRelationFromLead(lead: Lead): Relation {
  const who = (lead.whoFor ?? lead.message ?? "").toLowerCase();
  if (/parent|mother|father|mom|dad/.test(who)) return "parent";
  if (/spouse|wife|husband/.test(who)) return "spouse";
  if (/child|son|daughter/.test(who)) return "child";
  return "self";
}

function ConvertLeadForm({
  lead,
  open,
  onClose,
  onConverted,
  onPreviewRx,
}: {
  lead: Lead;
  open: boolean;
  onClose: () => void;
  onConverted?: (res: { booking: Booking; lead: Lead }) => void;
  onPreviewRx: () => void;
}) {
  const catalog = useAdminResource<{ packages: Package[]; services: Service[] }>(open ? "/admin/packages" : null);
  const today = todayIST();
  const dateOptions = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i)), [today]);

  const [patientName, setPatientName] = useState(lead.name || "");
  const [patientAge, setPatientAge] = useState("50");
  const [patientGender, setPatientGender] = useState<Gender>("female");
  const [relation, setRelation] = useState<Relation>(() => guessRelationFromLead(lead));
  const [line1, setLine1] = useState("");
  const [area, setArea] = useState(
    lead.area || (lead.city && /bengaluru|bangalore/i.test(lead.city) ? "HSR Layout" : lead.city || ""),
  );
  const [pincode, setPincode] = useState(lead.pincode || "560102");
  const [packageId, setPackageId] = useState<string>("none");
  const [serviceCodes, setServiceCodes] = useState<string[]>(() => guessServiceCodesFromLead(lead));
  const [quotedAmount, setQuotedAmount] = useState("");
  const [scheduledDate, setScheduledDate] = useState(today);
  const [slot, setSlot] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("pay_at_visit");
  const [markPaid, setMarkPaid] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("upi");
  const [notes, setNotes] = useState(lead.message || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<Booking | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const ctrl = new AbortController();
    Promise.resolve().then(() => {
      if (active) setSlotsLoading(true);
    });
    api
      .get<{ slots: Slot[] }>(`/slots?date=${scheduledDate}`, { signal: ctrl.signal })
      .then((res) => {
        if (!active) return;
        setSlots(res.slots);
        const firstAvail = res.slots.find((s) => s.available)?.slot ?? "";
        setSlot((cur) => (res.slots.some((s) => s.slot === cur && s.available) ? cur : firstAvail));
      })
      .catch(() => {
        if (!active) return;
        setSlots([]);
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [open, scheduledDate]);

  const packages = useMemo(() => (catalog.data?.packages ?? []).filter((p) => p.isActive), [catalog.data]);
  const services = useMemo(() => (catalog.data?.services ?? []).filter((s) => s.isActive !== false), [catalog.data]);
  const selectedPkg = packages.find((p) => p.id === packageId) ?? null;

  const effectiveCodes = useMemo(() => {
    const set = new Set<string>([...(selectedPkg?.serviceCodes ?? []), ...serviceCodes]);
    return [...set];
  }, [selectedPkg, serviceCodes]);

  const hasQuoteRequired = effectiveCodes.some((c) => services.find((s) => s.code === c)?.pricingMode === "quote_required");
  const estimatedCatalogAmount = useMemo(() => {
    const pkgAmt = selectedPkg?.price ?? 0;
    const pkgCodes = new Set(selectedPkg?.serviceCodes ?? []);
    const extras = serviceCodes
      .filter((c) => !pkgCodes.has(c))
      .reduce((sum, c) => sum + (services.find((s) => s.code === c)?.price ?? 0), 0);
    return pkgAmt + extras;
  }, [selectedPkg, serviceCodes, services]);

  const toggleService = (code: string) => {
    setServiceCodes((cur) => (cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code]));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!patientName.trim()) {
      setError("Enter patient name.");
      return;
    }
    if (!line1.trim()) {
      setError("Enter flat/house street address.");
      return;
    }
    if (!selectedPkg && serviceCodes.length === 0) {
      setError("Select a package or at least one service.");
      return;
    }
    if (!slot) {
      setError("Select an available slot.");
      return;
    }
    const parsedQuote = quotedAmount.trim() !== "" ? Number(quotedAmount) : undefined;
    if (hasQuoteRequired && (parsedQuote === undefined || !Number.isFinite(parsedQuote) || parsedQuote <= 0)) {
      setError("Enter the quoted amount (₹) confirmed with the patient for this Rx/nursing procedure.");
      return;
    }

    setSaving(true);
    try {
      const res = await api.post<{ booking: Booking; lead: Lead }>(`/admin/leads/${lead.id}/convert`, {
        patient: {
          name: patientName.trim(),
          age: Number(patientAge) || 0,
          gender: patientGender,
          relation,
        },
        address: {
          label: "Home",
          line1: line1.trim(),
          area: area.trim() || lead.area || "",
          city: "Bengaluru",
          pincode: pincode.replace(/\D/g, "").slice(0, 6),
        },
        packageId: selectedPkg?.id ?? null,
        serviceCodes,
        quotedAmount: parsedQuote,
        scheduledDate,
        slot,
        paymentMode,
        markPaid,
        paymentMethod: markPaid ? paymentMethod : undefined,
        notes: notes.trim() || undefined,
      });
      setCreatedBooking(res.booking);
      toast.success(`Converted to booking ${res.booking.code}`, {
        description: `${res.booking.patient.name} · ${formatINR(res.booking.amount)}`,
      });
      onConverted?.(res);
    } catch (err) {
      setError(errorMessage(err, "Couldn't convert this lead."));
    } finally {
      setSaving(false);
    }
  };

  if (createdBooking) {
    return (
      <div className="flex flex-col items-center gap-4 px-6 py-12 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-success-bg text-success">
          <Check className="size-6" />
        </span>
        <div>
          <h3 className="text-lg font-semibold">Booking {createdBooking.code} created</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Lead marked as converted and queued for dispatch ({formatINR(createdBooking.amount)}).
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link
            href={`/admin/bookings/${createdBooking.id}`}
            onClick={onClose}
            className="inline-flex h-10 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            Open Booking {createdBooking.code}
          </Link>
          <Button variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-1 flex-col" noValidate>
      <div className="flex flex-col gap-4 px-5 py-4">
        {lead.prescriptionFileId && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-aqua/60 px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-2 font-medium text-primary">
              <FileText className="size-4 shrink-0" />
              Prescription attached — automatically linked to the new booking
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 bg-card px-2.5 text-xs"
              onClick={onPreviewRx}
            >
              View Rx
            </Button>
          </div>
        )}

        {/* Patient */}
        <div className="grid gap-2.5 sm:grid-cols-4">
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="cl-pname" className="text-xs">Patient name *</Label>
            <Input id="cl-pname" value={patientName} onChange={(e) => setPatientName(e.target.value)} className="h-9" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cl-age" className="text-xs">Age *</Label>
            <Input id="cl-age" type="number" min={0} max={120} value={patientAge} onChange={(e) => setPatientAge(e.target.value)} className="h-9" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cl-gender" className="text-xs">Gender</Label>
            <Select value={patientGender} onValueChange={(v) => v && setPatientGender(v as Gender)}>
              <SelectTrigger id="cl-gender" className="h-9 bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="female">Female</SelectItem>
                <SelectItem value="male">Male</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="cl-rel" className="text-xs">Relation to caller</Label>
            <Select value={relation} onValueChange={(v) => v && setRelation(v as Relation)}>
              <SelectTrigger id="cl-rel" className="h-9 bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="self">Self</SelectItem>
                <SelectItem value="parent">Parent</SelectItem>
                <SelectItem value="spouse">Spouse</SelectItem>
                <SelectItem value="child">Child</SelectItem>
                <SelectItem value="other">Other family</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Address */}
        <div className="grid gap-2.5 sm:grid-cols-6">
          <div className="grid gap-1 sm:col-span-6">
            <Label htmlFor="cl-line1" className="text-xs">Full street / flat address *</Label>
            <Input
              id="cl-line1"
              value={line1}
              onChange={(e) => setLine1(e.target.value)}
              placeholder="Flat / apartment / street & landmark"
              className="h-9"
            />
          </div>
          <div className="grid gap-1 sm:col-span-4">
            <Label htmlFor="cl-area" className="text-xs">Area / locality</Label>
            <Input id="cl-area" value={area} onChange={(e) => setArea(e.target.value)} className="h-9" />
          </div>
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="cl-pin" className="text-xs">Pincode</Label>
            <Input
              id="cl-pin"
              inputMode="numeric"
              maxLength={6}
              value={pincode}
              onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="h-9 font-mono"
            />
          </div>
        </div>

        {/* Package + Services */}
        <div className="grid gap-2">
          <div className="grid gap-1">
            <Label htmlFor="cl-pkg" className="text-xs">Package (optional)</Label>
            <Select value={packageId} onValueChange={(v) => v && setPackageId(v as string)}>
              <SelectTrigger id="cl-pkg" className="h-9 bg-card">
                <SelectValue>
                  {(v: string) => {
                    if (v === "none") return "Individual service / procedure";
                    const p = packages.find((x) => x.id === v);
                    return p ? `${p.name} (${formatINR(p.price)})` : "Select package";
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Individual service / procedure</SelectItem>
                {packages.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} · {formatINR(p.price)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {services.map((s) => {
              const included = selectedPkg?.serviceCodes.includes(s.code) ?? false;
              const on = included || serviceCodes.includes(s.code);
              return (
                <button
                  key={s.code}
                  type="button"
                  disabled={included}
                  onClick={() => toggleService(s.code)}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors",
                    on ? "border-primary bg-aqua/60" : "border-border bg-card hover:bg-muted/40",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-3.5 shrink-0 place-items-center rounded border",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-input",
                    )}
                  >
                    {on && <Check className="size-2.5" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="block truncate font-medium">{s.shortName || s.name}</span>
                    <span className="text-[10.5px] text-muted-foreground tabular-nums">
                      {s.pricingMode === "quote_required" ? "Quote on Rx" : formatINR(s.price)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Slot */}
        <div className="grid gap-2.5 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="cl-date" className="text-xs">Visit date (IST)</Label>
            <Select value={scheduledDate} onValueChange={(v) => v && setScheduledDate(v as string)}>
              <SelectTrigger id="cl-date" className="h-9 bg-card">
                <SelectValue>{(v: string) => `${dayLabel(v)} (${v})`}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {dateOptions.map((d) => (
                  <SelectItem key={d} value={d}>
                    {dayLabel(d)} · {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cl-slot" className="text-xs">Visit slot *</Label>
            <Select value={slot} onValueChange={(v) => v && setSlot(v as string)} disabled={slotsLoading}>
              <SelectTrigger id="cl-slot" className="h-9 bg-card">
                <SelectValue placeholder={slotsLoading ? "Loading..." : "Pick slot"}>
                  {(v: string) => (v ? slotLabel(v) : "Pick slot")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {slots.map((s) => (
                  <SelectItem key={s.slot} value={s.slot} disabled={!s.available}>
                    <span className="flex items-center gap-1.5">
                      {s.slot === EXPRESS_SLOT && <Zap className="size-3 text-primary" />}
                      <span>{slotLabel(s.slot)}</span>
                      {!s.available && <span className="text-[11px] text-muted-foreground">(Full/Past)</span>}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Quote & Payment */}
        <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="cl-quote" className="text-xs">
              {hasQuoteRequired ? "Quoted amount (₹) *" : "Custom quote override (₹)"}
            </Label>
            <Input
              id="cl-quote"
              type="number"
              min={0}
              value={quotedAmount}
              onChange={(e) => setQuotedAmount(e.target.value)}
              placeholder={String(estimatedCatalogAmount)}
              className="h-8 bg-card tabular-nums"
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="cl-pmode" className="text-xs">Payment mode</Label>
            <Select value={paymentMode} onValueChange={(v) => v && setPaymentMode(v as PaymentMode)}>
              <SelectTrigger id="cl-pmode" className="h-8 bg-card">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pay_at_visit">Pay at visit (UPI / Cash)</SelectItem>
                <SelectItem value="prepaid">Prepaid</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3 sm:col-span-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <Switch checked={markPaid} onCheckedChange={setMarkPaid} />
              Mark already paid
            </label>
            {markPaid && (
              <Select value={paymentMethod} onValueChange={(v) => v && setPaymentMethod(v as PaymentMethod)}>
                <SelectTrigger className="h-7 w-32 bg-card text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="card">Card</SelectItem>
                  <SelectItem value="netbanking">NetBanking</SelectItem>
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        <div className="grid gap-1">
          <Label htmlFor="cl-notes" className="text-xs">Booking notes</Label>
          <Textarea
            id="cl-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="min-h-16"
          />
        </div>

        {error && (
          <p className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs font-medium text-danger">
            {error}
          </p>
        )}
      </div>

      <SheetFooter className="border-t border-border bg-muted/30 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs text-muted-foreground tabular-nums">
          Final amount:{" "}
          <span className="text-sm font-semibold text-foreground">
            {formatINR(quotedAmount.trim() !== "" ? Number(quotedAmount) || 0 : estimatedCatalogAmount)}
          </span>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving && <Loader2 className="animate-spin" />}
            Create & Convert
          </Button>
        </div>
      </SheetFooter>
    </form>
  );
}

/**
 * 1-Click "Convert Lead to Booking" Drawer (`POST /api/admin/leads/[id]/convert`).
 * Keys the inner form by `lead.id` so opening a new lead cleanly resets state without effects.
 */
export function ConvertLeadDrawer({
  lead,
  open,
  onOpenChange,
  onConverted,
}: {
  lead: Lead | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConverted?: (res: { booking: Booking; lead: Lead }) => void;
}) {
  const [rxPreviewOpen, setRxPreviewOpen] = useState(false);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-xl">
          <SheetHeader className="border-b border-border px-5 py-4">
            <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
              <Sparkles className="size-4 text-primary" />
              Convert to Booking
              {lead && <LeadTypeBadge type={lead.leadType} />}
            </SheetTitle>
            {lead && (
              <SheetDescription>
                {lead.name} · {formatPhone(lead.phone)}
                {lead.area ? ` · ${lead.area}` : ""}
              </SheetDescription>
            )}
          </SheetHeader>

          {lead && (
            <ConvertLeadForm
              key={lead.id}
              lead={lead}
              open={open}
              onClose={() => onOpenChange(false)}
              onConverted={onConverted}
              onPreviewRx={() => setRxPreviewOpen(true)}
            />
          )}
        </SheetContent>
      </Sheet>

      <FilePreviewDialog
        fileId={lead?.prescriptionFileId ?? null}
        open={rxPreviewOpen}
        onOpenChange={setRxPreviewOpen}
        title={lead ? `Prescription · ${lead.name}` : "Prescription"}
      />
    </>
  );
}
