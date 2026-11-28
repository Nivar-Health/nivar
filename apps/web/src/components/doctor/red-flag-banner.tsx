"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, PhoneCall, ShieldAlert, Siren } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { resolveRedFlagBannerState } from "@/lib/clinical-alerts";
import { formatTime } from "@/lib/format";
import type { Booking, ClinicalAlert } from "@/lib/types";
import { cn } from "@/lib/utils";
import { News2Badge, SeverityBadge } from "./severity-badge";

const QUICK_ACK_NOTES = [
  "Reviewed on video — patient stable, monitoring closely",
  "Known chronic baseline — documented in SOAP assessment",
  "Repeat measurement ordered with bedside RN",
] as const;

const QUICK_ER_NOTES = [
  "Advised immediate 108 ambulance / nearest ER transfer",
  "Unstable vitals — bedside RN initiating emergency handover",
] as const;

/**
 * Closed-loop Red-Flag Clinical Alert Banner.
 * - `mode="doctor"`: shows unresolved server `clinical_alerts` (or live NEWS2 >= 5 / critical threshold)
 *   with mandatory-reason Acknowledge/Override and Escalate to Emergency (108 / ER) actions.
 * - `mode="nurse"`: shows immediate bedside red-flag warning telling the RN that the duty doctor
 *   and ops team have been alerted, plus 1-tap Call 108.
 */
export function RedFlagBanner({
  booking,
  mode,
  onBookingUpdated,
  className,
}: {
  booking: Booking;
  mode: "doctor" | "nurse";
  onBookingUpdated?: (b: Booking) => void;
  className?: string;
}) {
  const [ackTarget, setAckTarget] = useState<{ alert: ClinicalAlert; action: "acknowledged" | "er_escalated" } | null>(
    null,
  );
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const resolved = resolveRedFlagBannerState(booking);

  if (resolved.kind === "none") return null;

  if (resolved.kind === "resolved") {
    const last = resolved.lastResolved;
    return (
      <section
        id="red-flag-alert-banner"
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#16A34A]/35 bg-[#ECFDF5] px-3.5 py-2.5 text-[#166534]",
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5 text-xs">
          <CheckCircle2 className="size-4 shrink-0 text-[#16A34A]" aria-hidden />
          <div className="min-w-0">
            <span className="font-semibold">
              {resolved.resolvedCount === 1
                ? "Clinical alert acknowledged"
                : `${resolved.resolvedCount} clinical alerts acknowledged`}
            </span>
            {last.resolvedAt && (
              <span className="ml-1.5 opacity-80 tabular-nums">({formatTime(last.resolvedAt)})</span>
            )}
            {last.resolutionNote && (
              <span className="ml-2 block truncate text-[11.5px] opacity-90 sm:inline">
                — {last.resolutionNote}
              </span>
            )}
          </div>
        </div>
        <News2Badge
          score={booking.news2Score ?? resolved.liveEval.news2Score}
          severity="none"
          hasSingleParameter3={false}
          size="xs"
        />
      </section>
    );
  }

  const { liveEval, openServerAlerts } = resolved;
  const isCritical = resolved.kind === "critical";

  const displayAlerts: Array<{ id?: string; severity: "warning" | "critical"; message: string; code: string; createdAt?: string; serverAlert?: ClinicalAlert }> =
    openServerAlerts.length > 0
      ? openServerAlerts.map((a) => ({
          id: a.id,
          severity: a.severity,
          message: a.message,
          code: a.code,
          createdAt: a.createdAt,
          serverAlert: a,
        }))
      : liveEval.alerts.map((a) => ({
          severity: a.severity,
          message: a.message,
          code: a.code,
        }));

  const primaryServerAlert = openServerAlerts.find((a) => a.severity === "critical") ?? openServerAlerts[0] ?? null;

  const openModal = (alert: ClinicalAlert, action: "acknowledged" | "er_escalated") => {
    setAckTarget({ alert, action });
    setNote(
      action === "er_escalated"
        ? "Advised immediate 108 ambulance / nearest ER transfer; bedside RN briefed on SBAR handover."
        : "",
    );
  };

  const submitAck = async () => {
    if (!ackTarget) return;
    const trimmed = note.trim();
    if (trimmed.length < 3) {
      toast.error("Enter a brief clinical note (at least 3 characters).");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post<{ alert: ClinicalAlert; booking: Booking }>(
        `/bookings/${booking.id}/alerts/${ackTarget.alert.id}/ack`,
        { resolutionNote: trimmed, action: ackTarget.action },
      );
      onBookingUpdated?.(res.booking);
      toast.success(
        ackTarget.action === "er_escalated"
          ? "Emergency (108 / ER) escalation logged"
          : "Clinical alert acknowledged",
      );
      setAckTarget(null);
      setNote("");
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't update clinical alert."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <section
        id="red-flag-alert-banner"
        tabIndex={-1}
        role="alert"
        aria-live={isCritical ? "assertive" : "polite"}
        className={cn(
          "rounded-2xl p-3.5 outline-none focus-ring",
          isCritical
            ? "border-2 border-[#DC2626] bg-[#FDE8E8] text-[#9B1C1C]"
            : "border-[1.5px] border-[#D97706] bg-[#FEF3C7] text-[#92400E]",
          className,
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <span
              className={cn(
                "mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl",
                isCritical ? "bg-[#DC2626] text-white" : "bg-[#D97706] text-white",
              )}
            >
              {isCritical ? <Siren className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge
                  tier={isCritical ? "stat" : "high"}
                  label={isCritical ? "STAT RED-FLAG ALERT" : "HIGH-RISK CLINICAL ALERT"}
                  size="xs"
                />
                <News2Badge
                  score={booking.news2Score ?? liveEval.news2Score}
                  severity={isCritical ? "critical" : "warning"}
                  hasSingleParameter3={liveEval.hasSingleParameter3}
                  size="xs"
                />
              </div>
              <ul className="mt-1.5 flex flex-col gap-1 text-[13px] font-medium leading-snug">
                {displayAlerts.slice(0, 4).map((a, idx) => (
                  <li key={a.id ?? `${a.code}-${idx}`} className="flex flex-wrap items-baseline gap-x-2">
                    <span>{a.message}</span>
                    {a.createdAt && (
                      <span className="text-[11px] font-normal opacity-75 tabular-nums">
                        ({formatTime(a.createdAt)})
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {mode === "nurse" && (
                <p className="mt-2 text-xs font-semibold">
                  The duty doctor and Nivar Ops team have been automatically alerted. Stay with the patient and follow doctor instructions.
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {mode === "doctor" && primaryServerAlert && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openModal(primaryServerAlert, "acknowledged")}
                  className="h-9 border-current/40 bg-white text-[#013a48] hover:bg-white/90"
                >
                  <CheckCircle2 className="size-3.5" />
                  Acknowledge / Override
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openModal(primaryServerAlert, "er_escalated")}
                  className="h-9 bg-[#DC2626] text-white hover:bg-[#B91C1C]"
                >
                  <Siren className="size-3.5" />
                  Escalate to 108 / ER
                </Button>
              </>
            )}
            {mode === "nurse" && isCritical && (
              <a
                href="tel:108"
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#DC2626] px-3.5 text-sm font-semibold text-white hover:bg-[#B91C1C] focus-ring"
              >
                <PhoneCall className="size-4" aria-hidden />
                Call 108 Emergency
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Closed-loop Doctor Acknowledgement / ER Escalation Dialog */}
      <Dialog open={ackTarget !== null} onOpenChange={(open) => !submitting && !open && setAckTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              {ackTarget?.action === "er_escalated" ? (
                <>
                  <Siren className="size-5 text-[#DC2626]" /> Escalate to Emergency (108 / ER)
                </>
              ) : (
                <>
                  <ShieldAlert className="size-5 text-[#D97706]" /> Acknowledge / Override Clinical Alert
                </>
              )}
            </DialogTitle>
            <DialogDescription>
              {ackTarget?.alert.message} — Your clinical note is permanently logged to the DPDP & clinical safety audit trail.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(ackTarget?.action === "er_escalated" ? QUICK_ER_NOTES : QUICK_ACK_NOTES).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNote(preset)}
                  className="rounded-full border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {preset}
                </button>
              ))}
            </div>
            <div>
              <label htmlFor="alert-resolution-note" className="mb-1 block text-xs font-semibold text-foreground">
                Clinical resolution note (mandatory)
              </label>
              <Textarea
                id="alert-resolution-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  ackTarget?.action === "er_escalated"
                    ? "Document emergency guidance given to bedside RN and family..."
                    : "Document clinical assessment or rationale for override..."
                }
                className="min-h-24 bg-card text-sm"
              />
            </div>
          </div>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={submitting} />}>Cancel</DialogClose>
            <Button
              disabled={submitting || note.trim().length < 3}
              onClick={() => void submitAck()}
              className={
                ackTarget?.action === "er_escalated"
                  ? "bg-[#DC2626] text-white hover:bg-[#B91C1C]"
                  : undefined
              }
            >
              {submitting && <Loader2 className="size-4 animate-spin" />}
              {ackTarget?.action === "er_escalated" ? "Confirm ER / 108 Escalation" : "Save Acknowledgement"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
