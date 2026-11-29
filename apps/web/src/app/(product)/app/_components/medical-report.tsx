"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  CalendarCheck,
  ChevronLeft,
  Copy,
  Download,
  FilePenLine,
  FlaskConical,
  Globe,
  HeartPulse,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Phone,
  Printer,
  Share2,
  Stethoscope,
  X,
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
import { EcgStrip } from "@/components/live/ecg-strip";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { API_BASE, api, errorMessage, tokenStore } from "@/lib/api";
import {
  EARLIEST_VISIT,
  EXPRESS_SLOT,
  formatDateLong,
  formatDateTimeLong,
  formatTime,
  slotLabel,
  testName,
} from "@/lib/format";
import { formatSealId } from "@/lib/pdf-report";
import { SITE } from "@/lib/site-facts";
import { useBooking } from "@/lib/socket";
import { getSupabase } from "@/lib/supabase";
import { populated, type Booking, type ClinicalReport } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ErrorState, GENDER_LABEL, RELATION_LABEL, bookingTitle, useCatalog } from "./shared";

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm 12mm 14mm; }
  html, body { background: #fff !important; }
  div:has(> main) > header, div:has(> main) > nav, [data-sonner-toaster] { display: none !important; }
  main { padding: 0 !important; margin: 0 !important; max-width: none !important; }
  .report-root { margin: 0 !important; }
  .report-sheet { box-shadow: none !important; border: 0 !important; border-radius: 0 !important; overflow: visible !important; }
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
          <Link
            href="/app/bookings"
            className={cn(buttonVariants({ variant: "outline" }), "mt-4 h-12 w-full rounded-full text-small font-semibold")}
          >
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
                {downloadingPdf ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="size-4" aria-hidden />
                )}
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
              {sharing ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
              ) : (
                <Share2 className="size-4" aria-hidden />
              )}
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
          <p className="max-w-sm text-small text-foreground-2">
            It will appear here as soon as your doctor publishes it.
          </p>
          <Link
            href={`/app/bookings/${booking.id}`}
            className={cn(buttonVariants({ variant: "outline" }), "mt-1 h-11 rounded-full px-5 text-small font-semibold")}
          >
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
  const vitals = buildAveragedVitalRows(booking.vitals);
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

  // RMP credentials snapshot — accepts MBBS alone cleanly without requiring specialization
  const rmpQual = clinical?.doctorQualificationSnapshot || doctor?.qualifications || null;
  const rmpRegNo = clinical?.doctorRegNoSnapshot || doctor?.registrationNo || null;
  const rmpCouncil = clinical?.doctorCouncilSnapshot || doctor?.councilName || null;
  const rmpSpec = doctor?.specialization || null;

  return (
    <article className="report-sheet overflow-hidden rounded-2xl border border-border bg-white text-small text-ink shadow-soft sm:text-sm print:text-[0.8125rem]">
      {/* Branded Deep Nivar Teal Clinic Letterhead */}
      <header className="bg-primary px-5 py-6 text-white sm:px-10 sm:py-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <LogoMark variant="light" className="size-11 shrink-0" />
            <div>
              <p className="font-display text-[1.75rem] leading-none font-semibold tracking-[-0.03em]">nivar.</p>
              <p className="mt-1 text-xs font-medium text-white/80">
                At-Home Clinical Care &amp; Telemedicine · {SITE.city}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-white/75">
                <span className="inline-flex items-center gap-1">
                  <Globe className="size-3 shrink-0" aria-hidden /> {site}
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3 shrink-0" aria-hidden /> {SITE.area}, {SITE.city}
                </span>
                {SITE.phone && (
                  <span className="tabular inline-flex items-center gap-1">
                    <Phone className="size-3 shrink-0" aria-hidden /> {SITE.phone.display}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* TPG 2020 Attending RMP Header Block */}
          <div className="space-y-0.5 border-t border-white/15 pt-3 text-xs sm:border-t-0 sm:pt-0 sm:text-right">
            <p className="text-[10px] font-semibold tracking-wider text-white/70 uppercase">Attending Physician</p>
            <p className="text-sm font-bold text-white">{doctor?.name ?? "Nivar RMP"}</p>
            {(rmpQual || rmpSpec) && (
              <p className="text-white/90">{[rmpQual, rmpSpec].filter(Boolean).join(" · ")}</p>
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

      <div className="px-4 py-5 sm:px-10 sm:py-8">
        {/* Document Title + Calm Verified Trust Pill (Zero noisy top hex hash!) */}
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-border pb-4">
          <div className="space-y-2">
            <div>
              <h1 className="font-display text-xl font-medium tracking-tight text-ink sm:text-2xl">
                Clinical Consultation &amp; Prescription
              </h1>
              <p className={cn("text-muted-foreground", LABEL)}>{title}</p>
            </div>
            <VerifiedRecordPill version={versionNum} />
          </div>
          <dl className={cn("grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5", LABEL)}>
            <dt className="text-muted-foreground">Report ID</dt>
            <dd className="tabular font-mono font-semibold">{reportId}</dd>
            <dt className="text-muted-foreground">Signed on</dt>
            <dd className="tabular font-medium">{formatDateTimeLong(publishedAt)}</dd>
          </dl>
        </div>

        {/* Emergency Referral Alert Banner (Conditional) */}
        {emergencyReferral && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] px-4 py-3 text-small"
          >
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[#DC2626]" aria-hidden />
            <div>
              <p className="font-bold text-[#9B1C1C]">URGENT HOSPITAL / ER EVALUATION ADVISED</p>
              <p className="mt-0.5 text-[#7F1D1D]">
                Your doctor has flagged this visit for immediate emergency evaluation. Call <strong>108 / 112</strong>{" "}
                or proceed to the nearest Emergency Room without delay.
              </p>
            </div>
          </div>
        )}

        {/* Patient & Visit Identification Grid */}
        <section className="report-avoid mt-5 grid grid-cols-2 gap-x-6 gap-y-2.5 rounded-xl border border-border bg-[#F6FAFB] px-4 py-3.5 sm:grid-cols-4">
          <Info label="Patient name" value={booking.patient.name} strong />
          <Info
            label="Age / Gender"
            value={`${booking.patient.age} years / ${GENDER_LABEL[booking.patient.gender] ?? booking.patient.gender}`}
          />
          <Info label="Booking ID" value={booking.code} mono />
          <Info label="Relation" value={RELATION_LABEL[booking.patient.relation] ?? "Self"} />
          <Info label="Visit date" value={`${formatDateLong(booking.scheduledDate)}, ${visitTime}`} />
          <Info label="Readings taken" value={taken ? formatDateTimeLong(taken.at) : "Home visit"} />
          <Info label="Location" value={`Home, ${booking.address.area || booking.address.city}`} />
          <Info label="Bedside RN" value={nurse?.name ?? "Nivar nurse"} />
        </section>

        {/* Diagnosis & Doctor's Clinical Assessment */}
        <ReportSection title="Diagnosis & clinical summary">
          <div className="report-avoid space-y-3">
            <div>
              <p className="text-[1.125rem] font-bold text-ink print:text-[0.95rem]">
                {clinical?.diagnosisText || report.diagnosis}
              </p>
              {icd10Codes.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {icd10Codes.map((code) => (
                    <span
                      key={code}
                      className="rounded-md border border-border bg-[#F6FAFB] px-2 py-0.5 font-mono text-caption font-medium text-foreground-2"
                    >
                      ICD-10: {code}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {report.summary && <p className="leading-relaxed whitespace-pre-line text-foreground">{report.summary}</p>}

            {hasSoap && soap && (
              <details className="group rounded-xl border border-border bg-[#F6FAFB]/60 p-3.5 print:open" open>
                <summary className="cursor-pointer text-xs font-semibold tracking-wide text-muted-foreground uppercase select-none">
                  Structured clinical notes (SOAP)
                </summary>
                <dl className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                  {soap.chiefComplaint && <SoapRow label="Chief complaint" text={soap.chiefComplaint} />}
                  {soap.hpi && <SoapRow label="History of present illness" text={soap.hpi} />}
                  {soap.examFindings && <SoapRow label="Examination findings" text={soap.examFindings} />}
                  {soap.assessment && <SoapRow label="Assessment" text={soap.assessment} />}
                  {soap.plan && <SoapRow label="Clinical plan" text={soap.plan} className="sm:col-span-2" />}
                </dl>
              </details>
            )}
          </div>
        </ReportSection>

        {/* Hero Prescription Timetable (UPPERCASE Medicine Names + Visual M · A · N Chips) */}
        <ReportSection
          title={
            <span className="flex items-center gap-2">
              <span className="font-display text-2xl leading-none font-bold tracking-normal text-primary normal-case italic">
                ℞
              </span>
              <span>Prescription</span>
            </span>
          }
        >
          <PrescriptionTimetable items={report.prescription ?? []} />
        </ReportSection>

        {/* Averaged Vital Signs (with multi-reading provenance) */}
        {vitals.length > 0 && (
          <ReportSection title="Recorded vital signs">
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className={cn("border-b border-border bg-[#F6FAFB] font-semibold text-[#014C5E]", LABEL)}>
                    <th className="py-2.5 pr-2 pl-3.5">Parameter</th>
                    <th className="px-2 py-2.5 text-right">Result</th>
                    <th className="hidden px-2 py-2.5 sm:table-cell">Normal range</th>
                    <th className="py-2.5 pr-3.5 pl-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {vitals.map((v) => (
                    <tr key={v.key} className="align-top">
                      <td className="py-2.5 pr-2 pl-3.5 font-medium">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span>{v.label}</span>
                          {v.readingCount > 1 && (
                            <span className="rounded-full bg-[#E6F4F3] px-1.5 py-px text-[10px] font-bold text-[#014C5E]">
                              Avg of {v.readingCount}
                            </span>
                          )}
                        </span>
                        {v.breakdown && (
                          <span className="mt-0.5 block text-xs font-normal text-muted-foreground tabular-nums">
                            ({v.breakdown})
                          </span>
                        )}
                        {v.sub && (
                          <span className={cn("block font-normal text-muted-foreground", SMALL)}>{v.sub}</span>
                        )}
                        <span className={cn("tabular block font-normal text-muted-foreground sm:hidden", SMALL)}>
                          Normal {lowerFirst(v.range)}
                        </span>
                      </td>
                      <td
                        className={cn(
                          "tabular px-2 py-2.5 text-right font-bold whitespace-nowrap",
                          v.abnormal ? (v.elevatedOnly ? "text-saffron" : "text-danger") : "text-ink",
                        )}
                      >
                        {v.value}{" "}
                        <span className="text-xs font-normal text-muted-foreground">{v.unit}</span>
                      </td>
                      <td className="tabular hidden px-2 py-2.5 text-muted-foreground sm:table-cell">{v.range}</td>
                      <td className="py-2.5 pr-3.5 pl-2 text-right">
                        <span
                          className={cn(
                            "font-semibold",
                            SMALL,
                            !v.abnormal ? "text-success" : v.elevatedOnly ? "text-saffron" : "text-danger",
                          )}
                        >
                          {v.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ReportSection>
        )}

        {/* Doctor-Signed ECG & Smart Stethoscope */}
        {booking.ecg && (
          <ReportSection
            title={
              <span className="flex items-center gap-1.5">
                <HeartPulse className="size-4 text-primary" aria-hidden />
                Electrocardiogram (ECG)
              </span>
            }
          >
            <div className="report-avoid">
              <dl className={cn("mb-2.5 flex flex-wrap gap-x-6 gap-y-1", LABEL)}>
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">Heart rate</dt>
                  <dd className="tabular font-semibold">
                    {booking.ecg.heartRate ? `${Math.round(booking.ecg.heartRate)} bpm` : "-"}
                  </dd>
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
                <p className="mt-2.5 rounded-xl border border-border bg-[#F6FAFB] px-3.5 py-2.5 leading-relaxed">
                  <span className="font-semibold text-[#014C5E]">Doctor&apos;s ECG interpretation: </span>
                  {ecgInterpretation}
                </p>
              )}
            </div>
          </ReportSection>
        )}

        {(booking.stethoscope || stethInterpretation) && (
          <ReportSection
            title={
              <span className="flex items-center gap-1.5">
                <Stethoscope className="size-4 text-primary" aria-hidden />
                Heart &amp; lung sounds (smart stethoscope)
              </span>
            }
          >
            <p className="rounded-xl border border-border bg-[#F6FAFB] px-3.5 py-2.5 leading-relaxed">
              {stethInterpretation || "Auscultation performed via digital stethoscope during visit."}
              {booking.stethoscope?.heartRate ? (
                <span className="text-muted-foreground">
                  {" "}
                  · Heart rate {Math.round(booking.stethoscope.heartRate)} bpm
                </span>
              ) : null}
              {booking.stethoscope?.capturedAt ? (
                <span className="text-muted-foreground"> · Recorded {formatTime(booking.stethoscope.capturedAt)}</span>
              ) : null}
            </p>
          </ReportSection>
        )}

        {/* Diagnostic & Nursing Orders */}
        {(diagnosticOrders.length > 0 || rnOrders.length > 0) && (
          <ReportSection
            title={
              <span className="flex items-center gap-1.5">
                <FlaskConical className="size-4 text-primary" aria-hidden />
                Recommended tests &amp; nursing orders
              </span>
            }
          >
            <div className="space-y-3">
              {diagnosticOrders.length > 0 && (
                <div>
                  <p className={cn("mb-1.5 font-medium text-muted-foreground", LABEL)}>
                    Recommended lab / diagnostic tests
                  </p>
                  <ul className="space-y-1.5">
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
                      <li key={i} className="rounded-xl border border-border bg-[#F6FAFB] px-3.5 py-2">
                        <span className="font-semibold">{o.instruction}</span>
                        {(o.dose || o.route || o.postDoseObsMin) && (
                          <span className="text-muted-foreground">
                            {" "}
                            ·{" "}
                            {[o.dose, o.route, o.postDoseObsMin ? `${o.postDoseObsMin} min observation` : null]
                              .filter(Boolean)
                              .join(" · ")}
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

        {/* Advice, Follow-Up & Highlighted Red-Flag Return Precautions */}
        <ReportSection title="Advice, follow-up & return precautions">
          <div className="report-avoid space-y-3">
            {report.advice?.length ? (
              <ul className="space-y-1.5">
                {report.advice.map((a, i) => (
                  <li key={i} className="flex gap-2.5 leading-relaxed">
                    <span className="mt-[0.55em] size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                    <span>{a}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            {report.followUp && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#147A74]/30 bg-[#E6F4F3]/75 px-4 py-3 text-[#014C5E]">
                <CalendarCheck className="mt-0.5 size-4 shrink-0 text-[#014C5E]" aria-hidden />
                <div>
                  <p className="text-xs font-bold tracking-wide uppercase">Next Follow-Up</p>
                  <p className="mt-0.5 font-medium text-ink">{report.followUp}</p>
                </div>
              </div>
            )}

            <ReturnPrecautionsBox />
          </div>
        </ReportSection>

        {/* Immutable Addenda History (when v2+ exists — calm Seal ID, no raw hex clutter) */}
        {addenda.length > 0 && (
          <ReportSection title="Signed clinical addenda">
            <div className="space-y-2.5">
              {addenda.map((a) => (
                <div key={a.id} className="rounded-xl border border-primary/25 bg-[#F6FAFB] p-3.5">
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
                    <p className="mt-1 font-mono text-caption text-muted-foreground">
                      Seal ID: {formatSealId(a.contentSha256)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </ReportSection>
        )}

        {/* Signature & RMP Credentials (MBBS alone supported cleanly) */}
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

        {/* Quiet Cryptographic Seal Footer with Expandable Authenticity Disclosure (#5/#6) */}
        <QuietSealFooter
          sha256={sha256}
          version={versionNum}
          legalNote={`Services: ${booking.serviceCodes
            .map((c, i) => (i ? lowerFirst(testName(c)) : testName(c)))
            .join(", ")}. Readings were recorded at home by a Nivar registered nurse and reviewed by the Registered Medical Practitioner named above.`}
        />
      </div>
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
