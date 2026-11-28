"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  Clock,
  Download,
  FileHeart,
  LoaderCircle,
  Lock,
  Printer,
  ShieldCheck,
  TimerOff,
} from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { API_BASE, ApiError, errorMessage, tokenStore } from "@/lib/api";
import {
  EARLIEST_VISIT,
  EXPRESS_SLOT,
  formatDateLong,
  formatDateTimeLong,
  frequencyInWords,
  slotLabel,
  vitalAssessment,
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
          {/* Nivar Teal verification header */}
          <div className="bg-primary px-6 py-6 text-primary-foreground">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <LogoMark variant="light" className="size-10 shrink-0" />
                <div>
                  <p className="text-caption font-semibold tracking-wider text-primary-foreground/80 uppercase">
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
  const v = booking.vitals;
  const rem = formatRemaining(expiresAt, nowMs);

  const vitalRows: Array<{ label: string; value: string; unit: string; status: string; abnormal: boolean }> = [];
  if (v?.bpSystolic != null && v?.bpDiastolic != null) {
    const a = vitalAssessment("bp", { systolic: v.bpSystolic, diastolic: v.bpDiastolic });
    vitalRows.push({ label: "Blood Pressure", value: `${v.bpSystolic}/${v.bpDiastolic}`, unit: "mmHg", status: a.label, abnormal: a.level !== "normal" });
  }
  if (v?.heartRate != null) {
    const a = vitalAssessment("heartRate", v.heartRate);
    vitalRows.push({ label: "Heart Rate", value: String(v.heartRate), unit: "bpm", status: a.label, abnormal: a.level !== "normal" });
  }
  if (v?.spo2 != null) {
    const a = vitalAssessment("spo2", v.spo2);
    vitalRows.push({ label: "Oxygen Saturation (SpO2)", value: String(v.spo2), unit: "%", status: a.label, abnormal: a.level !== "normal" });
  }
  if (v?.sugar != null) {
    const a = vitalAssessment("sugar", v.sugar, { sugarType: v.sugarType });
    vitalRows.push({ label: `Blood Sugar (${v.sugarType ?? "random"})`, value: String(v.sugar), unit: "mg/dL", status: a.label, abnormal: a.level !== "normal" });
  }
  if (v?.temperatureF != null) {
    const a = vitalAssessment("temperature", v.temperatureF);
    vitalRows.push({ label: "Temperature", value: String(v.temperatureF), unit: "°F", status: a.label, abnormal: a.level !== "normal" });
  }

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

      {/* Signed Clinical Summary Card */}
      <article className="space-y-6 rounded-3xl border border-border bg-white p-5 text-ink shadow-soft sm:p-9">
        <div className="flex flex-col gap-3 border-b-2 border-primary pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3">
            <LogoMark className="size-11" />
            <div>
              <p className="font-display text-2xl leading-none font-semibold">nivar.</p>
              <p className="mt-1 text-caption font-medium text-muted-foreground">Verified Shared Clinical Report · {SITE.legalName}</p>
            </div>
          </div>
          <div className="text-sm text-muted-foreground sm:text-right">
            <p className="tabular font-mono font-semibold text-foreground">Ref {booking.code}</p>
            <p className="tabular">{formatDateTimeLong(clinicalReport?.signedAt || report?.publishedAt)}</p>
          </div>
        </div>

        {sha256 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/25 bg-success-bg/60 px-3.5 py-2.5 text-caption">
            <span className="inline-flex items-center gap-1.5 font-semibold text-success">
              <ShieldCheck className="size-4 shrink-0" aria-hidden />
              Cryptographically sealed clinical record (v{clinicalReport?.version ?? 1})
            </span>
            <span className="tabular font-mono text-foreground-2">
              SHA-256: {sha256.slice(0, 18)}…{sha256.slice(-8)}
            </span>
          </div>
        )}

        {(clinicalReport?.emergencyReferral || report?.emergencyReferral) && (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/40 bg-danger-bg px-4 py-3 text-small">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
            <div>
              <p className="font-semibold text-danger">Urgent In-Person / ER Evaluation Advised</p>
              <p className="mt-0.5 text-foreground">
                Proceed to the nearest emergency department or call 112 / 108 immediately.
              </p>
            </div>
          </div>
        )}

        {/* Patient & Visit Meta */}
        <section className="grid grid-cols-2 gap-4 rounded-2xl border border-border bg-muted/50 p-4 text-sm sm:grid-cols-4">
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
              {formatDateLong(booking.scheduledDate)} · {booking.slot === EXPRESS_SLOT ? EARLIEST_VISIT.label : slotLabel(booking.slot)}
            </p>
          </div>
          <div>
            <p className="text-caption text-muted-foreground">Attending nurse</p>
            <p className="font-medium">{nurse?.name ?? "Nivar RN"}</p>
          </div>
        </section>

        {/* Vitals */}
        {vitalRows.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="text-base font-semibold text-foreground">Vital signs</h2>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-caption font-semibold text-muted-foreground uppercase">
                    <th className="px-3.5 py-2.5">Parameter</th>
                    <th className="px-3.5 py-2.5 text-right">Reading</th>
                    <th className="px-3.5 py-2.5 text-right">Assessment</th>
                  </tr>
                </thead>
                <tbody>
                  {vitalRows.map((row) => (
                    <tr key={row.label} className="border-b border-border/60 last:border-0">
                      <td className="px-3.5 py-2.5 font-medium">{row.label}</td>
                      <td className={cn("tabular px-3.5 py-2.5 text-right font-semibold", row.abnormal && "text-danger")}>
                        {row.value} <span className="font-normal text-muted-foreground">{row.unit}</span>
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <span className={cn("font-semibold", row.abnormal ? "text-danger" : "text-success")}>{row.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ECG & Stethoscope (only factual recorded/doctor-signed values) */}
        {(booking.ecg || ecgInterpretation || ecgRhythm || stethInterpretation) && (
          <section className="grid gap-3 sm:grid-cols-2">
            {(booking.ecg || ecgInterpretation || ecgRhythm) && (
              <div className="rounded-2xl border border-border bg-muted/30 p-4 text-sm">
                <p className="font-semibold text-foreground">Smart ECG Summary</p>
                <p className="tabular mt-1 text-foreground-2">
                  {booking.ecg?.heartRate ? `HR ${Math.round(booking.ecg.heartRate)} bpm` : "ECG recorded"}
                  {ecgRhythm ? ` · ${ecgRhythm}` : ""}
                </p>
                {ecgInterpretation && <p className="mt-1.5 leading-relaxed text-foreground">{ecgInterpretation}</p>}
              </div>
            )}
            {stethInterpretation && (
              <div className="rounded-2xl border border-border bg-muted/30 p-4 text-sm">
                <p className="font-semibold text-foreground">Smart Stethoscope</p>
                <p className="mt-1 leading-relaxed text-foreground">{stethInterpretation}</p>
              </div>
            )}
          </section>
        )}

        {/* Assessment & SOAP */}
        <section className="space-y-2.5">
          <h2 className="text-base font-semibold text-foreground">Diagnosis &amp; clinical assessment</h2>
          <p className="text-lg font-semibold text-foreground">{diagnosis}</p>
          {icd10Codes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {icd10Codes.map((c) => (
                <span key={c} className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-caption text-foreground-2">
                  ICD-10: {c}
                </span>
              ))}
            </div>
          )}
          {report?.summary && <p className="text-small leading-relaxed whitespace-pre-line text-foreground-2">{report.summary}</p>}
          {soap && (soap.chiefComplaint || soap.hpi || soap.examFindings || soap.assessment || soap.plan) && (
            <dl className="grid gap-3 rounded-2xl border border-border bg-muted/35 p-4 text-sm sm:grid-cols-2">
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

        {/* Prescription */}
        <section className="space-y-2.5">
          <h2 className="text-base font-semibold text-foreground">Prescription (Rx)</h2>
          {prescription.length > 0 ? (
            <ol className="space-y-2">
              {prescription.map((rx, i) => (
                <li key={i} className="rounded-xl border border-border bg-muted/25 px-4 py-3 text-sm">
                  <p className="font-semibold text-foreground">
                    {i + 1}. {rx.medicine}
                    {rx.dosage ? <span className="font-normal text-muted-foreground"> · {rx.dosage}</span> : null}
                  </p>
                  {rx.genericName && <p className="text-caption text-muted-foreground">{rx.genericName}</p>}
                  <p className="mt-0.5 text-foreground-2">
                    {[frequencyInWords(rx.frequency), rx.duration, rx.timing].filter(Boolean).join(" · ")}
                  </p>
                  {rx.notes && <p className="mt-1 text-foreground-2">{rx.notes}</p>}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">No medicines prescribed.</p>
          )}
        </section>

        {/* Diagnostic Orders */}
        {diagnosticOrders.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-base font-semibold text-foreground">Recommended tests</h2>
            <ul className="space-y-1.5 text-sm">
              {diagnosticOrders.map((d, i) => (
                <li key={i} className="rounded-xl border border-border bg-muted/25 px-3.5 py-2">
                  <span className="font-semibold">{d.test}</span>
                  {d.notes ? <span className="text-foreground-2"> — {d.notes}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Advice & follow-up */}
        {(advice.length > 0 || followUp) && (
          <section className="space-y-2">
            <h2 className="text-base font-semibold text-foreground">Advice &amp; follow-up</h2>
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
              <p className="rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-sm">
                <strong className="font-semibold text-foreground">Follow-up:</strong> {followUp}
              </p>
            )}
          </section>
        )}

        {/* RMP Signature Block (MBBS alone cleanly supported — Tweak #4) */}
        <section className="flex flex-col-reverse items-start justify-between gap-4 border-t border-border pt-6 sm:flex-row sm:items-end">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-accent/50 px-4 py-2 text-sm font-semibold text-primary">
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

        <footer className="border-t border-dashed border-border pt-3 text-caption leading-relaxed text-muted-foreground">
          {sha256 && <p className="tabular font-mono break-all">SHA-256: {sha256}</p>}
          <p className="mt-1">
            Issued under India&apos;s Telemedicine Practice Guidelines (2020). {SITE.emergency.full}
          </p>
        </footer>
      </article>
    </div>
  );
}
