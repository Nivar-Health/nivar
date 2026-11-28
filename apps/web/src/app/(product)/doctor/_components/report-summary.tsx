"use client";

import { useState } from "react";
import {
  CalendarCheck,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FlaskConical,
  HeartPulse,
  Loader2,
  MessageCircle,
  Pill,
  ShieldCheck,
  Siren,
  Sparkles,
  Stethoscope,
} from "lucide-react";
import { toast } from "sonner";
import { openAuthenticatedFile } from "@/components/doctor/auth-file";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { populated, type Booking, type ClinicalReport, type Report } from "@/lib/types";
import { cn } from "@/lib/utils";
import { frequencyLabel } from "./clinical";

interface ShareResponse {
  token: string;
  sharePath: string;
  shareUrl: string;
  whatsappUrl: string | null;
  copyMessage: string;
  expiresAt: string;
  verificationHint: string;
}

/**
 * Post-Publish Sealed Clinical Report View.
 * Displays immutable SHA-256 verification badge, RMP Reg # + Qualification (supports MBBS alone),
 * authenticated PDF download (`/api/files/[pdfFileId]`), DPDP-safe WhatsApp/Copy share link,
 * and immutable signed Addendum workflow (`POST /api/bookings/[id]/report/addendum`).
 */
export function ReportSummary({
  booking,
  report,
  onBookingUpdated,
  className,
}: {
  booking: Booking;
  report: Report;
  onBookingUpdated?: (b: Booking) => void;
  className?: string;
}) {
  const doctor = populated(booking.doctor);
  const clinical = booking.clinicalReport;

  const pdfFileId = report.pdfFileId ?? clinical?.pdfFileId ?? null;
  const sha256 = report.contentSha256 ?? clinical?.contentSha256 ?? null;
  const version = report.version ?? clinical?.version ?? 1;
  const regNo = clinical?.doctorRegNoSnapshot ?? doctor?.registrationNo;
  const quals = clinical?.doctorQualificationSnapshot ?? doctor?.qualifications;
  const council = clinical?.doctorCouncilSnapshot ?? doctor?.councilName;
  const soap = report.soap ?? clinical?.soap;
  const icd10Codes = report.icd10Codes ?? clinical?.icd10Codes ?? [];
  const diagnosticOrders = report.diagnosticOrders ?? clinical?.diagnosticOrders ?? [];
  const rnOrders = report.rnOrders ?? clinical?.rnOrders ?? [];
  const emergencyReferral = Boolean(report.emergencyReferral ?? clinical?.emergencyReferral);

  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  // Share state
  const [sharing, setSharing] = useState(false);
  const [shareData, setShareData] = useState<ShareResponse | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Addendum state
  const [addendumOpen, setAddendumOpen] = useState(false);
  const [addendumReason, setAddendumReason] = useState("");
  const [addendumDiagnosis, setAddendumDiagnosis] = useState(report.diagnosis || "");
  const [addendumSummary, setAddendumSummary] = useState(report.summary || "");
  const [addendumFollowUp, setAddendumFollowUp] = useState(report.followUp || "");
  const [addendumEmergency, setAddendumEmergency] = useState(emergencyReferral);
  const [savingAddendum, setSavingAddendum] = useState(false);

  const handleDownloadPdf = async () => {
    if (!pdfFileId) {
      toast.error("Official PDF file ID is not available for this legacy record.");
      return;
    }
    setDownloadingPdf(true);
    try {
      await openAuthenticatedFile(pdfFileId, "download", `${booking.code}-clinical-report-v${version}.pdf`);
      toast.success("Official clinical PDF downloaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't download PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleCopySha = async () => {
    if (!sha256) return;
    try {
      await navigator.clipboard.writeText(sha256);
      setCopiedHash(true);
      toast.success("Full SHA-256 verification hash copied");
      window.setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      toast.error("Couldn't copy hash.");
    }
  };

  const handleGenerateShare = async () => {
    setSharing(true);
    try {
      const data = await api.post<ShareResponse>(`/bookings/${booking.id}/report/share`, {});
      setShareData(data);
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't generate secure share link."));
    } finally {
      setSharing(false);
    }
  };

  const handleCopyShareMessage = async () => {
    if (!shareData) return;
    try {
      await navigator.clipboard.writeText(shareData.copyMessage);
      setCopiedShare(true);
      toast.success("DPDP-safe share message & link copied");
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      toast.error("Couldn't copy share message.");
    }
  };

  const submitAddendum = async () => {
    if (addendumReason.trim().length < 3) {
      toast.error("Provide a reason for this clinical addendum (min 3 characters).");
      return;
    }
    setSavingAddendum(true);
    try {
      const res = await api.post<{
        clinicalReport: ClinicalReport;
        pdfFileId: string;
        contentSha256: string;
        booking: Booking;
      }>(`/bookings/${booking.id}/report/addendum`, {
        addendumReason: addendumReason.trim(),
        diagnosis: addendumDiagnosis.trim() || undefined,
        summary: addendumSummary.trim() || undefined,
        followUp: addendumFollowUp.trim() || undefined,
        followUpNeeded: Boolean(addendumFollowUp.trim() || report.followUpNeeded),
        emergencyReferral: addendumEmergency,
      });
      onBookingUpdated?.({ ...res.booking, clinicalReport: res.clinicalReport });
      toast.success(`Signed Addendum v${res.clinicalReport.version} issued & sealed`);
      setAddendumOpen(false);
      setAddendumReason("");
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't issue signed addendum."));
    } finally {
      setSavingAddendum(false);
    }
  };

  return (
    <article className={cn("flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-soft", className)}>
      {/* Sealed Header + Verification Badge + Actions */}
      <header className="flex flex-col gap-3 border-b bg-[#ECFDF5]/45 px-4 py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-[#16A34A]/50 bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#166534] uppercase">
                <ShieldCheck className="size-3" aria-hidden />
                Immutable Sealed · v{version}
              </span>
              {report.publishedAt && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
                  <CheckCircle2 className="size-3 text-success" />
                  {formatDateTime(report.publishedAt)}
                </span>
              )}
            </div>
            <h3 className="mt-1 font-display text-lg leading-tight text-foreground">
              {report.diagnosis || "Not specified"}
            </h3>
            {icd10Codes.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {icd10Codes.map((c) => (
                  <span
                    key={c}
                    className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                  >
                    {c}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Cryptographic SHA-256 Pill */}
        {sha256 && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#16A34A]/30 bg-white px-2.5 py-1.5 text-[11px]">
            <span className="truncate font-mono text-[#166534]">
              <strong>SHA-256:</strong> {sha256.slice(0, 24)}…{sha256.slice(-8)}
            </span>
            <button
              type="button"
              onClick={() => void handleCopySha()}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-foreground hover:bg-muted"
            >
              {copiedHash ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
              {copiedHash ? "Copied" : "Copy hash"}
            </button>
          </div>
        )}

        {/* Addendum Reason Banner (when v2+) */}
        {clinical?.addendumReason && (
          <div className="rounded-lg border border-[#3B82F6]/35 bg-[#EFF6FF] px-2.5 py-1.5 text-xs text-[#1E40AF]">
            <strong>Addendum v{version} Reason:</strong> {clinical.addendumReason}
          </div>
        )}

        {emergencyReferral && (
          <div className="flex items-center gap-2 rounded-lg border-2 border-[#DC2626] bg-[#FDE8E8] px-2.5 py-1.5 text-xs font-bold text-[#9B1C1C]">
            <Siren className="size-4 shrink-0" aria-hidden />
            EMERGENCY REFERRAL (108 / ER) ADVISED
          </div>
        )}

        {/* Primary Post-Publish Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!pdfFileId || downloadingPdf}
            onClick={() => void handleDownloadPdf()}
            className="h-8 flex-1 text-xs"
          >
            {downloadingPdf ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
            Download Official PDF
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={sharing}
            onClick={() => void handleGenerateShare()}
            className="h-8 flex-1 bg-white text-xs"
          >
            {sharing ? <Loader2 className="size-3.5 animate-spin" /> : <MessageCircle className="size-3.5 text-[#14794f]" />}
            Share DPDP Link
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setAddendumDiagnosis(report.diagnosis || "");
              setAddendumSummary(report.summary || "");
              setAddendumFollowUp(report.followUp || "");
              setAddendumEmergency(emergencyReferral);
              setAddendumOpen(true);
            }}
            className="h-8 bg-white text-xs"
          >
            <FilePlus2 className="size-3.5" />
            Issue Addendum
          </Button>
        </div>
      </header>

      {/* Sealed Content Body */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 text-xs">
        {/* SOAP / Summary */}
        {(soap?.chiefComplaint || soap?.hpi || soap?.examFindings || soap?.assessment || soap?.plan) ? (
          <section className="flex flex-col gap-2 rounded-xl border bg-muted/25 p-3">
            <h4 className="text-[11px] font-bold tracking-wide text-muted-foreground uppercase">Structured SOAP Note</h4>
            {soap.chiefComplaint && (
              <p><strong className="text-foreground">Chief Complaint:</strong> {soap.chiefComplaint}</p>
            )}
            {soap.hpi && <p><strong className="text-foreground">HPI:</strong> {soap.hpi}</p>}
            {soap.examFindings && (
              <p className="whitespace-pre-line"><strong className="text-foreground">Exam Findings:</strong> {soap.examFindings}</p>
            )}
            {soap.assessment && <p><strong className="text-foreground">Assessment:</strong> {soap.assessment}</p>}
            {soap.plan && <p><strong className="text-foreground">Plan:</strong> {soap.plan}</p>}
          </section>
        ) : report.summary ? (
          <section>
            <h4 className="mb-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">Clinical Summary</h4>
            <p className="leading-relaxed whitespace-pre-line text-foreground">{report.summary}</p>
          </section>
        ) : null}

        {/* Signed ECG & Stethoscope Findings */}
        {(report.ecgInterpretation || report.ecgRhythm || report.stethInterpretation) && (
          <section className="grid gap-2 sm:grid-cols-2">
            {(report.ecgRhythm || report.ecgInterpretation) && (
              <div className="rounded-xl border bg-background p-2.5">
                <p className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                  <HeartPulse className="size-3.5" /> Signed ECG Interpretation
                </p>
                <p className="mt-1 font-semibold text-foreground">{report.ecgRhythm}</p>
                {report.ecgInterpretation && <p className="mt-0.5 text-foreground/90">{report.ecgInterpretation}</p>}
              </div>
            )}
            {report.stethInterpretation && (
              <div className="rounded-xl border bg-background p-2.5">
                <p className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                  <Stethoscope className="size-3.5" /> Auscultation Interpretation
                </p>
                <p className="mt-1 text-foreground/90">{report.stethInterpretation}</p>
              </div>
            )}
          </section>
        )}

        {/* Prescription */}
        <section>
          <h4 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
            <Pill className="size-3.5" /> TPG 2020 e-Prescription ({report.prescription?.length ?? 0})
          </h4>
          {report.prescription?.length ? (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/60 text-[10px] text-muted-foreground uppercase">
                  <tr>
                    <th className="px-2.5 py-1.5 font-semibold">Medicine</th>
                    <th className="px-2.5 py-1.5 font-semibold">Dose / Route</th>
                    <th className="px-2.5 py-1.5 font-semibold">Freq</th>
                    <th className="px-2.5 py-1.5 font-semibold">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {report.prescription.map((p, i) => (
                    <tr key={i} className="align-top">
                      <td className="px-2.5 py-2">
                        <span className="font-semibold text-foreground">{p.medicine}</span>
                        {p.genericName && <span className="block text-[11px] text-muted-foreground">{p.genericName}</span>}
                        {p.notes && <span className="block text-[11px] text-muted-foreground">{p.notes}</span>}
                      </td>
                      <td className="px-2.5 py-2">
                        {[p.dosage, p.route].filter(Boolean).join(" · ") || "-"}
                      </td>
                      <td className="px-2.5 py-2">
                        {p.frequency ? frequencyLabel(p.frequency) : "-"}
                        {p.timing && <span className="block text-[10px] text-muted-foreground">{p.timing}</span>}
                      </td>
                      <td className="px-2.5 py-2">{p.duration || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-muted-foreground">No medicines prescribed.</p>
          )}
        </section>

        {/* Diagnostic & RN Orders */}
        {(diagnosticOrders.length > 0 || rnOrders.length > 0) && (
          <section className="grid gap-2.5 sm:grid-cols-2">
            {diagnosticOrders.length > 0 && (
              <div className="rounded-xl border bg-background p-2.5">
                <h4 className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                  <FlaskConical className="size-3.5" /> Diagnostic Orders
                </h4>
                <ul className="flex flex-col gap-1">
                  {diagnosticOrders.map((o, i) => (
                    <li key={i}>
                      • {o.test}{" "}
                      {o.priority === "urgent" && (
                        <span className="font-bold text-[#9B1C1C] uppercase">(Urgent)</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {rnOrders.length > 0 && (
              <div className="rounded-xl border bg-background p-2.5">
                <h4 className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
                  <Stethoscope className="size-3.5" /> Bedside RN Orders
                </h4>
                <ul className="flex flex-col gap-1">
                  {rnOrders.map((o, i) => (
                    <li key={i}>• {o.instruction}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Advice & Follow-up */}
        {report.advice?.length ? (
          <section>
            <h4 className="mb-1 flex items-center gap-1 text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
              <Sparkles className="size-3.5" /> Patient Advice
            </h4>
            <ul className="flex flex-col gap-1">
              {report.advice.map((a, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-foreground" />
                  {a}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {report.followUp && (
          <section className="flex items-start gap-2 rounded-xl border bg-muted/40 px-3 py-2.5">
            <CalendarCheck className="mt-0.5 size-4 shrink-0 text-primary" />
            <div>
              <h4 className="text-[11px] font-semibold text-muted-foreground">Follow-up</h4>
              <p className="font-medium text-foreground">{report.followUp}</p>
            </div>
          </section>
        )}

        {/* RMP Sign-Off Attestation Block */}
        {doctor && (
          <section className="mt-auto border-t pt-3">
            <p className="font-display text-base leading-tight italic text-foreground">{doctor.name}</p>
            <p className="text-[11px] text-muted-foreground">
              {[quals, regNo ? `Reg. ${regNo}` : null, council].filter(Boolean).join(" · ")}
            </p>
          </section>
        )}
      </div>

      {/* DPDP-Safe Share Dialog (WhatsApp OR Copy Fallback — Tweak #5!) */}
      <Dialog open={shareData !== null} onOpenChange={(open) => !open && setShareData(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              <MessageCircle className="size-5 text-[#14794f]" />
              DPDP-Safe Report Share Link
            </DialogTitle>
            <DialogDescription>
              Expires in 30 minutes ({shareData ? formatDateTime(shareData.expiresAt) : ""}). Contains{" "}
              <strong>zero clinical PHI</strong> in the message text — patient unlocks the report using their{" "}
              <strong>{shareData?.verificationHint}</strong>.
            </DialogDescription>
          </DialogHeader>

          {shareData && (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl border bg-muted/40 p-3 text-xs leading-relaxed text-foreground">
                {shareData.copyMessage}
              </div>
              <div className="flex flex-wrap gap-2">
                {shareData.whatsappUrl ? (
                  <a
                    href={shareData.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#25d366] px-4 text-sm font-semibold text-[#073b28] hover:bg-[#1ebe5a]"
                  >
                    <MessageCircle className="size-4" />
                    Open in WhatsApp
                    <ExternalLink className="size-3.5" />
                  </a>
                ) : (
                  <p className="w-full rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    WhatsApp Business number is not configured in this environment — copy the secure message below to share via any channel.
                  </p>
                )}
                <Button
                  type="button"
                  variant={shareData.whatsappUrl ? "outline" : "default"}
                  onClick={() => void handleCopyShareMessage()}
                  className="h-10 flex-1 rounded-xl text-sm font-semibold"
                >
                  {copiedShare ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {copiedShare ? "Copied!" : "Copy Secure Link & Message"}
                </Button>
              </div>
            </div>
          )}

          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Done</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Immutable Signed Addendum Modal */}
      <Dialog open={addendumOpen} onOpenChange={(open) => !savingAddendum && setAddendumOpen(open)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              <FilePlus2 className="size-5 text-primary" />
              Issue Signed Addendum (v{version + 1})
            </DialogTitle>
            <DialogDescription>
              Original sealed report v{version} remains immutable in the legal audit ledger. This creates a new linked,
              SHA-256 sealed addendum PDF and notifies the patient.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <div>
              <label htmlFor="addendum-reason" className="mb-1 block text-xs font-semibold">
                Reason for addendum (mandatory)
              </label>
              <Input
                id="addendum-reason"
                value={addendumReason}
                onChange={(e) => setAddendumReason(e.target.value)}
                placeholder="e.g. Updated follow-up interval after reviewing lab results"
                className="h-9 text-sm"
              />
            </div>
            <div>
              <label htmlFor="addendum-dx" className="mb-1 block text-xs font-semibold">
                Updated Diagnosis
              </label>
              <Input
                id="addendum-dx"
                value={addendumDiagnosis}
                onChange={(e) => setAddendumDiagnosis(e.target.value)}
                className="h-9 text-sm"
              />
            </div>
            <div>
              <label htmlFor="addendum-summary" className="mb-1 block text-xs font-semibold">
                Updated Clinical Summary / Note
              </label>
              <Textarea
                id="addendum-summary"
                value={addendumSummary}
                onChange={(e) => setAddendumSummary(e.target.value)}
                className="min-h-24 text-sm"
              />
            </div>
            <div>
              <label htmlFor="addendum-followup" className="mb-1 block text-xs font-semibold">
                Follow-up Plan
              </label>
              <Input
                id="addendum-followup"
                value={addendumFollowUp}
                onChange={(e) => setAddendumFollowUp(e.target.value)}
                className="h-9 text-sm"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={addendumEmergency}
                onChange={(e) => setAddendumEmergency(e.target.checked)}
                className="size-4 rounded accent-[#DC2626]"
              />
              Emergency referral (108 / ER) advised
            </label>
          </div>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={savingAddendum} />}>Cancel</DialogClose>
            <Button
              disabled={savingAddendum || addendumReason.trim().length < 3}
              onClick={() => void submitAddendum()}
            >
              {savingAddendum && <Loader2 className="size-4 animate-spin" />}
              Sign &amp; Issue Addendum v{version + 1}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}
