"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  ChevronLeft,
  Copy,
  Download,
  FilePenLine,
  Globe,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Phone,
  Printer,
  Share2,
  ShieldCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/logo";
import { EcgStrip } from "@/components/live/ecg-strip";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { API_BASE, api, errorMessage, tokenStore } from "@/lib/api";
import { getSupabase } from "@/lib/supabase";
import {
  EARLIEST_VISIT,
  EXPRESS_SLOT,
  formatDateLong,
  formatDateTimeLong,
  formatTime,
  frequencyInWords,
  slotLabel,
  testName,
} from "@/lib/format";
import { SITE } from "@/lib/site-facts";
import { useBooking } from "@/lib/socket";
import { populated, type Booking, type ClinicalReport } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ErrorState, GENDER_LABEL, RELATION_LABEL, bookingTitle, useCatalog } from "./shared";
import { buildVitalCards } from "./vitals-section";

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm 12mm 14mm; }
  html, body { background: #fff !important; }
  div:has(> main) > header, div:has(> main) > nav, [data-sonner-toaster] { display: none !important; }
  main { padding: 0 !important; margin: 0 !important; max-width: none !important; }
  .report-root { margin: 0 !important; }
  .report-sheet { box-shadow: none !important; border: 0 !important; border-radius: 0 !important; padding: 0 !important; overflow: visible !important; }
  .report-avoid { break-inside: avoid; }
  .report-sheet section { break-inside: avoid; }
  .report-sheet section > h2 { break-after: avoid; }
  .report-sheet * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`;

interface ShareLinkPayload {
  shareUrl: string;
  whatsappUrl: string | null;
  copyMessage: string;
  expiresAt: string;
  verificationHint: string;
}

async function downloadAuthenticatedPdf(fileId: string, filename: string) {
  let token = tokenStore.get();
  try {
    const { data } = await getSupabase().auth.getSession();
    if (data.session?.access_token) token = data.session.access_token;
  } catch {
    // Fall back to cached tokenStore value if session lookup fails
  }
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) throw new Error("Couldn't download the signed PDF right now.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function MedicalReport({ id }: { id: string }) {
  const { booking, loading, error, errorStatus, reload } = useBooking(id);
  const { catalog } = useCatalog();
  const [versions, setVersions] = useState<ClinicalReport[]>([]);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareData, setShareData] = useState<ShareLinkPayload | null>(null);

  // Load full `clinicalReports` version history / addenda alongside booking
  useEffect(() => {
    if (!id || booking?.status !== "completed") return;
    let active = true;
    api
      .get<{ booking: Booking; clinicalReports?: ClinicalReport[] }>(`/bookings/${id}`)
      .then((res) => {
        if (active && Array.isArray(res.clinicalReports)) {
          setVersions(res.clinicalReports.filter((r) => r.status === "signed"));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id, booking?.status]);

  if (loading) {
    return (
      <div className="space-y-4 lg:-mx-20">
        <Skeleton className="h-9 w-40 rounded-full" />
        <Skeleton className="h-[70vh] rounded-2xl" />
      </div>
    );
  }
  if (!booking) {
    const gone = errorStatus === 404 || errorStatus === 403;
    return (
      <div className="pt-2">
        <ErrorState
          className="mt-4"
          title={errorStatus === 404 ? "Report not found" : "Couldn't load this report"}
          message={gone ? "Check the link, or open it from My bookings." : error}
          onRetry={gone ? undefined : reload}
        />
        {gone && (
          <Link href="/app/bookings" className={cn(buttonVariants({ variant: "outline" }), "mt-4 h-12 w-full rounded-full text-small font-semibold")}>
            Go to My bookings
          </Link>
        )}
      </div>
    );
  }

  const report = booking.report;
  const latestClinical = versions[0] ?? booking.clinicalReport ?? null;
  const pdfFileId = latestClinical?.pdfFileId || report?.pdfFileId || null;
  const published = booking.status === "completed" && Boolean(report?.publishedAt || latestClinical?.signedAt);

  const handleDownload = async () => {
    if (!pdfFileId || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadAuthenticatedPdf(pdfFileId, `Nivar-Report-${booking.code}.pdf`);
    } catch (err) {
      toast.error("Couldn't download PDF", { description: errorMessage(err) });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleShare = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const res = await api.post<ShareLinkPayload>(`/bookings/${booking.id}/report/share`, {});
      setShareData(res);
    } catch (err) {
      toast.error("Couldn't create share link", { description: errorMessage(err) });
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="report-root lg:-mx-20">
      <style>{PRINT_CSS}</style>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
        <Link
          href={`/app/bookings/${booking.id}`}
          className="-ml-2 inline-flex h-11 items-center gap-1 rounded-full pr-3 pl-2 text-small font-medium text-foreground-2 transition-colors outline-none hover:bg-muted hover:text-foreground focus-ring"
        >
          <ChevronLeft className="size-4" aria-hidden /> Back to visit
        </Link>

        {published && (
          <div className="flex flex-wrap items-center gap-2">
            {pdfFileId && (
              <Button
                type="button"
                disabled={downloadingPdf}
                onClick={() => void handleDownload()}
                className="h-11 rounded-full px-4 text-small font-semibold"
              >
                {downloadingPdf ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
                Download Official PDF
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={sharing}
              onClick={() => void handleShare()}
              className="h-11 rounded-full px-4 text-small font-semibold"
            >
              {sharing ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Share2 className="size-4" aria-hidden />}
              Share
            </Button>
            <Button
              type="button"
              variant={pdfFileId ? "outline" : "default"}
              onClick={() => window.print()}
              className="h-11 rounded-full px-4 text-small font-semibold"
            >
              <Printer aria-hidden /> Print
            </Button>
          </div>
        )}
      </div>

      {shareData && (
        <div className="mb-4 animate-fade-up space-y-2 rounded-2xl border border-primary/25 bg-card p-4 text-sm shadow-soft print:hidden">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold text-foreground">30-minute DPDP-safe share link</p>
              <p className="text-caption text-muted-foreground">
                Protected by {shareData.verificationHint}. Zero medical details appear in the shared text.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShareData(null)}
              aria-label="Close share bar"
              className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <p className="truncate rounded-xl border border-border bg-background px-3 py-2 font-mono text-caption text-foreground">
            {shareData.shareUrl}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(shareData.copyMessage);
                toast.success("Secure share link copied");
              }}
              className="h-10 rounded-full px-4 text-sm font-semibold"
            >
              <Copy className="size-3.5" aria-hidden /> Copy link &amp; message
            </Button>
            {shareData.whatsappUrl && (
              <a
                href={shareData.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-whatsapp px-4 text-sm font-semibold text-whatsapp-ink hover:bg-whatsapp-hover"
              >
                <MessageCircle className="size-3.5" aria-hidden /> Send on WhatsApp
              </a>
            )}
          </div>
        </div>
      )}

      {!published ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <span className="grid size-12 place-items-center rounded-full border border-border bg-card text-foreground">
            <FilePenLine className="size-5" aria-hidden />
          </span>
          <p className="font-semibold">Your report isn&apos;t ready yet</p>
          <p className="max-w-sm text-small text-foreground-2">It will appear here as soon as your doctor publishes it.</p>
          <Link href={`/app/bookings/${booking.id}`} className={cn(buttonVariants({ variant: "outline" }), "mt-1 h-11 rounded-full px-5 text-small font-semibold")}>
            Track your visit
          </Link>
        </div>
      ) : (
        <ReportSheet booking={booking} title={bookingTitle(booking, catalog)} versions={versions} />
      )}
    </div>
  );
}

function ReportSheet({
  booking,
  title,
  versions,
}: {
  booking: Booking;
  title: string;
  versions: ClinicalReport[];
}) {
  const report = booking.report!;
  const clinical = versions[0] ?? booking.clinicalReport ?? null;
  const addenda = versions.filter((v) => v.version > 1);
  const nurse = populated(booking.nurse);
  const doctor = populated(booking.doctor);
  const vitals = buildVitalCards(booking).filter((c) => c.value);
  const versionNum = clinical?.version ?? report.version ?? 1;
  const reportId = `${booking.code}-R${versionNum > 1 ? `-V${versionNum}` : ""}`;
  const taken = [...(booking.timeline ?? [])].reverse().find((t) => t.status === "testing" || t.status === "arrived");
  const site = new URL(SITE.url).host;
  const visitTime = booking.slot === EXPRESS_SLOT ? EARLIEST_VISIT.label : slotLabel(booking.slot);

  const sha256 = clinical?.contentSha256 || report.contentSha256 || null;
  const publishedAt = clinical?.signedAt || report.publishedAt;
  const soap = clinical?.soap ?? report.soap ?? null;
  const hasSoap = Boolean(
    soap && (soap.chiefComplaint || soap.hpi || soap.examFindings || soap.assessment || soap.plan),
  );
  const icd10Codes = clinical?.icd10Codes?.length ? clinical.icd10Codes : (report.icd10Codes ?? []);
  const ecgRhythm = clinical?.ecgRhythm ?? report.ecgRhythm ?? booking.ecg?.rhythm ?? null;
  const ecgInterpretation = clinical?.ecgInterpretation ?? report.ecgInterpretation ?? booking.ecg?.interpretation ?? null;
  const ecgSignedOff = Boolean(clinical?.ecgSignedOff ?? report.ecgSignedOff ?? booking.ecg?.doctorSignedOff);
  const stethInterpretation =
    clinical?.stethInterpretation ?? report.stethInterpretation ?? booking.stethoscope?.findings ?? null;
  const diagnosticOrders = clinical?.diagnosticOrders?.length
    ? clinical.diagnosticOrders
    : (report.diagnosticOrders ?? []);
  const rnOrders = clinical?.rnOrders?.length ? clinical.rnOrders : (report.rnOrders ?? []);
  const emergencyReferral = Boolean(clinical?.emergencyReferral ?? report.emergencyReferral);

  // RMP credentials snapshot — accepts MBBS alone cleanly without requiring specialization (Tweak #4)
  const rmpQual = clinical?.doctorQualificationSnapshot || doctor?.qualifications || null;
  const rmpRegNo = clinical?.doctorRegNoSnapshot || doctor?.registrationNo || null;
  const rmpCouncil = clinical?.doctorCouncilSnapshot || doctor?.councilName || null;
  const rmpSpec = doctor?.specialization || null;

  return (
    <article className="report-sheet overflow-hidden rounded-2xl border border-border bg-white px-4 py-5 text-small text-ink shadow-soft sm:px-10 sm:py-9 sm:text-sm print:text-[0.8125rem]">
      {/* Letterhead */}
      <div className="flex flex-col gap-4 border-b-2 border-primary pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-3">
          <LogoMark className="size-12" />
          <div>
            <p className="font-display text-[1.65rem] leading-none font-semibold tracking-[-0.03em]">nivar.</p>
            <p className={cn("mt-1 font-medium text-muted-foreground", LABEL)}>Health check-ups at home · Telemedicine Clinical Record</p>
          </div>
        </div>
        <div className={cn("space-y-0.5 leading-relaxed text-muted-foreground sm:text-right", SMALL)}>
          <p className="font-medium text-foreground">{SITE.legalName}</p>
          <p className="flex items-center gap-1.5 sm:justify-end">
            <Globe className="size-3.5 shrink-0" aria-hidden /> {site}
          </p>
          <p className="flex items-center gap-1.5 sm:justify-end">
            <MapPin className="size-3.5 shrink-0" aria-hidden /> {SITE.area}, {SITE.city}
          </p>
          {SITE.phone && (
            <p className="tabular flex items-center gap-1.5 sm:justify-end">
              <Phone className="size-3.5 shrink-0" aria-hidden /> {SITE.phone.display}
            </p>
          )}
        </div>
      </div>

      {/* Report header + immutable SHA-256 verification badge */}
      <div className="mt-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="font-display text-xl font-medium tracking-tight sm:text-2xl">Home Health Check-up Report</h1>
          <p className={cn("text-muted-foreground", LABEL)}>{title}</p>
        </div>
        <dl className={cn("grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5", LABEL)}>
          <dt className="text-muted-foreground">Report ID</dt>
          <dd className="tabular font-mono font-semibold">{reportId}</dd>
          <dt className="text-muted-foreground">Signed on</dt>
          <dd className="tabular font-medium">{formatDateTimeLong(publishedAt)}</dd>
        </dl>
      </div>

      {sha256 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/25 bg-success-bg/60 px-3.5 py-2 text-caption">
          <span className="inline-flex items-center gap-1.5 font-semibold text-success">
            <ShieldCheck className="size-4 shrink-0" aria-hidden />
            Tamper-evident signed record (v{versionNum})
          </span>
          <span className="tabular font-mono text-foreground-2" title={sha256}>
            SHA-256: {sha256.slice(0, 16)}…{sha256.slice(-8)}
          </span>
        </div>
      )}

      {emergencyReferral && (
        <div role="alert" className="mt-4 flex items-start gap-3 rounded-xl border border-danger/40 bg-danger-bg px-4 py-3 text-small">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
          <div>
            <p className="font-semibold text-danger">Urgent In-Person / ER Evaluation Advised</p>
            <p className="mt-0.5 text-foreground">
              Your doctor has flagged this visit for immediate hospital or emergency assessment. Call 112 / 108 or proceed to the nearest ER without delay.
            </p>
          </div>
        </div>
      )}

      {/* Patient block */}
      <section className="report-avoid mt-4 grid grid-cols-2 gap-x-6 gap-y-2.5 rounded-xl border border-border bg-muted/60 px-4 py-3.5 sm:grid-cols-4">
        <Info label="Patient name" value={booking.patient.name} strong />
        <Info
          label="Age / Gender"
          value={`${booking.patient.age} years / ${GENDER_LABEL[booking.patient.gender] ?? booking.patient.gender}`}
        />
        <Info label="Booking ID" value={booking.code} mono />
        <Info label="Relation" value={RELATION_LABEL[booking.patient.relation] ?? "Self"} />
        <Info label="Visit date" value={`${formatDateLong(booking.scheduledDate)}, ${visitTime}`} />
        <Info label="Readings taken" value={taken ? formatDateTimeLong(taken.at) : "Home visit"} />
        <Info label="Place" value={`Home, ${booking.address.area || booking.address.city}`} />
        <Info label="Nurse" value={nurse?.name ?? "Nivar nurse"} />
      </section>

      {/* Vitals */}
      {vitals.length > 0 && (
        <ReportSection title="Vital signs">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className={cn("border-y border-border bg-muted font-medium text-muted-foreground", LABEL)}>
                  <th className="py-2 pr-2 pl-3">Test</th>
                  <th className="px-2 py-2 text-right">Result</th>
                  <th className="hidden px-2 py-2 sm:table-cell">Unit</th>
                  <th className="hidden px-2 py-2 sm:table-cell">Normal range</th>
                  <th className="py-2 pr-3 pl-2 text-right">Flag</th>
                </tr>
              </thead>
              <tbody>
                {vitals.map((v) => {
                  const abnormal = v.assessment && v.assessment.level !== "normal";
                  return (
                    <tr key={v.key} className="border-b border-border/70 align-top">
                      <td className="py-2.5 pr-2 pl-3 font-medium">
                        {v.label}
                        {v.sub && <span className={cn("block font-normal text-muted-foreground", SMALL)}>{v.sub}</span>}
                        <span className={cn("tabular block font-normal text-muted-foreground sm:hidden", SMALL)}>
                          Normal {lowerFirst(v.range)}
                        </span>
                      </td>
                      <td className={cn("tabular px-2 py-2.5 text-right font-semibold", abnormal && "text-danger")}>
                        {v.value}
                        <span className={cn("ml-1 font-normal text-muted-foreground sm:hidden", SMALL)}>{v.unit}</span>
                      </td>
                      <td className="hidden px-2 py-2.5 text-muted-foreground sm:table-cell">{v.unit}</td>
                      <td className="tabular hidden px-2 py-2.5 text-muted-foreground sm:table-cell">{v.range}</td>
                      <td className="py-2.5 pr-3 pl-2 text-right">
                        <span
                          className={cn(
                            "font-semibold",
                            SMALL,
                            !abnormal ? "text-success" : v.assessment?.label === "Elevated" ? "text-saffron" : "text-danger",
                          )}
                        >
                          {v.assessment?.label ?? "-"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </ReportSection>
      )}

      {/* ECG (never shows fabricated rhythm or interpretation) */}
      {booking.ecg && (
        <ReportSection title="Electrocardiogram (ECG)">
          <div className="report-avoid">
            <dl className={cn("mb-2.5 flex flex-wrap gap-x-6 gap-y-1", LABEL)}>
              <div className="flex gap-1.5">
                <dt className="text-muted-foreground">Heart rate</dt>
                <dd className="tabular font-semibold">{booking.ecg.heartRate ? `${Math.round(booking.ecg.heartRate)} bpm` : "-"}</dd>
              </div>
              {ecgRhythm && (
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">Rhythm</dt>
                  <dd className="font-semibold">{ecgRhythm}</dd>
                </div>
              )}
              <div className="flex gap-1.5">
                <dt className="text-muted-foreground">Lead</dt>
                <dd className="font-semibold">II, 25 mm/s, 10 mm/mV</dd>
              </div>
              {ecgSignedOff && (
                <div className="flex items-center gap-1 text-success">
                  <BadgeCheck className="size-3.5 shrink-0" aria-hidden />
                  <span className="font-semibold">Doctor signed off</span>
                </div>
              )}
            </dl>
            {booking.ecg.samples?.length ? (
              <EcgStrip
                samples={booking.ecg.samples}
                sampleRate={booking.ecg.sampleRate}
                heartRate={booking.ecg.heartRate}
                variant="paper"
                caption={booking.ecg.capturedAt ? `Captured ${formatDateTimeLong(booking.ecg.capturedAt)}` : undefined}
              />
            ) : null}
            {ecgInterpretation && (
              <p className="mt-2.5 leading-relaxed">
                <span className="font-semibold">Doctor&apos;s ECG interpretation: </span>
                {ecgInterpretation}
              </p>
            )}
          </div>
        </ReportSection>
      )}

      {/* Stethoscope (only real recorded / doctor-entered findings) */}
      {(booking.stethoscope || stethInterpretation) && (
        <ReportSection title="Heart and lung sounds (smart stethoscope)">
          <p className="leading-relaxed">
            {stethInterpretation || "Auscultation performed via digital stethoscope during visit."}
            {booking.stethoscope?.heartRate ? (
              <span className="text-muted-foreground"> · Heart rate {Math.round(booking.stethoscope.heartRate)} bpm</span>
            ) : null}
            {booking.stethoscope?.capturedAt ? (
              <span className="text-muted-foreground"> · Recorded {formatTime(booking.stethoscope.capturedAt)}</span>
            ) : null}
          </p>
        </ReportSection>
      )}

      {/* Doctor's assessment + ICD-10 + Structured SOAP */}
      <ReportSection title="Doctor's clinical assessment">
        <div className="report-avoid space-y-3">
          <div>
            <p className={cn("font-medium text-muted-foreground", LABEL)}>Diagnosis</p>
            <p className="mt-0.5 text-[1.0625rem] font-semibold print:text-[0.9375rem]">
              {clinical?.diagnosisText || report.diagnosis}
            </p>
            {icd10Codes.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {icd10Codes.map((code) => (
                  <span key={code} className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-caption font-medium text-foreground-2">
                    ICD-10: {code}
                  </span>
                ))}
              </div>
            )}
          </div>

          {report.summary && <p className="leading-relaxed whitespace-pre-line">{report.summary}</p>}

          {hasSoap && soap && (
            <dl className="grid gap-2.5 rounded-xl border border-border bg-muted/40 p-3.5 sm:grid-cols-2">
              {soap.chiefComplaint && <SoapRow label="Chief complaint" text={soap.chiefComplaint} />}
              {soap.hpi && <SoapRow label="History of present illness" text={soap.hpi} />}
              {soap.examFindings && <SoapRow label="Examination findings" text={soap.examFindings} />}
              {soap.assessment && <SoapRow label="Assessment" text={soap.assessment} />}
              {soap.plan && <SoapRow label="Clinical plan" text={soap.plan} className="sm:col-span-2" />}
            </dl>
          )}
        </div>
      </ReportSection>

      {/* Prescription */}
      <ReportSection
        title={
          <span className="flex items-center gap-2">
            <span className="font-display text-xl leading-none font-semibold tracking-normal text-primary normal-case italic">Rx</span> Prescription
          </span>
        }
      >
        {report.prescription?.length ? (
          <>
            <table className="hidden w-full border-collapse text-left sm:table">
              <thead>
                <tr className={cn("border-y border-border bg-muted font-medium text-muted-foreground", LABEL)}>
                  <th className="w-8 py-2 pl-3">#</th>
                  <th className="px-2 py-2">Medicine</th>
                  <th className="px-2 py-2">Dosage</th>
                  <th className="px-2 py-2">Frequency</th>
                  <th className="px-2 py-2">Duration</th>
                  <th className="py-2 pr-3 pl-2">Notes</th>
                </tr>
              </thead>
              <tbody>
                {report.prescription.map((rx, i) => (
                  <tr key={i} className="report-avoid border-b border-border/70 align-top">
                    <td className="tabular py-2.5 pl-3 text-muted-foreground">{i + 1}</td>
                    <td className="px-2 py-2.5">
                      <span className="font-semibold">{rx.medicine}</span>
                      {rx.genericName && (
                        <span className={cn("block text-muted-foreground", SMALL)}>{rx.genericName}</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5">{rx.dosage || "-"}</td>
                    <td className="px-2 py-2.5">{frequencyInWords(rx.frequency) || "-"}</td>
                    <td className="px-2 py-2.5">{rx.duration || "-"}</td>
                    <td className="py-2.5 pr-3 pl-2 text-muted-foreground">
                      {[rx.route, rx.timing, rx.notes].filter(Boolean).join(" · ") || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ol className="space-y-2 sm:hidden">
              {report.prescription.map((rx, i) => (
                <li key={i} className="rounded-xl border border-border px-3.5 py-3">
                  <p className="font-semibold">
                    <span className="tabular mr-1.5 text-muted-foreground">{i + 1}.</span>
                    {rx.medicine}
                    {rx.dosage ? <span className="font-normal text-muted-foreground"> · {rx.dosage}</span> : null}
                  </p>
                  {rx.genericName && <p className="text-caption text-muted-foreground">{rx.genericName}</p>}
                  <p className="mt-0.5 text-foreground-2">{[frequencyInWords(rx.frequency), rx.duration].filter(Boolean).join(" · ")}</p>
                  {(rx.route || rx.timing || rx.notes) && (
                    <p className="mt-1 text-foreground-2">{[rx.route, rx.timing, rx.notes].filter(Boolean).join(" · ")}</p>
                  )}
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="text-muted-foreground">No medicines prescribed.</p>
        )}
      </ReportSection>

      {/* Diagnostic & Nursing Orders */}
      {(diagnosticOrders.length > 0 || rnOrders.length > 0) && (
        <ReportSection title="Investigations & nursing orders">
          <div className="space-y-3">
            {diagnosticOrders.length > 0 && (
              <div>
                <p className={cn("mb-1.5 font-medium text-muted-foreground", LABEL)}>Recommended lab / diagnostic tests</p>
                <ul className="space-y-1.5">
                  {diagnosticOrders.map((d, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2">
                      <span className="font-semibold">{d.test}</span>
                      {d.priority === "urgent" && (
                        <span className="rounded-full bg-danger-bg px-2 py-0.5 text-caption font-semibold text-danger">Urgent</span>
                      )}
                      {d.notes && <span className="text-muted-foreground">— {d.notes}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {rnOrders.length > 0 && (
              <div>
                <p className={cn("mb-1.5 font-medium text-muted-foreground", LABEL)}>Bedside nursing instructions</p>
                <ul className="space-y-1.5">
                  {rnOrders.map((o, i) => (
                    <li key={i} className="rounded-lg border border-border bg-muted/35 px-3 py-2">
                      <span className="font-semibold">{o.instruction}</span>
                      {(o.dose || o.route || o.postDoseObsMin) && (
                        <span className="text-muted-foreground">
                          {" "}
                          · {[o.dose, o.route, o.postDoseObsMin ? `${o.postDoseObsMin} min observation` : null].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </ReportSection>
      )}

      {/* Advice & follow-up */}
      {(report.advice?.length || report.followUp) && (
        <ReportSection title="Advice and follow-up">
          <div className="report-avoid">
            {report.advice?.length ? (
              <ul className="space-y-1.5">
                {report.advice.map((a, i) => (
                  <li key={i} className="flex gap-2.5 leading-relaxed">
                    <span className="mt-[0.5em] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                    {a}
                  </li>
                ))}
              </ul>
            ) : null}
            {report.followUp && (
              <p className="mt-3 rounded-lg border border-border bg-muted px-3 py-2">
                <span className="font-semibold">Follow-up: </span>
                {report.followUp}
              </p>
            )}
          </div>
        </ReportSection>
      )}

      {/* Immutable Addenda History (when v2+ exists) */}
      {addenda.length > 0 && (
        <ReportSection title="Signed clinical addenda">
          <div className="space-y-2.5">
            {addenda.map((a) => (
              <div key={a.id} className="rounded-xl border border-primary/25 bg-muted/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">Version {a.version} Addendum</span>
                  <span className="tabular text-caption text-muted-foreground">
                    {formatDateTimeLong(a.signedAt || a.createdAt)}
                  </span>
                </div>
                {a.addendumReason && (
                  <p className="mt-1 text-foreground-2">
                    <span className="font-medium text-foreground">Reason: </span>
                    {a.addendumReason}
                  </p>
                )}
                {a.contentSha256 && (
                  <p className="tabular mt-1.5 font-mono text-caption text-muted-foreground">
                    SHA-256: {a.contentSha256.slice(0, 20)}…
                  </p>
                )}
              </div>
            ))}
          </div>
        </ReportSection>
      )}

      {/* Signature & RMP Credentials (MBBS alone accepted cleanly — Tweak #4) */}
      <section className="report-avoid mt-8 flex flex-col-reverse items-start justify-between gap-6 border-t border-border pt-6 sm:flex-row sm:items-end">
        <PublishedStamp date={publishedAt} />
        <div className="sm:text-right">
          <p className="font-display text-2xl leading-none text-primary italic">{doctor?.name ?? "Nivar doctor"}</p>
          <div className="mt-2 h-px w-56 bg-ink/60 sm:ml-auto" />
          <p className="mt-2 font-semibold">{doctor?.name}</p>
          {rmpQual && <p className={cn("font-medium text-foreground-2", LABEL)}>{rmpQual}</p>}
          {rmpSpec && <p className={cn("text-muted-foreground", LABEL)}>{rmpSpec}</p>}
          {rmpRegNo && <p className={cn("tabular text-muted-foreground", LABEL)}>RMP Reg. No. {rmpRegNo}</p>}
          {rmpCouncil && <p className={cn("text-muted-foreground", LABEL)}>{rmpCouncil}</p>}
          {doctor?.hprId && <p className={cn("tabular text-muted-foreground", SMALL)}>HPR ID: {doctor.hprId}</p>}
        </div>
      </section>

      <footer className={cn("mt-8 border-t border-dashed border-border pt-3 leading-relaxed text-muted-foreground", FINE)}>
        <p>
          Services: {booking.serviceCodes.map((c, i) => (i ? lowerFirst(testName(c)) : testName(c))).join(", ")}. Readings were
          taken at home by a Nivar registered nurse and reviewed by the Registered Medical Practitioner named above under India&apos;s Telemedicine Practice Guidelines (2020).
        </p>
        {sha256 && (
          <p className="tabular mt-1 font-mono break-all">
            Document SHA-256 fingerprint: {sha256}
          </p>
        )}
        <p className="mt-1">
          This is an electronically generated clinical record and does not require a physical signature. Please consult your
          doctor before making changes to any medication. In an emergency, call 112 (or 108 for an ambulance).
        </p>
      </footer>
    </article>
  );
}

function SoapRow({ label, text, className }: { label: string; text: string; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-caption font-semibold tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="mt-0.5 leading-relaxed whitespace-pre-line text-foreground">{text}</dd>
    </div>
  );
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

const LABEL = "text-sm print:text-[0.75rem]";
const SMALL = "text-sm print:text-[0.6875rem]";
const FINE = "text-sm print:text-[0.65625rem]";

function Info({ label, value, strong, mono }: { label: string; value: string; strong?: boolean; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className={cn("font-medium text-muted-foreground", SMALL)}>{label}</p>
      <p className={cn("mt-0.5", strong ? "font-semibold" : "font-medium", mono && "tabular font-mono")}>{value}</p>
    </div>
  );
}

function ReportSection({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="mb-2.5 flex items-center gap-3 font-semibold text-foreground">
        {title}
        <span className="h-px flex-1 bg-border" aria-hidden />
      </h2>
      {children}
    </section>
  );
}

function PublishedStamp({ date }: { date?: string }) {
  return (
    <div
      className="relative grid size-[7.5rem] shrink-0 -rotate-[8deg] place-items-center rounded-full border-[2.5px] border-primary/80 text-primary"
      role="img"
      aria-label={`Signed electronically by Nivar${date ? ` on ${formatDateLong(date)}` : ""}`}
    >
      <div className="absolute inset-[5px] rounded-full border border-dashed border-primary/60" />
      <div className="relative flex flex-col items-center text-center leading-none" aria-hidden>
        <span className="text-[0.53125rem] font-bold tracking-[0.1em] uppercase">Signed</span>
        <span className="mt-0.5 text-[0.53125rem] font-bold tracking-[0.1em] uppercase">electronically</span>
        <BadgeCheck className="my-1 size-6" />
        <span className="font-display text-[0.9375rem] font-semibold tracking-tight">nivar.</span>
        {date && <span className="tabular mt-1 text-[0.5rem] font-semibold">{formatDateLong(date)}</span>}
      </div>
    </div>
  );
}
