"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Loader2, MapPin, Stethoscope, UserRound } from "lucide-react";
import { toast } from "sonner";
import { haversineKm, formatDistance } from "@/components/live";
import { DutyStatusBadge } from "@/components/ops/ops-badges";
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
import { UserAvatar } from "@/components/user-menu";
import { ApiError, api, errorMessage } from "@/lib/api";
import { scheduleLabel } from "@/lib/format";
import { refId, type Booking, type StaffMember } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BookingCode, ServiceChips } from "./admin-ui";
import { useAdminResource } from "./use-admin-data";

interface SlotConflictItem {
  role: string;
  staffId: string;
  bookingId: string;
  code: string;
  scheduledDate?: string;
  slot?: string;
}

function LoadPill({ n }: { n: number }) {
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full bg-background px-2 text-[11px] font-medium text-foreground ring-1 ring-border ring-inset tabular-nums">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", n === 0 ? "bg-success" : n < 3 ? "bg-saffron" : "bg-danger")}
      />
      {n === 0 ? "Free" : `${n} active`}
    </span>
  );
}

interface Option {
  member: StaffMember;
  detail: string;
  km?: number;
}

function dutyRank(status?: string): number {
  if (!status || status === "available") return 0;
  if (status === "on_visit" || status === "in_consult") return 1;
  if (status === "on_break") return 2;
  return 3; // off_duty
}

function StaffOption({ option, tag }: { option: Option; tag?: string }) {
  return (
    <span className="flex w-full min-w-0 items-center gap-2.5 py-0.5">
      <UserAvatar name={option.member.name} size="sm" className="[&_[data-slot=avatar-fallback]]:text-[10px]" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 text-[13px] font-medium break-words">{option.member.name}</span>
          <DutyStatusBadge status={option.member.dutyStatus} compact />
          {tag && (
            <span className="shrink-0 rounded bg-muted px-1 text-[10px] font-medium text-muted-foreground">
              {tag}
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-xs break-words text-muted-foreground">{option.detail}</span>
      </span>
      <LoadPill n={option.member.activeBookings} />
    </span>
  );
}

function StaffSelect({
  label,
  icon,
  options,
  value,
  onChange,
  suggestedId,
  loading,
}: {
  label: string;
  icon: React.ReactNode;
  options: Option[];
  value: string | null;
  onChange: (id: string) => void;
  suggestedId?: string;
  loading: boolean;
}) {
  const byId = new Map(options.map((o) => [o.member.id, o]));
  return (
    <div className="grid gap-1.5">
      <Label className="text-[13px] [&_svg]:size-3.5 [&_svg]:text-muted-foreground">
        {icon}
        {label}
      </Label>
      <Select value={value} onValueChange={(v) => v && onChange(v as string)} disabled={loading}>
        <SelectTrigger className="h-auto min-h-12 w-full bg-card py-1.5 pl-2.5">
          <SelectValue placeholder={loading ? "Loading..." : `Choose a ${label.toLowerCase()}`}>
            {(v: string | null) => {
              const o = v ? byId.get(v) : undefined;
              return o ? <StaffOption option={o} tag={o.member.id === suggestedId ? "Suggested" : undefined} /> : null;
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} className="p-1">
          {options.map((o) => (
            <SelectItem key={o.member.id} value={o.member.id} className="py-1.5 pr-8">
              <StaffOption option={o} tag={o.member.id === suggestedId ? "Suggested" : undefined} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function extractConflicts(err: unknown): SlotConflictItem[] {
  if (!(err instanceof ApiError) || err.status !== 409) return [];
  const raw = err.data as { error?: { code?: string; details?: { conflicts?: SlotConflictItem[] } } } | undefined;
  if (err.code !== "slot_conflict" && raw?.error?.code !== "slot_conflict") return [];
  return Array.isArray(raw?.error?.details?.conflicts) ? raw.error.details.conflicts : [];
}

/**
 * Pick / reassign a nurse and doctor for a booking (`POST /api/bookings/:id/assign`).
 * Works in `confirmed`, `assigned`, AND `en_route`, displays `dutyStatus` + distance,
 * and handles `409 slot_conflict` with explicit Shift-Lead override + reason.
 */
export function AssignDialog({
  booking,
  open,
  onOpenChange,
  onAssigned,
}: {
  booking: Booking | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAssigned?: (booking: Booking) => void;
}) {
  const { data, loading } = useAdminResource<{ staff: StaffMember[] }>(open ? "/admin/staff" : null, 800);
  const staff = data?.staff;

  const { nurses, doctors, suggestedNurse, suggestedDoctor } = useMemo(() => {
    const active = (staff ?? []).filter((s) => s.isActive !== false);
    const home = booking?.address;
    const nurses: Option[] = active
      .filter((s) => s.role === "nurse")
      .map((member) => {
        const base = member.baseLocation;
        const km = base && home ? haversineKm(base, home) : undefined;
        const hub = base?.label?.replace(/^Nivar Hub,\s*/i, "") ?? "No hub";
        return { member, km, detail: km !== undefined ? `${hub} hub · ${formatDistance(km)} away` : hub };
      })
      .sort(
        (a, b) =>
          dutyRank(a.member.dutyStatus) - dutyRank(b.member.dutyStatus) ||
          (a.km ?? 1e9) - (b.km ?? 1e9) ||
          a.member.activeBookings - b.member.activeBookings,
      );

    const needsCardio = booking?.serviceCodes.includes("ECG");
    const doctors: Option[] = active
      .filter((s) => s.role === "doctor")
      .map((member) => ({
        member,
        detail: [member.qualifications, member.specialization, member.yearsExperience ? `${member.yearsExperience} yrs` : null]
          .filter(Boolean)
          .join(" · "),
      }))
      .sort(
        (a, b) =>
          dutyRank(a.member.dutyStatus) - dutyRank(b.member.dutyStatus) ||
          a.member.activeBookings - b.member.activeBookings,
      );

    const suggestedNurse = (nurses.find((n) => n.member.dutyStatus !== "off_duty" && n.member.activeBookings < 3) ?? nurses[0])?.member.id;
    const leastLoad = doctors[0]?.member.activeBookings ?? 0;
    const cardio = doctors.find((d) => d.member.dutyStatus !== "off_duty" && /cardio/i.test(d.member.specialization ?? ""));
    const suggestedDoctor = (needsCardio && cardio && cardio.member.activeBookings <= leastLoad + 2 ? cardio : doctors[0])?.member.id;
    return { nurses, doctors, suggestedNurse, suggestedDoctor };
  }, [staff, booking]);

  const [picked, setPicked] = useState<{ key: string; nurse: string | null; doctor: string | null }>({
    key: "",
    nurse: null,
    doctor: null,
  });
  const [conflicts, setConflicts] = useState<SlotConflictItem[]>([]);
  const [forceOverride, setForceOverride] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const key = `${booking?.id}:${open}`;
  const nurseId = picked.key === key && picked.nurse ? picked.nurse : (refId(booking?.nurse) ?? suggestedNurse ?? null);
  const doctorId = picked.key === key && picked.doctor ? picked.doctor : (refId(booking?.doctor) ?? suggestedDoctor ?? null);
  const isReassign = Boolean(booking?.nurse);
  const isEnRouteSwap = booking?.status === "en_route";

  const resetConflict = () => {
    setConflicts([]);
    setForceOverride(false);
  };

  const submit = async () => {
    if (!booking || !nurseId || !doctorId) return;
    setSaving(true);
    try {
      const res = await api.post<{ booking: Booking }>(`/bookings/${booking.id}/assign`, {
        nurseId,
        doctorId,
        forceOverride,
        reason: reason.trim() || undefined,
      });
      const n = nurses.find((o) => o.member.id === nurseId)?.member.name;
      const d = doctors.find((o) => o.member.id === doctorId)?.member.name;
      toast.success(`${booking.code} ${isReassign ? "reassigned" : "assigned"}`, {
        description: [n, d].filter(Boolean).join(" and "),
      });
      resetConflict();
      setReason("");
      onAssigned?.(res.booking);
      onOpenChange(false);
    } catch (err) {
      const slotConflicts = extractConflicts(err);
      if (slotConflicts.length > 0) {
        setConflicts(slotConflicts);
        toast.warning("Slot conflict detected", {
          description: "Pick another available staff member or enable Shift-Lead override.",
        });
      } else {
        toast.error("Couldn't assign the care team", { description: errorMessage(err) });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          resetConflict();
          setReason("");
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="gap-4 p-5 sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="text-lg">
            {isEnRouteSwap ? "Reassign en-route care team" : isReassign ? "Reassign care team" : "Assign care team"}
          </DialogTitle>
          <DialogDescription>
            {isEnRouteSwap
              ? "Displaced staff are notified and removed immediately; visit resets to Assigned for the replacement RN."
              : "Both clinicians get notified instantly, and slot conflicts are checked automatically."}
          </DialogDescription>
        </DialogHeader>

        {booking && (
          <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 p-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-card text-foreground ring-1 ring-border">
              <MapPin className="size-4" />
            </span>
            <div className="min-w-0 flex-1 text-[13px] leading-snug">
              <div className="flex flex-wrap items-center gap-2">
                <BookingCode code={booking.code} />
                <span className="truncate font-medium">{booking.patient.name}</span>
                <span className="text-muted-foreground">
                  {booking.patient.age}
                  {booking.patient.gender?.[0]?.toUpperCase()}
                </span>
              </div>
              <div className="mt-0.5 truncate text-muted-foreground">
                {booking.address.area} · {scheduleLabel(booking.scheduledDate, booking.slot)}
              </div>
              <ServiceChips codes={booking.serviceCodes} max={7} className="mt-1.5" />
            </div>
          </div>
        )}

        <div className="grid gap-3.5">
          <StaffSelect
            label="Nurse"
            icon={<UserRound />}
            options={nurses}
            value={nurseId}
            onChange={(id) => {
              resetConflict();
              setPicked({ key, nurse: id, doctor: picked.key === key ? picked.doctor : null });
            }}
            suggestedId={suggestedNurse}
            loading={loading}
          />
          <StaffSelect
            label="Doctor"
            icon={<Stethoscope />}
            options={doctors}
            value={doctorId}
            onChange={(id) => {
              resetConflict();
              setPicked({ key, doctor: id, nurse: picked.key === key ? picked.nurse : null });
            }}
            suggestedId={suggestedDoctor}
            loading={loading}
          />

          {(isReassign || conflicts.length > 0) && (
            <div className="grid gap-1">
              <Label htmlFor="assign-reason" className="text-xs">
                {conflicts.length > 0 ? "Override reason (logged in audit trail)" : "Handover / reassignment note (optional)"}
              </Label>
              <Input
                id="assign-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={conflicts.length > 0 ? "e.g., Overlapping consult approved by Shift Lead" : "e.g., RN traffic delay, swapped nearby nurse"}
                className="h-9"
              />
            </div>
          )}

          {conflicts.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-danger/50 bg-danger-bg p-3 text-xs text-danger"
            >
              <div className="flex items-start gap-2 font-semibold">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p>Slot conflict detected for this visit window:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 font-normal text-foreground">
                    {conflicts.map((c, idx) => (
                      <li key={`${c.bookingId}-${idx}`}>
                        <span className="font-semibold capitalize">{c.role}</span> already booked on{" "}
                        <span className="font-mono font-semibold">{c.code}</span>
                        {c.slot ? ` (${c.slot})` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-danger/30 bg-card px-3 py-2 text-foreground">
                <span className="font-medium">Shift-Lead Override Conflict (audited)</span>
                <Switch checked={forceOverride} onCheckedChange={setForceOverride} />
              </label>
            </div>
          )}
        </div>

        <DialogFooter className="-mx-5 -mb-5 px-5">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={!nurseId || !doctorId || saving || loading || (conflicts.length > 0 && !forceOverride)}
            className="min-w-32"
          >
            {saving && <Loader2 className="animate-spin" />}
            {conflicts.length > 0 && forceOverride ? "Override & Assign" : isReassign ? "Reassign" : "Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
