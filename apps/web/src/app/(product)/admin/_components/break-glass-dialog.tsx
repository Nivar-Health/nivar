"use client";

import { useState } from "react";
import { Loader2, ShieldAlert, Unlock } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import type { ClinicalAlert, ClinicalReport, Ecg, Report, Stethoscope, Vitals } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface BreakGlassSession {
  unlockToken: string;
  expiresAt: string;
  clinical: {
    vitals: Vitals | null;
    ecg: Ecg | null;
    stethoscope: Stethoscope | null;
    report: Report | null;
    clinicalReport: ClinicalReport | null;
    clinicalReports: ClinicalReport[];
    alerts: ClinicalAlert[];
  };
}

const PRESET_REASONS = [
  "Investigating patient escalation on report delivery",
  "Clinical QA review of critical red-flag alert",
  "Verifying prescription / pharmacy query from family",
  "Resolving billing / service scope dispute",
];

/**
 * 1-Click Audited 15-Min Break-Glass Modal (Decision D6).
 * Calls `POST /api/admin/bookings/[id]/break-glass` -> writes `BREAK_GLASS_CLINICAL_VIEW` to `audit_logs`.
 */
export function BreakGlassDialog({
  bookingId,
  bookingCode,
  open,
  onOpenChange,
  onUnlocked,
}: {
  bookingId: string;
  bookingCode: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnlocked: (session: BreakGlassSession) => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 5) {
      setError("Enter a specific operational or QA reason (at least 5 characters).");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const res = await api.post<BreakGlassSession>(`/admin/bookings/${bookingId}/break-glass`, {
        reason: trimmed,
      });
      toast.success("Read-only clinical view unlocked for 15 minutes", {
        description: "Access recorded in immutable DPDP audit log.",
      });
      setReason("");
      onUnlocked(res);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't unlock clinical view."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-5 sm:max-w-[500px]">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <ShieldAlert className="size-4 text-danger" />
              Unlock Clinical View ({bookingCode})
            </DialogTitle>
            <DialogDescription>
              Break-Glass grants temporary <strong>15-minute read-only access</strong> to Tier-2 clinical PHI (vitals, ECG waveform, SOAP notes, e-Rx). Your identity, timestamp, and reason are permanently logged under DPDP Rules 2025.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 py-4">
            <div className="flex flex-wrap gap-1.5">
              {PRESET_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setReason(preset);
                    setError(null);
                  }}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-left text-xs transition-colors outline-none focus-ring",
                    reason === preset
                      ? "border-primary bg-aqua text-primary"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="bg-reason" className="text-xs font-medium">
                Justification for clinical record access * (min 5 characters)
              </Label>
              <Textarea
                id="bg-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="State why Ops needs read-only access to clinical PHI..."
                className="min-h-20"
              />
            </div>

            {error && (
              <p className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs font-medium text-danger">
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="-mx-5 -mb-5 px-5">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || reason.trim().length < 5}
              className="min-w-44 bg-danger text-white hover:bg-danger-hover"
            >
              {saving ? <Loader2 className="animate-spin" /> : <Unlock />}
              Unlock Read-Only (15m)
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
