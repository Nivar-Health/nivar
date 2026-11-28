"use client";

import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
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
import { api, errorMessage } from "@/lib/api";
import type { DutyStatus, ServiceZone, StaffMember } from "@/lib/types";
import { cn } from "@/lib/utils";
import { HUBS, SPECIALIZATIONS } from "./add-staff-dialog";
import { useAdminResource } from "./use-admin-data";

const DUTY_OPTIONS: { value: DutyStatus; label: string }[] = [
  { value: "available", label: "Available" },
  { value: "on_visit", label: "On Visit" },
  { value: "in_consult", label: "In Consult" },
  { value: "on_break", label: "On Break" },
  { value: "off_duty", label: "Off Duty" },
];

/**
 * Full Edit Staff Modal (`PATCH /api/admin/staff/[id]`).
 * Supports editing contact details, optional password reset, dutyStatus, hub, zoneIds,
 * and doctor credentials (MBBS alone cleanly accepted alongside KMC/NMC Reg #, councilName, HPR ID).
 */
export function EditStaffDialog({
  member,
  open,
  onOpenChange,
  onUpdated,
}: {
  member: StaffMember | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (staff: StaffMember) => void;
}) {
  const zonesRes = useAdminResource<{ zones: ServiceZone[] }>(open ? "/admin/zones" : null);
  const zones = zonesRes.data?.zones ?? [];

  const [name, setName] = useState(member?.name ?? "");
  const [email, setEmail] = useState(member?.email ?? "");
  const [phone, setPhone] = useState(member?.phone ?? "");
  const [password, setPassword] = useState("");
  const [qualifications, setQualifications] = useState(member?.qualifications ?? "");
  const [yearsExperience, setYearsExperience] = useState(member?.yearsExperience != null ? String(member.yearsExperience) : "");
  const [hub, setHub] = useState(member?.baseLocation?.label ?? HUBS[0].label);
  const [specialization, setSpecialization] = useState(member?.specialization ?? SPECIALIZATIONS[0]);
  const [registrationNo, setRegistrationNo] = useState(member?.registrationNo ?? "");
  const [councilName, setCouncilName] = useState(member?.councilName ?? "Karnataka Medical Council");
  const [hprId, setHprId] = useState(member?.hprId ?? "");
  const [dutyStatus, setDutyStatus] = useState<DutyStatus>(member?.dutyStatus ?? "available");
  const [zoneIds, setZoneIds] = useState<string[]>(member?.zoneIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!member) return null;

  const isNurse = member.role === "nurse";
  const isDoctor = member.role === "doctor";

  const toggleZone = (id: string) =>
    setZoneIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Name is required.");
      return;
    }
    if (isDoctor && !registrationNo.trim()) {
      setError("RMP registration number is required for doctors.");
      return;
    }
    if (password && password.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }

    setSaving(true);
    const chosenHub = HUBS.find((h) => h.label === hub);
    const body: Record<string, unknown> = {
      name: name.trim(),
      email: email.trim() || undefined,
      phone: phone.trim() || undefined,
      password: password || undefined,
      dutyStatus,
      ...(member.role !== "admin"
        ? {
            qualifications: qualifications.trim() || undefined,
            yearsExperience: yearsExperience !== "" ? Number(yearsExperience) : undefined,
            zoneIds,
          }
        : {}),
      ...(isNurse && chosenHub
        ? { baseLocation: { lat: chosenHub.lat, lng: chosenHub.lng, label: chosenHub.label } }
        : {}),
      ...(isDoctor
        ? {
            specialization,
            registrationNo: registrationNo.trim(),
            councilName: councilName.trim() || undefined,
            hprId: hprId.trim() || undefined,
          }
        : {}),
    };

    try {
      const res = await api.patch<{ staff: StaffMember }>(`/admin/staff/${member.id}`, body);
      toast.success(`${res.staff.name} updated`);
      onUpdated(res.staff);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't save staff profile."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-[580px]">
        <form onSubmit={submit} noValidate>
          <DialogHeader className="px-5 pt-5">
            <DialogTitle className="text-lg">Edit {member.name}</DialogTitle>
            <DialogDescription className="capitalize">
              {member.role} profile · changes apply immediately and are logged in the audit trail.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3.5 px-5 py-4 sm:grid-cols-2">
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="es-name" className="text-xs">Full name *</Label>
              <Input id="es-name" value={name} onChange={(e) => setName(e.target.value)} className="h-9" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="es-email" className="text-xs">Work email</Label>
              <Input id="es-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-9" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="es-phone" className="text-xs">Mobile</Label>
              <Input id="es-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-9" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="es-pass" className="text-xs">Reset password (optional)</Label>
              <Input
                id="es-pass"
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank to keep current"
                className="h-9"
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="es-duty" className="text-xs">Duty status</Label>
              <Select value={dutyStatus} onValueChange={(v) => v && setDutyStatus(v as DutyStatus)}>
                <SelectTrigger id="es-duty" className="h-9 bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DUTY_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {member.role !== "admin" && (
              <>
                <div className="grid gap-1">
                  <Label htmlFor="es-qual" className="text-xs">
                    Qualifications {isDoctor && <span className="text-muted-foreground">(MBBS alone accepted)</span>}
                  </Label>
                  <Input
                    id="es-qual"
                    value={qualifications}
                    onChange={(e) => setQualifications(e.target.value)}
                    placeholder={isDoctor ? "MBBS" : "B.Sc Nursing, BLS"}
                    className="h-9"
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="es-exp" className="text-xs">Experience (years)</Label>
                  <Input
                    id="es-exp"
                    type="number"
                    min={0}
                    max={60}
                    value={yearsExperience}
                    onChange={(e) => setYearsExperience(e.target.value)}
                    className="h-9"
                  />
                </div>
              </>
            )}

            {isNurse && (
              <div className="grid gap-1 sm:col-span-2">
                <Label htmlFor="es-hub" className="text-xs">Home hub</Label>
                <Select value={hub} onValueChange={(v) => v && setHub(v as string)}>
                  <SelectTrigger id="es-hub" className="h-9 bg-card">
                    <SelectValue>{(v: string) => v.replace("Nivar Hub, ", "")}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {HUBS.map((h) => (
                      <SelectItem key={h.label} value={h.label}>
                        {h.label.replace("Nivar Hub, ", "")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {isDoctor && (
              <>
                <div className="grid gap-1">
                  <Label htmlFor="es-spec" className="text-xs">Speciality</Label>
                  <Select value={specialization} onValueChange={(v) => v && setSpecialization(v as string)}>
                    <SelectTrigger id="es-spec" className="h-9 bg-card">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SPECIALIZATIONS.map((s) => (
                        <SelectItem key={s} value={s}>{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="es-reg" className="text-xs">RMP Registration no. *</Label>
                  <Input
                    id="es-reg"
                    value={registrationNo}
                    onChange={(e) => setRegistrationNo(e.target.value)}
                    placeholder="KMC-91402"
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="es-council" className="text-xs">Medical Council</Label>
                  <Input
                    id="es-council"
                    value={councilName}
                    onChange={(e) => setCouncilName(e.target.value)}
                    placeholder="Karnataka Medical Council"
                    className="h-9"
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="es-hpr" className="text-xs">ABDM HPR ID (optional)</Label>
                  <Input
                    id="es-hpr"
                    value={hprId}
                    onChange={(e) => setHprId(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </>
            )}

            {member.role !== "admin" && zones.length > 0 && (
              <div className="grid gap-1.5 sm:col-span-2">
                <Label className="text-xs">Assigned coverage zones</Label>
                <div className="flex flex-wrap gap-1.5">
                  {zones.map((z) => {
                    const on = zoneIds.includes(z.id);
                    return (
                      <button
                        key={z.id}
                        type="button"
                        onClick={() => toggleZone(z.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                          on ? "border-primary bg-aqua text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {on && <Check className="size-3" strokeWidth={2.5} />}
                        {z.name.split(" (")[0]}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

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
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
