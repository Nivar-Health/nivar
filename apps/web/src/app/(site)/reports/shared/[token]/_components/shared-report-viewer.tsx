"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  CalendarCheck,
  Clock,
  Download,
  FileHeart,
  HeartPulse,
  LoaderCircle,
  Lock,
  Printer,
  ShieldCheck,
  Stethoscope,
  TimerOff,
} from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/logo";
import {
  PrescriptionTimetable,
  QuietSealFooter,
  ReturnPrecautionsBox,
  VerifiedRecordPill,
  buildAveragedVitalRows,
} from "@/components/doctor/prescription-blocks";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { API_BASE, ApiError, errorMessage, tokenStore } from "@/lib/api";
import {
  EARLIEST_VISIT,
  EXPRESS_SLOT,
  formatDateLong,
  formatDateTimeLong,
  slotLabel,
} from "@/lib/format";
import { requestJson } from "@/lib/http";
import { SITE } from "@/lib/site-facts";
import {
  populated,
  type ClinicalReport,
  type Patient,
  type Report,
  type UserSummary,
  type Vitals,
} from "@/lib/types";
import { cn } from "@/lib/utils";

interface PromptResponse {
  requiresVerification: true;
  bookingCode: string;
  expiresAt: string;
  verificationHint: string;
}

interface SharedBookingPayload {
  id: string;
  code: string;
  scheduledDate: string;
  slot: string;
  patient: Patient;
  doctor?: UserSummary | string | null;
  nurse?: UserSummary | string | null;
  vitals?: Vitals | null;
  ecg?: { heartRate?: number; rhythm?: string | null; interpretation?: string | null; capturedAt?: string } | null;
  stethoscope?: { heartRate?: number; findings?: string; capturedAt?: string } | null;
  report?: Report | null;
}

interface VerifiedResponse {
  verified: true;
  expiresAt: string;
  booking: SharedBookingPayload;
  clinicalReport: ClinicalReport | null;
  hasPdf: boolean;
}

type SharedApiResponse = PromptResponse | VerifiedResponse;

const GENDER_LABEL: Record<string, string> = {
  male: "Male",
  female: "Female",
  other: "Other",
};

function formatRemaining(expiresAt: string, nowMs: number): string | null {
  const sec = Math.max(0, Math.floor((Date.parse(expiresAt) - nowMs) / 1000));
  if (!Number.isFinite(sec)) return null;
  if (sec <= 0) return "Expired";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, "0")}s remaining`;
}

export function SharedReportViewer({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState<PromptResponse | null>(null);
  const [verified, setVerified] = useState<VerifiedResponse | null>(null);
  const [verifiedBirthYear, setVerifiedBirthYear] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<{ kind: "expired" | "invalid" | "error"; message: string } | null>(null);

  const [birthYear, setBirthYear] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const authToken = tokenStore.get();
    const headers = authToken ? { Authorization: `Bearer ${authToken}` } : undefined;

    requestJson<SharedApiResponse>("GET", `/reports/shared/${encodeURIComponent(token)}`, undefined, {
      signal: controller.signal,
      headers,
    })
      .then((res) => {
        if ("verified" in res && res.verified) {
          setVerified(res);
          setPrompt(null);
        } else if ("requiresVerification" in res) {
          setPrompt(res);
          setVerified(null);
        }
        setFatalError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          if (err.code === "share_link_expired" || err.status === 403) {
            setFatalError({
              kind: "expired",
              message: err.message || "This secure report link expired after 30 minutes.",
            });
          } else if (err.status === 404) {
            setFatalError({
              kind: "invalid",
              message: "This report link is invalid or has been revoked.",
            });
          } else {
            setFatalError({ kind: "error", message: err.message || "Couldn't load this shared report." });
          }
        } else {
          setFatalError({ kind: "error", message: "Couldn't reach Nivar Health right now. Please check your connection." });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifying) return;
    const cleaned = birthYear.replace(/\D/g, "").slice(0, 4);
    const num = Number(cleaned);
    if (cleaned.length !== 4 || !Number.isInteger(num) || num < 1900 || num > new Date().getFullYear()) {
      setVerifyError("Enter a valid 4-digit birth year (e.g. 1958).");
      return;
    }

    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await requestJson<VerifiedResponse>("POST", `/reports/shared/${encodeURIComponent(token)}`, {
        birthYear: num,
        format: "json",
      });
      setVerified(res);
      setVerifiedBirthYear(cleaned);
      setPrompt(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === "share_link_expired") {
        setFatalError({ kind: "expired", message: err.message });
        setPrompt(null);
      } else {
        setVerifyError(errorMessage(err, "Birth year didn't match our patient record. Please check and try again."));
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!verified || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      let res: Response;
      if (verifiedBirthYear) {
        res = await fetch(`${API_BASE}/reports/shared/${encodeURIComponent(token)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ birthYear: Number(verifiedBirthYear), format: "pdf" }),
        });
      } else {
        const authToken = tokenStore.get();
        res = await fetch(`${API_BASE}/reports/shared/${encodeURIComponent(token)}?format=pdf`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
      }
      if (!res.ok) throw new Error("Official PDF is not available or the link has expired.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Nivar-Report-${verified.booking.code}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      toast.error("Couldn't download PDF", { description: err instanceof Error ? err.message : "Try again." });
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-soft sm:p-8">
          <Skeleton className="h-12 w-12 rounded-2xl" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (fatalError) {
    const expired = fatalError.kind === "expired";
    return (
      <div className="mx-auto max-w-xl px-4 py-12 sm:px-6 sm:py-20">
        <div className="rounded-3xl border border-border bg-card p-6 text-center shadow-soft sm:p-8">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-warning-bg text-warning-ink">
            {expired ? <TimerOff className="size-7" aria-hidden /> : <Lock className="size-7" aria-hidden />}
          </span>
          <h1 className="mt-4 font-display text-2xl font-semibold text-foreground">
            {expired ? "This secure report link has expired" : "Report link unavailable"}
          </h1>
          <p className="mt-2 text-small leading-relaxed text-foreground-2">{fatalError.message}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            To protect medical privacy under India&apos;s DPDP Act, shared report links expire automatically after 30 minutes.
          </p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <Link href="/app/bookings" className={cn(buttonVariants(), "h-12 rounded-full px-6 text-small font-semibold")}>
              Open My Reports
            </Link>
            <Link
              href="/book?mode=callback"
              className={cn(buttonVariants({ variant: "outline" }), "h-12 rounded-full px-6 text-small font-semibold")}
            >
              Request fresh link
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (prompt && !verified) {
    const rem = formatRemaining(prompt.expiresAt, nowMs);
    return (
      <div className="mx-auto max-w-lg px-4 py-10 sm:px-6 sm:py-16">
        <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-soft">
          <div className="bg-primary px-6 py-6 text-white">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <LogoMark variant="light" className="size-10 shrink-0" />
                <div>
                  <p className="text-caption font-semibold tracking-wider text-white/80 uppercase">
                    Secure Clinical Record
                  </p>
                  <p className="tabular font-mono text-base font-semibold">{prompt.bookingCode}</p>
                </div>
              </div>
              {rem && (
                <span className="tabular inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-caption font-semibold">
                  <Clock className="size-3.5" aria-hidden /> {rem}
                </span>
              )}
            </div>
          </div>

          <form onSubmit={handleVerify} className="space-y-5 p-6" noValidate>
            <div>
              <h1 className="font-display text-2xl font-semibold text-foreground">Verify to unlock report</h1>
              <p className="mt-1.5 text-small text-foreground-2">
                {prompt.verificationHint || "Enter the patient's 4-digit birth year to view and download this signed clinical report."}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="shared-birth-year" className="block text-sm font-medium text-foreground">
                Patient&apos;s 4-digit birth year
              </label>
              <Input
                id="shared-birth-year"
                type="text"
                inputMode="numeric"
                maxLength={4}
                autoFocus
                placeholder="e.g. 1958"
                value={birthYear}
                onChange={(e) => {
                  setBirthYear(e.target.value.replace(/\D/g, "").slice(0, 4));
                  setVerifyError(null);
                }}
                aria-invalid={Boolean(verifyError)}
                className="tabular h-14 rounded-xl bg-background px-4 text-center text-2xl font-semibold tracking-[0.25em]"
              />
              {verifyError && (
                <p role="alert" className="text-small font-medium text-destructive">
                  {verifyError}
                </p>
              )}
            </div>

            <Button type="submit" disabled={verifying} className="h-12 w-full rounded-full text-base font-semibold">
              {verifying ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden /> Verifying…
                </>
              ) : (
                <>
                  <ShieldCheck className="size-4" aria-hidden /> Unlock clinical report
                </>
              )}
            </Button>

            <p className="flex items-start gap-2 rounded-xl bg-muted/60 px-3.5 py-2.5 text-caption text-foreground-2">
              <Lock className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
              Protected under India&apos;s DPDP Act. Every view is logged and this link expires automatically after 30 minutes.
            </p>
          </form>
        </div>
      </div>
    );
  }

  if (!verified) return null;

  const { booking, clinicalReport, hasPdf, expiresAt } = verified;
  const doctor = populated(booking.doctor);
  const nurse = populated(booking.nurse);
  const report = booking.report;
  const versionNum = clinicalReport?.version ?? report?.version ?? 1;
  const sha256 = clinicalReport?.contentSha256 || report?.contentSha256 || null;
  const rmpQual = clinicalReport?.doctorQualificationSnapshot || doctor?.qualifications || null;
  const rmpRegNo = clinicalReport?.doctorRegNoSnapshot || doctor?.registrationNo || null;
  const rmpCouncil = clinicalReport?.doctorCouncilSnapshot || doctor?.councilName || null;
  const diagnosis = clinicalReport?.diagnosisText || report?.diagnosis || "Clinical visit summary";
  const prescription = clinicalReport?.prescription?.length ? clinicalReport.prescription : (report?.prescription ?? []);
  const advice = clinicalReport?.advice?.length ? clinicalReport.advice : (report?.advice ?? []);
  const followUp = clinicalReport?.followUpText || report?.followUp || null;
  const diagnosticOrders = clinicalReport?.diagnosticOrders?.length
    ? clinicalReport.diagnosticOrders
    : (report?.diagnosticOrders ?? []);
  const ecgRhythm = clinicalReport?.ecgRhythm ?? report?.ecgRhythm ?? booking.ecg?.rhythm ?? null;
  const ecgInterpretation = clinicalReport?.ecgInterpretation ?? report?.ecgInterpretation ?? booking.ecg?.interpretation ?? null;
  const stethInterpretation = clinicalReport?.stethInterpretation ?? report?.stethInterpretation ?? booking.stethoscope?.findings ?? null;
  const soap = clinicalReport?.soap ?? report?.soap ?? null;
  const icd10Codes = clinicalReport?.icd10Codes?.length ? clinicalReport.icd10Codes : (report?.icd10Codes ?? []);
  const vitalRows = buildAveragedVitalRows(booking.vitals);
  const rem = formatRemaining(expiresAt, nowMs);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
      {/* Top Action Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-2 text-sm text-foreground-2">
          <FileHeart className="size-4 text-primary" aria-hidden />
          <span className="font-semibold text-foreground">{booking.code}</span>
          {rem && <span className="tabular rounded-full bg-muted px-2.5 py-0.5 text-caption font-medium">{rem}</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPdf && (
            <Button
              type="button"
              disabled={downloadingPdf}
              onClick={() => void handleDownloadPdf()}
              className="h-11 rounded-full px-5 text-small font-semibold"
            >
              {downloadingPdf ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
              Download Official PDF
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => window.print()} className="h-11 rounded-full px-4 text-small font-semibold">
            <Printer className="size-4" aria-hidden /> Print
          </Button>
        </div>
      </div>

      {/* Branded Hospital-Grade Shared Clinical Summary Card */}
      <article className="overflow-hidden rounded-3xl border border-border bg-white text-ink shadow-soft">
        {/* Deep Nivar Teal Clinic Letterhead */}
        <header className="bg-primary px-5 py-6 text-white sm:px-9">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-center gap-3">
              <LogoMark variant="light" className="size-11 shrink-0" />
              <div>
                <p className="font-display text-2xl leading-none font-semibold tracking-tight">nivar.</p>
                <p className="mt-1 text-xs font-medium text-white/80">
                  Verified Shared Clinical Record · {SITE.legalName}
                </p>
              </div>
            </div>
            <div className="space-y-0.5 border-t border-white/15 pt-3 text-xs sm:border-t-0 sm:pt-0 sm:text-right">
              <p className="text-sm font-bold text-white">{doctor?.name ?? "Nivar RMP"}</p>
              {(rmpQual || doctor?.specialization) && (
                <p className="text-white/90">{[rmpQual, doctor?.specialization].filter(Boolean).join(" · ")}</p>
              )}
              {(rmpRegNo || rmpCouncil) && (
                <p className="tabular text-white/80">
                  {[rmpRegNo ? `Reg. ${rmpRegNo}` : null, rmpCouncil].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>
        </header>
        <div className="h-1.5 bg-[#147A74]/35" />

        <div className="space-y-6 p-5 sm:p-9">
          {/* Calm Verified Trust Pill + Visit Ref (Zero noisy top hex SHA-256 bar!) */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <VerifiedRecordPill version={versionNum} />
            <div className="text-xs text-muted-foreground sm:text-right">
              <p className="tabular font-mono font-semibold text-foreground">Ref {booking.code}</p>
              <p className="tabular">{formatDateTimeLong(clinicalReport?.signedAt || report?.publishedAt)}</p>
            </div>
          </div>

          {(clinicalReport?.emergencyReferral || report?.emergencyReferral) && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] px-4 py-3 text-small"
            >
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[#DC2626]" aria-hidden />
              <div>
                <p className="font-bold text-[#9B1C1C]">URGENT HOSPITAL / ER EVALUATION ADVISED</p>
                <p className="mt-0.5 text-[#7F1D1D]">
                  Proceed to the nearest Emergency Room or call <strong>108 / 112</strong> immediately.
                </p>
              </div>
            </div>
          )}

          {/* Patient & Visit Meta */}
          <section className="grid grid-cols-2 gap-4 rounded-2xl border border-border bg-[#F6FAFB] p-4 text-sm sm:grid-cols-4">
            <div>
              <p className="text-caption text-muted-foreground">Patient</p>
              <p className="font-semibold text-foreground">{booking.patient.name}</p>
            </div>
            <div>
              <p className="text-caption text-muted-foreground">Age / Gender</p>
              <p className="font-medium">
                {booking.patient.age} yrs / {GENDER_LABEL[booking.patient.gender] ?? booking.patient.gender}
              </p>
            </div>
            <div>
              <p className="text-caption text-muted-foreground">Visit date</p>
              <p className="tabular font-medium">
                {formatDateLong(booking.scheduledDate)} ·{" "}
                {booking.slot === EXPRESS_SLOT ? EARLIEST_VISIT.label : slotLabel(booking.slot)}
              </p>
            </div>
            <div>
              <p className="text-caption text-muted-foreground">Bedside nurse</p>
              <p className="font-medium">{nurse?.name ?? "Nivar RN"}</p>
            </div>
          </section>

          {/* Diagnosis & Clinical Assessment */}
          <section className="space-y-2.5">
            <h2 className="text-base font-semibold text-foreground">Diagnosis &amp; clinical assessment</h2>
            <p className="text-lg font-bold text-ink">{diagnosis}</p>
            {icd10Codes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {icd10Codes.map((c) => (
                  <span
                    key={c}
                    className="rounded-md border border-border bg-[#F6FAFB] px-2 py-0.5 font-mono text-caption text-foreground-2"
                  >
                    ICD-10: {c}
                  </span>
                ))}
              </div>
            )}
            {report?.summary && (
              <p className="text-small leading-relaxed whitespace-pre-line text-foreground-2">{report.summary}</p>
            )}
            {soap && (soap.chiefComplaint || soap.hpi || soap.examFindings || soap.assessment || soap.plan) && (
              <dl className="grid gap-3 rounded-2xl border border-border bg-[#F6FAFB]/70 p-4 text-sm sm:grid-cols-2">
                {soap.chiefComplaint && (
                  <div>
                    <dt className="text-caption font-semibold text-muted-foreground uppercase">Chief complaint</dt>
                    <dd className="mt-0.5 text-foreground">{soap.chiefComplaint}</dd>
                  </div>
                )}
                {soap.hpi && (
                  <div>
                    <dt className="text-caption font-semibold text-muted-foreground uppercase">History</dt>
                    <dd className="mt-0.5 text-foreground">{soap.hpi}</dd>
                  </div>
                )}
                {soap.examFindings && (
                  <div>
                    <dt className="text-caption font-semibold text-muted-foreground uppercase">Exam findings</dt>
                    <dd className="mt-0.5 text-foreground">{soap.examFindings}</dd>
                  </div>
                )}
                {soap.plan && (
                  <div>
                    <dt className="text-caption font-semibold text-muted-foreground uppercase">Clinical plan</dt>
                    <dd className="mt-0.5 text-foreground">{soap.plan}</dd>
                  </div>
                )}
              </dl>
            )}
          </section>

          {/* Hero Prescription Timetable (UPPERCASE + Visual M · A · N Chips) */}
          <section className="space-y-2.5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <span className="font-display text-2xl leading-none font-bold text-primary italic">℞</span>
              Prescription
            </h2>
            <PrescriptionTimetable items={prescription} />
          </section>

          {/* Averaged Vitals with multi-reading provenance */}
          {vitalRows.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-base font-semibold text-foreground">Recorded vital signs</h2>
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border bg-[#F6FAFB] text-caption font-semibold text-[#014C5E] uppercase">
                      <th className="px-3.5 py-2.5">Parameter</th>
                      <th className="px-3.5 py-2.5 text-right">Reading</th>
                      <th className="px-3.5 py-2.5 text-right">Assessment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vitalRows.map((row) => (
                      <tr key={row.key} className="border-b border-border/60 last:border-0">
                        <td className="px-3.5 py-2.5 font-medium">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span>{row.label}</span>
                            {row.readingCount > 1 && (
                              <span className="rounded-full bg-[#E6F4F3] px-1.5 py-px text-[10px] font-bold text-[#014C5E]">
                                Avg of {row.readingCount}
                              </span>
                            )}
                          </span>
                          {row.breakdown && (
                            <span className="mt-0.5 block text-xs font-normal text-muted-foreground tabular-nums">
                              ({row.breakdown})
                            </span>
                          )}
                        </td>
                        <td
                          className={cn(
                            "tabular px-3.5 py-2.5 text-right font-bold whitespace-nowrap",
                            row.abnormal ? (row.elevatedOnly ? "text-saffron" : "text-danger") : "text-ink",
                          )}
                        >
                          {row.value} <span className="font-normal text-muted-foreground">{row.unit}</span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <span
                            className={cn(
                              "font-semibold",
                              !row.abnormal ? "text-success" : row.elevatedOnly ? "text-saffron" : "text-danger",
                            )}
                          >
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ECG & Stethoscope */}
          {(booking.ecg || ecgInterpretation || ecgRhythm || stethInterpretation) && (
            <section className="grid gap-3 sm:grid-cols-2">
              {(booking.ecg || ecgInterpretation || ecgRhythm) && (
                <div className="rounded-2xl border border-border bg-[#F6FAFB] p-4 text-sm">
                  <p className="flex items-center gap-1.5 font-semibold text-[#014C5E]">
                    <HeartPulse className="size-4" aria-hidden /> Smart ECG Summary
                  </p>
                  <p className="tabular mt-1 text-foreground-2">
                    {booking.ecg?.heartRate ? `HR ${Math.round(booking.ecg.heartRate)} bpm` : "ECG recorded"}
                    {ecgRhythm ? ` · ${ecgRhythm}` : ""}
                  </p>
                  {ecgInterpretation && <p className="mt-1.5 leading-relaxed text-foreground">{ecgInterpretation}</p>}
                </div>
              )}
              {stethInterpretation && (
                <div className="rounded-2xl border border-border bg-[#F6FAFB] p-4 text-sm">
                  <p className="flex items-center gap-1.5 font-semibold text-[#014C5E]">
                    <Stethoscope className="size-4" aria-hidden /> Smart Stethoscope
                  </p>
                  <p className="mt-1 leading-relaxed text-foreground">{stethInterpretation}</p>
                </div>
              )}
            </section>
          )}

          {/* Diagnostic Orders */}
          {diagnosticOrders.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-base font-semibold text-foreground">Recommended tests</h2>
              <ul className="space-y-1.5 text-sm">
                {diagnosticOrders.map((d, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-[#F6FAFB] px-3.5 py-2"
                  >
                    <span className="font-semibold">{d.test}</span>
                    {d.priority === "urgent" && (
                      <span className="rounded-full bg-[#FDE8E8] px-2 py-0.5 text-caption font-bold text-[#9B1C1C]">
                        URGENT
                      </span>
                    )}
                    {d.notes ? <span className="text-foreground-2">— {d.notes}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Advice, Follow-Up & Red-Flag Return Precautions */}
          <section className="space-y-3">
            {(advice.length > 0 || followUp) && (
              <h2 className="text-base font-semibold text-foreground">Advice &amp; follow-up</h2>
            )}
            {advice.length > 0 && (
              <ul className="space-y-1.5 text-sm text-foreground-2">
                {advice.map((a, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                    <span>{a}</span>
                  </li>
                ))}
              </ul>
            )}
            {followUp && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#147A74]/30 bg-[#E6F4F3]/75 px-4 py-3 text-sm">
                <CalendarCheck className="mt-0.5 size-4 shrink-0 text-[#014C5E]" aria-hidden />
                <div>
                  <p className="text-xs font-bold tracking-wide text-[#014C5E] uppercase">Next Follow-Up</p>
                  <p className="mt-0.5 font-medium text-ink">{followUp}</p>
                </div>
              </div>
            )}
            <ReturnPrecautionsBox />
          </section>

          {/* RMP Signature Block (MBBS alone cleanly supported) */}
          <section className="flex flex-col-reverse items-start justify-between gap-4 border-t border-border pt-6 sm:flex-row sm:items-end">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-[#E6F4F3]/70 px-4 py-2 text-sm font-semibold text-primary">
              <BadgeCheck className="size-4 shrink-0" aria-hidden />
              Signed electronically · {SITE.legalName}
            </div>
            <div className="text-sm sm:text-right">
              <p className="font-display text-xl text-primary italic">{doctor?.name ?? "Nivar RMP"}</p>
              <p className="mt-1 font-semibold text-foreground">{doctor?.name}</p>
              {rmpQual && <p className="text-foreground-2">{rmpQual}</p>}
              {doctor?.specialization && <p className="text-muted-foreground">{doctor.specialization}</p>}
              {rmpRegNo && <p className="tabular text-muted-foreground">RMP Reg. No. {rmpRegNo}</p>}
              {rmpCouncil && <p className="text-muted-foreground">{rmpCouncil}</p>}
            </div>
          </section>

          {/* Quiet Cryptographic Seal Footer with Expandable Authenticity Disclosure (#5/#6) */}
          <QuietSealFooter sha256={sha256} version={versionNum} legalNote={SITE.emergency.full} />
        </div>
      </article>
    </div>
  );
}
