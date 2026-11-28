"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, Loader2, Zap } from "lucide-react";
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
import { ApiError, api, errorMessage } from "@/lib/api";
import { EXPRESS_SLOT, dayLabel, scheduleLabel, slotLabel } from "@/lib/format";
import type { Booking, Slot } from "@/lib/types";

/** Reschedule booking date & live slot (`POST /api/bookings/[id]/reschedule`). */
export function RescheduleDialog({
  booking,
  open,
  onOpenChange,
  onRescheduled,
}: {
  booking: Booking;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRescheduled?: (b: Booking) => void;
}) {
  const today = todayIST();
  const dates = useMemo(() => Array.from({ length: 14 }, (_, i) => addDays(today, i)), [today]);
  const [date, setDate] = useState(booking.scheduledDate >= today ? booking.scheduledDate : today);
  const [slot, setSlot] = useState(booking.slot);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [reason, setReason] = useState("");
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [forceOverride, setForceOverride] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const ctrl = new AbortController();
    Promise.resolve().then(() => {
      if (active) setLoadingSlots(true);
    });
    api
      .get<{ slots: Slot[] }>(`/slots?date=${date}`, { signal: ctrl.signal })
      .then((res) => {
        if (!active) return;
        setSlots(res.slots);
        const first = res.slots.find((s) => s.available)?.slot ?? "";
        setSlot((cur) => (res.slots.some((s) => s.slot === cur && s.available) ? cur : first));
      })
      .catch(() => {
        if (active) setSlots([]);
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [open, date]);

  const submit = async () => {
    if (!slot) return;
    setSaving(true);
    try {
      const res = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/reschedule`, {
        scheduledDate: date,
        slot,
        reason: reason.trim() || undefined,
        forceOverride,
      });
      toast.success(`${booking.code} rescheduled`, {
        description: scheduleLabel(res.booking.scheduledDate, res.booking.slot),
      });
      setConflictMsg(null);
      setForceOverride(false);
      setReason("");
      onRescheduled?.(res.booking);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === "slot_conflict") {
        setConflictMsg(err.message);
      } else {
        toast.error("Couldn't reschedule", { description: errorMessage(err) });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-5 sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <CalendarClock className="size-4 text-primary" />
            Reschedule {booking.code}
          </DialogTitle>
          <DialogDescription>
            Currently {scheduleLabel(booking.scheduledDate, booking.slot)}. Patient and assigned care team are notified.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3.5">
          <div className="grid gap-1.5">
            <Label htmlFor="rs-date" className="text-xs">New date (IST)</Label>
            <Select
              value={date}
              onValueChange={(v) => {
                if (v) {
                  setDate(v as string);
                  setConflictMsg(null);
                  setForceOverride(false);
                }
              }}
            >
              <SelectTrigger id="rs-date" className="h-9 bg-card">
                <SelectValue>{(v: string) => `${dayLabel(v)} · ${v}`}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {dates.map((d) => (
                  <SelectItem key={d} value={d}>
                    {dayLabel(d)} · {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="rs-slot" className="text-xs">Available slot</Label>
            <Select
              value={slot}
              disabled={loadingSlots}
              onValueChange={(v) => {
                if (v) {
                  setSlot(v as string);
                  setConflictMsg(null);
                  setForceOverride(false);
                }
              }}
            >
              <SelectTrigger id="rs-slot" className="h-9 bg-card">
                <SelectValue placeholder={loadingSlots ? "Checking live slots..." : "Choose slot"}>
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

          <div className="grid gap-1.5">
            <Label htmlFor="rs-reason" className="text-xs">Reason (optional)</Label>
            <Input
              id="rs-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Patient requested later slot"
              className="h-9"
            />
          </div>

          {conflictMsg && (
            <div className="rounded-xl border border-danger/45 bg-danger-bg p-3 text-xs text-danger">
              <div className="flex items-start gap-2 font-medium">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>{conflictMsg}</span>
              </div>
              <label className="mt-2 flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-card px-3 py-2 text-foreground">
                <span className="font-medium">Override staff conflict (Shift Lead)</span>
                <Switch checked={forceOverride} onCheckedChange={setForceOverride} />
              </label>
            </div>
          )}
        </div>

        <DialogFooter className="-mx-5 -mb-5 px-5">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!slot || saving || (Boolean(conflictMsg) && !forceOverride)}>
            {saving && <Loader2 className="animate-spin" />}
            Save new slot
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
