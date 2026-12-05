"use client";

import { Check, ChevronDown, Loader2, Stethoscope, UserMinus, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface CampDoctorOption {
  id: string;
  name: string;
  specialization: string | null;
}

/** Active patients per doctor id, for showing each doctor's load next to their name. */
export type DoctorLoad = Record<string, number>;

function initials(name: string): string {
  const parts = name
    .replace(/^dr\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() || "D";
}

function loadText(n: number): string {
  return n === 0 ? "No patients yet" : `${n} patient${n === 1 ? "" : "s"}`;
}

/** Saves one patient's doctor (null removes it). Throws on failure. */
export async function saveDoctorAssignment(campId: string, registrationId: string, doctorId: string | null) {
  await api.patch(`/admin/camps/${campId}/registrations/${registrationId}/assign-doctor`, { doctorId });
}

/**
 * The list of doctors as large, tappable rows: initials, name, speciality and current load.
 * Used inside the row picker, the patient drawer and the bulk dialog.
 */
export function DoctorChoiceList({
  doctors,
  load,
  selectedId,
  busyId,
  onSelect,
  name,
}: {
  doctors: CampDoctorOption[];
  load: DoctorLoad;
  selectedId: string | null;
  busyId?: string | null;
  onSelect: (doctor: CampDoctorOption) => void;
  /** Accessible name of the group. */
  name: string;
}) {
  if (doctors.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">
        No active doctors yet. Add one under Staff.
      </p>
    );
  }
  return (
    <div role="radiogroup" aria-label={name} className="flex flex-col gap-1.5">
      {doctors.map((d) => {
        const on = selectedId === d.id;
        const busy = busyId === d.id;
        return (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={Boolean(busyId)}
            onClick={() => onSelect(d)}
            className={cn(
              "flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors focus-ring disabled:opacity-70",
              on ? "border-[#014C5E] bg-[#014C5E]/[0.06]" : "border-border bg-card hover:bg-muted/50",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold",
                on ? "bg-[#014C5E] text-white" : "bg-[#E4EFF2] text-[#014C5E]",
              )}
            >
              {initials(d.name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-foreground">{d.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {[d.specialization, loadText(load[d.id] ?? 0)].filter(Boolean).join(" · ")}
              </span>
            </span>
            {busy ? (
              <Loader2 className="size-4 shrink-0 animate-spin text-[#014C5E]" aria-hidden />
            ) : on ? (
              <Check className="size-4 shrink-0 text-[#014C5E]" aria-hidden />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One-tap doctor picker for a queue row. Shows the assigned doctor (or "Assign doctor"), opens a
 * list with each doctor's load, and saves the moment a doctor is tapped, with Undo in the toast.
 */
export function DoctorAssignPicker({
  campId,
  registrationId,
  patientName,
  assignedDoctorId,
  assignedDoctorName,
  doctors,
  load,
  onChange,
  onSaved,
}: {
  campId: string;
  registrationId: string;
  patientName: string;
  assignedDoctorId: string | null;
  assignedDoctorName: string | null;
  doctors: CampDoctorOption[];
  load: DoctorLoad;
  /** Optimistic local update. */
  onChange: (doctorId: string | null, doctorName: string | null) => void;
  /** After the server confirms (refresh the queue). */
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const assign = async (doctor: CampDoctorOption | null) => {
    const prev = { id: assignedDoctorId, name: assignedDoctorName };
    const nextId = doctor?.id ?? null;
    if (nextId === prev.id) {
      setOpen(false);
      return;
    }
    setBusyId(nextId ?? "none");
    onChange(nextId, doctor?.name ?? null);
    try {
      await saveDoctorAssignment(campId, registrationId, nextId);
      setOpen(false);
      onSaved();
      toast.success(doctor ? `${patientName} → ${doctor.name}` : `Doctor removed for ${patientName}`, {
        action: {
          label: "Undo",
          onClick: () => {
            onChange(prev.id, prev.name);
            void saveDoctorAssignment(campId, registrationId, prev.id)
              .then(onSaved)
              .catch((err) => toast.error("Could not undo", { description: errorMessage(err) }));
          },
        },
      });
    } catch (err) {
      onChange(prev.id, prev.name);
      toast.error("Could not assign doctor", { description: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={
              assignedDoctorName ? `Doctor: ${assignedDoctorName}. Change doctor` : `Assign a doctor to ${patientName}`
            }
            className={cn(
              "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition-colors focus-ring",
              assignedDoctorName
                ? "bg-indigo-50 text-indigo-900 ring-1 ring-indigo-200 hover:bg-indigo-100"
                : "border border-dashed border-indigo-300 text-indigo-800 hover:bg-indigo-50",
            )}
          />
        }
      >
        {assignedDoctorName ? (
          <Stethoscope className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <UserPlus className="size-3.5 shrink-0" aria-hidden />
        )}
        <span className="truncate">{assignedDoctorName ?? "Assign doctor"}</span>
        <ChevronDown className="size-3 shrink-0 opacity-70" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(20rem,calc(100vw-2rem))] gap-2 p-2"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="px-1 pt-0.5 text-xs font-semibold text-muted-foreground">
          Doctor for <span className="text-foreground">{patientName}</span>
        </p>
        <DoctorChoiceList
          name={`Doctor for ${patientName}`}
          doctors={doctors}
          load={load}
          selectedId={assignedDoctorId}
          busyId={busyId}
          onSelect={(d) => void assign(d)}
        />
        {assignedDoctorId && (
          <button
            type="button"
            disabled={Boolean(busyId)}
            onClick={() => void assign(null)}
            className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-ring"
          >
            <UserMinus className="size-3.5" aria-hidden />
            Remove doctor
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
