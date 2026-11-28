"use client";

import { useState } from "react";
import { Award, Check, ChevronDown, Coffee, Loader2, Moon, Radio, Stethoscope, Truck } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { DutyStatus, User, UserSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

interface DutyOption {
  value: DutyStatus;
  label: string;
  shortLabel: string;
  description: string;
  dotClass: string;
  pillClass: string;
  icon: typeof Radio;
}

const DOCTOR_OPTIONS: DutyOption[] = [
  {
    value: "available",
    label: "Available (Live)",
    shortLabel: "Available",
    description: "Accepting live RN consults & alerts",
    dotClass: "bg-[#16A34A]",
    pillClass: "border-[#16A34A]/40 bg-[#ECFDF5] text-[#166534]",
    icon: Radio,
  },
  {
    value: "in_consult",
    label: "In Consult",
    shortLabel: "In Consult",
    description: "Currently on an active video consultation",
    dotClass: "bg-[#147A74]",
    pillClass: "border-[#147A74]/40 bg-[#E6F4F3] text-[#0F5C58]",
    icon: Stethoscope,
  },
  {
    value: "on_break",
    label: "On Break",
    shortLabel: "On Break",
    description: "Temporarily paused — stays signed in",
    dotClass: "bg-[#D97706]",
    pillClass: "border-[#D97706]/40 bg-[#FEF3C7] text-[#92400E]",
    icon: Coffee,
  },
  {
    value: "off_duty",
    label: "Off Duty",
    shortLabel: "Off Duty",
    description: "Not routing new visits — login stays active",
    dotClass: "bg-muted-foreground",
    pillClass: "border-border bg-muted text-muted-foreground",
    icon: Moon,
  },
];

const NURSE_OPTIONS: DutyOption[] = [
  {
    value: "available",
    label: "Available",
    shortLabel: "Available",
    description: "Ready for home visit dispatch",
    dotClass: "bg-[#16A34A]",
    pillClass: "border-[#16A34A]/40 bg-[#ECFDF5] text-[#166534]",
    icon: Radio,
  },
  {
    value: "on_visit",
    label: "On Visit",
    shortLabel: "On Visit",
    description: "Currently traveling or at patient home",
    dotClass: "bg-[#147A74]",
    pillClass: "border-[#147A74]/40 bg-[#E6F4F3] text-[#0F5C58]",
    icon: Truck,
  },
  {
    value: "on_break",
    label: "On Break",
    shortLabel: "On Break",
    description: "Short shift break — login stays active",
    dotClass: "bg-[#D97706]",
    pillClass: "border-[#D97706]/40 bg-[#FEF3C7] text-[#92400E]",
    icon: Coffee,
  },
  {
    value: "off_duty",
    label: "Off Duty",
    shortLabel: "Off Duty",
    description: "Shift ended — not dispatched for new visits",
    dotClass: "bg-muted-foreground",
    pillClass: "border-border bg-muted text-muted-foreground",
    icon: Moon,
  },
];

/**
 * Header shift availability control backed by `PATCH /api/me/duty`.
 * Decoupled from `profiles.is_active` so going `off_duty` or `on_break` never locks staff out.
 */
export function DutyStatusControl({
  role = "doctor",
  activeLiveCount = 0,
  compact = false,
  className,
}: {
  role?: "doctor" | "nurse";
  /** Active STAT/live visits count — warns softly before switching off_duty. */
  activeLiveCount?: number;
  compact?: boolean;
  className?: string;
}) {
  const { user, setUser } = useAuth();
  const [saving, setSaving] = useState(false);

  const options = role === "nurse" ? NURSE_OPTIONS : DOCTOR_OPTIONS;
  const currentValue: DutyStatus = user?.dutyStatus ?? "available";
  const current = options.find((o) => o.value === currentValue) ?? options[0];

  const updateDuty = async (next: DutyStatus) => {
    if (next === currentValue || saving) return;
    if (next === "off_duty" && activeLiveCount > 0) {
      toast.warning(`You still have ${activeLiveCount} active live ${activeLiveCount === 1 ? "visit" : "visits"}`, {
        description: "Duty status updated, but finish or hand off active visits before closing your shift.",
      });
    }
    setSaving(true);
    try {
      const { user: updated } = await api.patch<{ user: User }>("/me/duty", { dutyStatus: next });
      setUser(updated);
      const opt = options.find((o) => o.value === next);
      toast.success(`Duty status: ${opt?.label ?? next}`);
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't update duty status."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            disabled={saving}
            aria-label={`Duty status: ${current.label}. Click to change.`}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border font-semibold transition-colors outline-none focus-ring",
              compact ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-[13px]",
              current.pillClass,
              className,
            )}
          />
        }
      >
        {saving ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <span className={cn("size-2 shrink-0 rounded-full", current.dotClass)} aria-hidden />
        )}
        <span className="whitespace-nowrap">{compact ? current.shortLabel : current.label}</span>
        <ChevronDown className="size-3.5 opacity-75" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Shift availability</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {options.map((opt) => {
            const Icon = opt.icon;
            const active = opt.value === currentValue;
            return (
              <DropdownMenuItem
                key={opt.value}
                onClick={() => void updateDuty(opt.value)}
                className="items-start gap-2.5 py-2"
              >
                <span className={cn("mt-1 size-2 shrink-0 rounded-full", opt.dotClass)} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                    {opt.label}
                  </p>
                  <p className="text-[11px] leading-snug text-muted-foreground">{opt.description}</p>
                </div>
                {active && <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Displays Doctor RMP Credentials cleanly (Tweak #4: supports `MBBS` alone + Reg # + Council).
 */
export function RmpCredentialsChip({
  doctor,
  className,
}: {
  doctor: Pick<User | UserSummary, "qualifications" | "registrationNo" | "councilName"> | null | undefined;
  className?: string;
}) {
  if (!doctor) return null;
  const quals = doctor.qualifications?.trim();
  const regNo = doctor.registrationNo?.trim();
  const verified = Boolean(quals && regNo);

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap",
        verified
          ? "border-[#147A74]/30 bg-[#E6F4F3]/70 text-[#0F5C58]"
          : "border-[#D97706]/40 bg-[#FEF3C7] text-[#92400E]",
        className,
      )}
      title={doctor.councilName || "Registered Medical Practitioner credentials"}
    >
      <Award className="size-3.5 shrink-0" aria-hidden />
      {verified ? (
        <span className="tabular-nums">
          {quals} · {regNo}
        </span>
      ) : (
        <span>RMP credentials incomplete</span>
      )}
    </span>
  );
}
