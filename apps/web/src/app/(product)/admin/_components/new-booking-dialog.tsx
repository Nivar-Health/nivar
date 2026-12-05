"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, Zap } from "lucide-react";
import { toast } from "sonner";
import { addDays, todayIST } from "@/components/ops/ist-utils";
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
import { EXPRESS_SLOT, dayLabel, formatINR, slotLabel } from "@/lib/format";
import type { Booking, Gender, Package, PaymentMethod, PaymentMode, Relation, Service, Slot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAdminResource } from "./use-admin-data";

const RELATIONS: { value: Relation; label: string }[] = [
  { value: "self", label: "Self" },
  { value: "parent", label: "Parent" },
  { value: "spouse", label: "Spouse" },
  { value: "child", label: "Child" },
  { value: "other", label: "Other family" },
];

const GENDERS: { value: Gender; label: string }[] = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
];

/**
 * Quick Admin "New Booking" Modal (`POST /api/admin/bookings`).
 * Lets dispatchers create bookings for phone/WhatsApp patients directly,
 * supporting fixed packages, individual tests, quote-on-Rx nursing procedures, and Pay-at-Visit.
 */
export function NewBookingDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (booking: Booking) => void;
}) {
  const router = useRouter();
  const catalog = useAdminResource<{ packages: Package[]; services: Service[] }>(open ? "/admin/packages" : null);
  const today = todayIST();
  const dateOptions = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i)), [today]);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [sameAsCustomer, setSameAsCustomer] = useState(true);
  const [patientName, setPatientName] = useState("");
  const [patientAge, setPatientAge] = useState("45");
  const [patientGender, setPatientGender] = useState<Gender>("female");
  const [relation, setRelation] = useState<Relation>("self");
  const [line1, setLine1] = useState("");
  const [area, setArea] = useState("HSR Layout");
  const [pincode, setPincode] = useState("560102");
  const [packageId, setPackageId] = useState<string>("none");
  const [serviceCodes, setServiceCodes] = useState<string[]>([]);
  const [quotedAmount, setQuotedAmount] = useState("");
  const [scheduledDate, setScheduledDate] = useState(today);
  const [slot, setSlot] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("pay_at_visit");
  const [markPaid, setMarkPaid] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("upi");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const resetForm = () => {
    setCustomerName("");
    setCustomerPhone("");
    setSameAsCustomer(true);
    setPatientName("");
    setPatientAge("45");
    setPatientGender("female");
    setRelation("self");
    setLine1("");
    setArea("HSR Layout");
    setPincode("560102");
    setPackageId("none");
    setServiceCodes([]);
    setQuotedAmount("");
    setScheduledDate(today);
    setPaymentMode("pay_at_visit");
    setMarkPaid(false);
    setPaymentMethod("upi");
    setNotes("");
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const pName = (sameAsCustomer ? customerName : patientName).trim();
    if (!customerPhone.trim()) {
      setError("Enter customer mobile number (10 digits).");
      return;
    }
    if (!pName) {
      setError("Enter patient name.");
      return;
    }
    if (!line1.trim()) {
      setError("Enter street/flat address line.");
      return;
    }
    if (!selectedPkg && serviceCodes.length === 0) {
      setError("Select a check-up package or at least one service.");
      return;
    }
    if (!slot) {
      setError("Pick an available visit slot.");
      return;
    }
    const parsedQuote = quotedAmount.trim() !== "" ? Number(quotedAmount) : undefined;
    if (hasQuoteRequired && (parsedQuote === undefined || !Number.isFinite(parsedQuote) || parsedQuote <= 0)) {
      setError("Enter the agreed quoted amount (₹) for quote-on-Rx services.");
      return;
    }

    setSaving(true);
    try {
      const res = await api.post<{ booking: Booking }>("/admin/bookings", {
        customerPhone: customerPhone.trim(),
        customerName: customerName.trim() || pName,
        patient: {
          name: pName,
          age: Number(patientAge) || 0,
          gender: patientGender,
          relation: sameAsCustomer ? "self" : relation,
        },
        address: {
          label: "Home",
          line1: line1.trim(),
          area: area.trim(),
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
      toast.success(`Booking ${res.booking.code} created`, {
        description: `${res.booking.patient.name} · ${formatINR(res.booking.amount)}`,
        action: {
          label: "Open",
          onClick: () => router.push(`/admin/bookings/${res.booking.id}`),
        },
      });
      onCreated?.(res.booking);
      resetForm();
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't create booking."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[640px]">
        <form onSubmit={submit} noValidate>
          <DialogHeader className="px-5 pt-5">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Plus className="size-4 text-primary" />
              New booking (Phone / WhatsApp)
            </DialogTitle>
            <DialogDescription>
              Create a confirmed booking directly for an inbound caller. Existing customers are matched by phone.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 px-5 py-4">
            {/* Customer & Patient */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="nb-phone" className="text-xs">Customer phone *</Label>
                <Input
                  id="nb-phone"
                  inputMode="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="h-9"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="nb-cname" className="text-xs">Caller / account name *</Label>
                <Input
                  id="nb-cname"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Full name"
                  className="h-9"
                />
              </div>
            </div>

            <div className="rounded-xl border border-border bg-muted/30 p-3">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">Patient details</span>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <Switch checked={sameAsCustomer} onCheckedChange={setSameAsCustomer} />
                  Same as caller
                </label>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-4">
                {!sameAsCustomer && (
                  <div className="grid gap-1 sm:col-span-2">
                    <Label htmlFor="nb-pname" className="text-xs">Patient name *</Label>
                    <Input
                      id="nb-pname"
                      value={patientName}
                      onChange={(e) => setPatientName(e.target.value)}
                      placeholder="Full name"
                      className="h-8 bg-card"
                    />
                  </div>
                )}
                <div className="grid gap-1">
                  <Label htmlFor="nb-age" className="text-xs">Age *</Label>
                  <Input
                    id="nb-age"
                    type="number"
                    min={0}
                    max={120}
                    value={patientAge}
                    onChange={(e) => setPatientAge(e.target.value)}
                    className="h-8 bg-card"
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="nb-gender" className="text-xs">Gender</Label>
                  <Select value={patientGender} onValueChange={(v) => v && setPatientGender(v as Gender)}>
                    <SelectTrigger id="nb-gender" className="h-8 bg-card">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {GENDERS.map((g) => (
                        <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {!sameAsCustomer && (
                  <div className="grid gap-1 sm:col-span-2">
                    <Label htmlFor="nb-rel" className="text-xs">Relation</Label>
                    <Select value={relation} onValueChange={(v) => v && setRelation(v as Relation)}>
                      <SelectTrigger id="nb-rel" className="h-8 bg-card">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {RELATIONS.map((r) => (
                          <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            </div>

            {/* Address */}
            <div className="grid gap-2.5 sm:grid-cols-6">
              <div className="grid gap-1 sm:col-span-6">
                <Label htmlFor="nb-line1" className="text-xs">Flat / house / society address *</Label>
                <Input
                  id="nb-line1"
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="Flat / house no., building, street"
                  className="h-9"
                />
              </div>
              <div className="grid gap-1 sm:col-span-4">
                <Label htmlFor="nb-area" className="text-xs">Locality / area</Label>
                <Input
                  id="nb-area"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  placeholder="Area or locality"
                  className="h-9"
                />
              </div>
              <div className="grid gap-1 sm:col-span-2">
                <Label htmlFor="nb-pin" className="text-xs">Pincode</Label>
                <Input
                  id="nb-pin"
                  inputMode="numeric"
                  maxLength={6}
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6-digit pincode"
                  className="h-9 font-mono"
                />
              </div>
            </div>

            {/* Package & Services */}
            <div className="grid gap-2.5">
              <div className="grid gap-1">
                <Label htmlFor="nb-pkg" className="text-xs">Check-up package (optional)</Label>
                <Select value={packageId} onValueChange={(v) => v && setPackageId(v as string)}>
                  <SelectTrigger id="nb-pkg" className="h-9 bg-card">
                    <SelectValue>
                      {(v: string) => {
                        if (v === "none") return "No package — individual services";
                        const p = packages.find((x) => x.id === v);
                        return p ? `${p.name} (${formatINR(p.price)})` : "Select package";
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No package — individual services</SelectItem>
                    {packages.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} · {formatINR(p.price)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1.5">
                <Label className="text-xs">Services & nursing procedures</Label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {services.map((s) => {
                    const includedInPkg = selectedPkg?.serviceCodes.includes(s.code) ?? false;
                    const checked = includedInPkg || serviceCodes.includes(s.code);
                    return (
                      <button
                        key={s.code}
                        type="button"
                        disabled={includedInPkg}
                        onClick={() => toggleService(s.code)}
                        className={cn(
                          "flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors outline-none focus-ring",
                          checked ? "border-primary bg-aqua/60 text-foreground" : "border-border bg-card hover:bg-muted/40",
                          includedInPkg && "opacity-75",
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-3.5 shrink-0 place-items-center rounded border",
                            checked ? "border-primary bg-primary text-primary-foreground" : "border-input",
                          )}
                        >
                          {checked && <Check className="size-2.5" strokeWidth={3} />}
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
            </div>

            {/* Schedule & Slot */}
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="nb-date" className="text-xs">Date (IST)</Label>
                <Select value={scheduledDate} onValueChange={(v) => v && setScheduledDate(v as string)}>
                  <SelectTrigger id="nb-date" className="h-9 bg-card">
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
                <Label htmlFor="nb-slot" className="text-xs">Visit slot *</Label>
                <Select value={slot} onValueChange={(v) => v && setSlot(v as string)} disabled={slotsLoading}>
                  <SelectTrigger id="nb-slot" className="h-9 bg-card">
                    <SelectValue placeholder={slotsLoading ? "Loading slots..." : "Choose slot"}>
                      {(v: string) => (v ? slotLabel(v) : "Choose slot")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {slots.map((s) => (
                      <SelectItem key={s.slot} value={s.slot} disabled={!s.available}>
                        <span className="flex items-center gap-1.5">
                          {s.slot === EXPRESS_SLOT && <Zap className="size-3 text-primary" />}
                          <span>{slotLabel(s.slot)}</span>
                          {!s.available && <span className="text-[11px] text-muted-foreground">(Unavailable)</span>}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Pricing & Payment */}
            <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-3">
              <div className="grid gap-1">
                <Label htmlFor="nb-quote" className="text-xs">
                  {hasQuoteRequired ? "Quoted amount (₹) *" : "Amount override (₹)"}
                </Label>
                <Input
                  id="nb-quote"
                  type="number"
                  min={0}
                  value={quotedAmount}
                  onChange={(e) => setQuotedAmount(e.target.value)}
                  placeholder={String(estimatedCatalogAmount)}
                  className="h-8 bg-card tabular-nums"
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="nb-pmode" className="text-xs">Payment mode</Label>
                <Select value={paymentMode} onValueChange={(v) => v && setPaymentMode(v as PaymentMode)}>
                  <SelectTrigger id="nb-pmode" className="h-8 bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pay_at_visit">Pay at visit</SelectItem>
                    <SelectItem value="prepaid">Prepaid</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col justify-end gap-1">
                <label className="flex h-8 cursor-pointer items-center gap-2 text-xs font-medium">
                  <Switch checked={markPaid} onCheckedChange={setMarkPaid} />
                  Already paid
                </label>
                {markPaid && (
                  <Select value={paymentMethod} onValueChange={(v) => v && setPaymentMethod(v as PaymentMethod)}>
                    <SelectTrigger className="h-7 bg-card text-xs">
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
              <Label htmlFor="nb-notes" className="text-xs">Notes / symptoms (optional)</Label>
              <Textarea
                id="nb-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Caller context, gate instructions, or doctor instructions..."
                className="min-h-16"
              />
            </div>

            {error && (
              <p className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs font-medium text-danger">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="mx-0 mb-0 px-5">
            <div className="mr-auto text-xs text-muted-foreground tabular-nums">
              Total:{" "}
              <span className="font-semibold text-foreground">
                {formatINR(quotedAmount.trim() !== "" ? Number(quotedAmount) || 0 : estimatedCatalogAmount)}
              </span>
            </div>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="min-w-32">
              {saving && <Loader2 className="animate-spin" />}
              Create booking
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BookingCreatedLink({ booking }: { booking: Booking }) {
  return (
    <Link
      href={`/admin/bookings/${booking.id}`}
      className="font-mono text-xs font-semibold text-primary underline underline-offset-2"
    >
      {booking.code}
    </Link>
  );
}
