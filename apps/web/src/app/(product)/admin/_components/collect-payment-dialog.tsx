"use client";

import { useState } from "react";
import { Banknote, Loader2, QrCode, Wallet } from "lucide-react";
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
import { api, errorMessage } from "@/lib/api";
import { formatINR } from "@/lib/format";
import type { Booking } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Mark Pay-at-Visit (or pending) payment collected via UPI QR or Cash (Tweak #2). */
export function CollectPaymentDialog({
  booking,
  open,
  onOpenChange,
  onCollected,
}: {
  booking: Booking;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCollected?: (b: Booking) => void;
}) {
  const [method, setMethod] = useState<"upi" | "cash">("upi");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/collect-payment`, {
        method,
        reference: reference.trim() || undefined,
      });
      toast.success(`Payment recorded for ${booking.code}`, {
        description: `${formatINR(booking.amount)} via ${method === "upi" ? "UPI QR" : "Cash"}`,
      });
      setReference("");
      onCollected?.(res.booking);
      onOpenChange(false);
    } catch (err) {
      toast.error("Couldn't record payment", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-5 sm:max-w-[440px]">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Wallet className="size-4 text-primary" />
              Mark Payment Collected
            </DialogTitle>
            <DialogDescription>
              Confirm {formatINR(booking.amount)} collected for {booking.code} ({booking.patient.name}). Logged to DPDP audit ledger and sends receipt to customer.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Payment method">
              {(
                [
                  { id: "upi", label: "UPI QR", sub: "GPay / PhonePe / Paytm", icon: QrCode },
                  { id: "cash", label: "Cash", sub: "Handed to RN / office", icon: Banknote },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                const active = method === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMethod(m.id)}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors outline-none focus-ring",
                      active ? "border-primary bg-aqua/60 text-foreground" : "border-border bg-card hover:bg-muted/40",
                    )}
                  >
                    <Icon className={cn("size-4", active ? "text-primary" : "text-muted-foreground")} />
                    <span className="text-sm font-semibold">{m.label}</span>
                    <span className="text-[11px] text-muted-foreground">{m.sub}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="cp-ref" className="text-xs">
                {method === "upi" ? "UPI UTR / Transaction ID (optional)" : "Receipt note (optional)"}
              </Label>
              <Input
                id="cp-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={method === "upi" ? "e.g., UTR432198765432" : "e.g., Cash handed to RN Kavya"}
                className="h-9"
              />
            </div>
          </div>

          <DialogFooter className="-mx-5 -mb-5 px-5">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="min-w-36">
              {saving && <Loader2 className="animate-spin" />}
              Confirm {formatINR(booking.amount)} Paid
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
