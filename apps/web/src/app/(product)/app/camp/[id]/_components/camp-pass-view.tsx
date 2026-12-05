"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Copy,
  Download,
  Droplet,
  ExternalLink,
  FileHeart,
  FileText,
  FlaskConical,
  Gauge,
  HeartPulse,
  LoaderCircle,
  MapPin,
  ReceiptText,
  Ruler,
  Scale,
  Share2,
  Sparkles,
  Stethoscope,
  Tag,
  TestTubeDiagonal,
  Wind,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { VerifiedRecordPill } from "@/components/doctor/prescription-blocks";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trackCampPassViewed, trackCampReportViewed } from "@/lib/analytics";
import { API_BASE, ApiError, api, errorMessage, tokenStore } from "@/lib/api";
import {
  CAMP_BMI_LABELS,
  CAMP_PAYMENT_METHOD_LABELS,
  CAMP_PRESCRIPTION_STAGE_LABELS,
  CAMP_STATUS_LABELS,
  campStatusRank,
  computeBmiAndCategory,
  findOverlappingCatalogTestCodes,
  formatCampQrPayload,
  type CampCatalogItemDto,
  type CampEcgUploadDto,
  type CampPrescriptionDto,
  type CampRegistrationStatus,
  type CampSlotDto,
  type CampVitalsDto,
  type PatientCampRegistrationDto,
} from "@/lib/camp-types";
import {
  SUGAR_TYPE_LABEL,
  formatDateTime,
  formatINR,
  formatTime,
} from "@/lib/format";
import { formatSealId } from "@/lib/pdf-report";
import { generateQrDataUri } from "@/lib/qr";
import {
  CAMP_RECEIPT_ANCHOR,
  campReceiptApiPath,
  campReceiptFilename,
  campReceiptNumber,
  isCampReceiptAvailable,
} from "@/lib/receipt-pdf";
import { dosePattern, isSos, medicineInstruction, parseDoseSlots } from "@/lib/rx-dosing";
import type { PrescriptionItem } from "@/lib/types";
import { useSocketEvent } from "@/lib/socket";
import { getSupabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { istParts } from "@/server/time";
import { ErrorState, GENDER_LABEL, HelpCard, SectionTitle, Surface } from "@/app/(product)/app/_components/shared";

interface PassApiPayload {
  registration: PatientCampRegistrationDto;
  slots: CampSlotDto[] | null;
  availableCatalogItems?: CampCatalogItemDto[];
  freeCbcAvailable?: boolean;
}

function isRescheduleSlotPast(slot: CampSlotDto, dateTbd: boolean): boolean {
  if (dateTbd || !slot.slotDate) return false;
  const now = istParts();
  if (slot.slotDate < now.date) return true;
  if (slot.slotDate > now.date) return false;
  const [hRaw, mRaw] = (slot.endTime || "0:0").split(":");
  const endMin = Number(hRaw) * 60 + Number(mRaw || 0);
  return Number.isFinite(endMin) && endMin > 0 && endMin <= now.minutes;
}

function formatCampDateIst(iso: string | null | undefined): string {
  const clean = (iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return "";
  const d = new Date(`${clean}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return clean;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

function downloadCampIcs(reg: PatientCampRegistrationDto) {
  const datePart = (reg.bookedSlot?.slotDate || reg.campDate || "").slice(0, 10).replace(/-/g, "");
  if (datePart.length !== 8) return;
  const startRaw = (reg.bookedSlot?.startTime || "07:00").replace(/:/g, "").slice(0, 4).padEnd(4, "0");
  const endRaw = (reg.bookedSlot?.endTime || "07:30").replace(/:/g, "").slice(0, 4).padEnd(4, "0");
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nivar Health//Society Health Camp//EN",
    "BEGIN:VEVENT",
    `UID:${reg.bookingCode}@nivarhealth.com`,
    `DTSTART;TZID=Asia/Kolkata:${datePart}T${startRaw}00`,
    `DTEND;TZID=Asia/Kolkata:${datePart}T${endRaw}00`,
    `SUMMARY:Nivar Health Camp · ${reg.societyName} (${reg.bookingCode})`,
    `LOCATION:${reg.venue}`,
    `DESCRIPTION:Booking ID: ${reg.bookingCode}\\nCustomer ID: ${reg.customerCode}\\nShow your Digital Camp Pass QR at the Nivar canopy desk.`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Nivar-Camp-${reg.bookingCode}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

async function downloadAuthenticatedCampFile(apiPath: string, filename: string, openInline = false) {
  let token = tokenStore.get();
  try {
    const { data } = await getSupabase().auth.getSession();
    if (data.session?.access_token) token = data.session.access_token;
  } catch {
    // Fallback to cached token
  }
  const res = await fetch(`${API_BASE}${apiPath}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Couldn't load your document right now.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (openInline) {
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function downloadAuthenticatedCampPdf(registrationId: string, filename: string) {
  await downloadAuthenticatedCampFile(
    `/camp/registrations/${encodeURIComponent(registrationId)}/report?download=1`,
    filename,
    false,
  );
}

function riskBadgeStyle(bucket: string | null | undefined): { label: string; className: string } | null {
  if (!bucket) return null;
  switch (bucket) {
    case "normal":
      return { label: "Normal", className: "bg-success-bg text-success" };
    case "underweight":
      return { label: "Underweight", className: "bg-warning-bg text-warning-ink" };
    case "overweight":
      return { label: "Overweight", className: "bg-warning-bg text-warning-ink" };
    case "obese":
      return { label: "Obese", className: "bg-danger-bg text-danger" };
    case "elevated":
    case "prediabetic":
    case "borderline":
    case "stage1":
      return {
        label: bucket === "prediabetic" ? "Borderline" : bucket === "stage1" ? "Stage 1" : bucket.charAt(0).toUpperCase() + bucket.slice(1),
        className: "bg-warning-bg text-warning-ink",
      };
    case "stage2":
    case "diabetic_range":
    case "crisis":
    case "critical":
    case "hypoxic":
    case "low":
      return {
        label: bucket === "diabetic_range" ? "High" : bucket === "stage2" ? "Stage 2" : bucket.charAt(0).toUpperCase() + bucket.slice(1),
        className: "bg-danger-bg text-danger",
      };
    default:
      return null;
  }
}

export function CampVitalsGrid({ vitals }: { vitals: CampVitalsDto }) {
  const bmiSummary =
    vitals.bmi != null && vitals.bmiRiskBucket
      ? { bmi: vitals.bmi, bucket: vitals.bmiRiskBucket, label: CAMP_BMI_LABELS[vitals.bmiRiskBucket] }
      : computeBmiAndCategory(vitals.weightKg, vitals.heightCm);

  const tiles = [
    vitals.bpSystolic != null && vitals.bpDiastolic != null
      ? {
          key: "bp",
          label: "Blood Pressure",
          value: `${vitals.bpSystolic}/${vitals.bpDiastolic}`,
          unit: "mmHg",
          icon: Gauge,
          badge: riskBadgeStyle(vitals.bpRiskBucket),
          sub: "Normal <120/80",
        }
      : null,
    vitals.spo2 != null
      ? {
          key: "spo2",
          label: "Oxygen (SpO₂)",
          value: `${vitals.spo2}`,
          unit: "%",
          icon: Wind,
          badge: riskBadgeStyle(vitals.spo2RiskBucket),
          sub: "Normal 95–100%",
        }
      : null,
    vitals.sugarMgDl != null
      ? {
          key: "sugar",
          label: "Instant Blood Sugar",
          value: `${vitals.sugarMgDl}`,
          unit: "mg/dL",
          icon: Droplet,
          badge: riskBadgeStyle(vitals.sugarRiskBucket),
          sub: vitals.sugarType ? SUGAR_TYPE_LABEL[vitals.sugarType] : "Glucometer",
        }
      : null,
    vitals.weightKg != null
      ? {
          key: "weight",
          label: "Weight",
          value: `${vitals.weightKg}`,
          unit: "kg",
          icon: Scale,
          badge: null,
          sub: "Calibrated scale",
        }
      : null,
    vitals.heightCm != null
      ? {
          key: "height",
          label: "Height",
          value: `${vitals.heightCm}`,
          unit: "cm",
          icon: Ruler,
          badge: null,
          sub: "Stadiometer",
        }
      : null,
    bmiSummary
      ? {
          key: "bmi",
          label: "BMI (South Asian)",
          value: bmiSummary.bmi.toFixed(1),
          unit: "kg/m²",
          icon: Activity,
          badge: riskBadgeStyle(bmiSummary.bucket),
          sub: "Normal 18.5–22.9",
        }
      : null,
    vitals.heartRateBpm != null
      ? {
          key: "hr",
          label: "Pulse Rate",
          value: `${vitals.heartRateBpm}`,
          unit: "bpm",
          icon: HeartPulse,
          badge: null,
          sub: "Normal 60–100 bpm",
        }
      : null,
    vitals.temperatureF != null
      ? {
          key: "temp",
          label: "Temperature",
          value: `${vitals.temperatureF}`,
          unit: "°F",
          icon: Activity,
          badge: null,
          sub: "Normal 97–99 °F",
        }
      : null,
  ].filter((t): t is NonNullable<typeof t> => t !== null);

  if (tiles.length === 0) return null;

  return (
    <section aria-label="Camp vitals summary">
      <SectionTitle
        action={
          <span className="tabular text-xs text-muted-foreground">
            Recorded {formatTime(vitals.recordedAt)}
          </span>
        }
      >
        Your Free Vitals Summary
      </SectionTitle>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {tiles.map((t) => {
          const Icon = t.icon;
          return (
            <div key={t.key} className="flex flex-col rounded-2xl border border-border bg-card p-3.5">
              <p className="flex items-center gap-1.5 text-xs font-medium text-foreground-2">
                <Icon className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{t.label}</span>
              </p>
              <p className="mt-2.5 flex items-baseline gap-1">
                <span className="tabular font-display text-2xl leading-none font-semibold text-foreground">
                  {t.value}
                </span>
                <span className="text-xs text-muted-foreground">{t.unit}</span>
              </p>
              {t.badge && (
                <span
                  className={cn(
                    "mt-2 inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    t.badge.className,
                  )}
                >
                  {t.badge.label}
                </span>
              )}
              <p className="mt-1.5 text-[11px] text-muted-foreground">{t.sub}</p>
            </div>
          );
        })}
      </div>
      {vitals.nurseNotes && (
        <p className="mt-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs text-foreground-2">
          <strong className="font-semibold text-foreground">Nurse note:</strong> {vitals.nurseNotes}
        </p>
      )}
    </section>
  );
}

/**
 * Patient-facing medicine list in the shared dosing language: a "1-0-0-1" / "SOS" pill plus one plain line
 * ("1 tab · Morning and night · After food · 5 days"), so codes like OD/BD/TDS or route "PO" never show.
 */
function PatientMedicineList({ items }: { items: PrescriptionItem[] }) {
  return (
    <ol className="flex flex-col gap-2">
      {items.map((med, idx) => {
        const hasPattern = isSos(med.frequency) || parseDoseSlots(med.frequency) !== null;
        const instruction = medicineInstruction(med);
        return (
          <li
            key={`${med.medicine}-${idx}`}
            className="rounded-xl border border-border bg-white px-3 py-2.5 text-xs shadow-2xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-bold tracking-[0.01em] text-ink">
                  <span className="mr-1 font-mono text-muted-foreground">{idx + 1}.</span>
                  {med.medicine.toUpperCase()}
                </p>
                {med.genericName && <p className="mt-0.5 text-[11px] text-muted-foreground">{med.genericName}</p>}
              </div>
              {hasPattern && (
                <span
                  className="shrink-0 rounded-md border border-[#147A74]/35 bg-[#E6F4F3] px-2 py-0.5 font-mono text-[11px] font-bold text-[#014C5E] tabular-nums"
                  title="Morning - Afternoon - Evening - Night"
                >
                  {dosePattern(med.frequency)}
                </span>
              )}
            </div>
            {instruction && <p className="mt-1.5 text-[12px] leading-snug text-foreground-2">{instruction}</p>}
            {med.notes && <p className="mt-1 text-[11px] leading-snug text-muted-foreground">Note: {med.notes}</p>}
          </li>
        );
      })}
    </ol>
  );
}

export function CampPrescriptionsSection({
  registrationId,
  bookingCode,
  prescriptions,
}: {
  registrationId: string;
  bookingCode: string;
  prescriptions: CampPrescriptionDto[];
}) {
  const [busyRxId, setBusyRxId] = useState<string | null>(null);

  if (!prescriptions.length) return null;

  const handleDownloadRx = async (rx: CampPrescriptionDto) => {
    setBusyRxId(rx.id);
    try {
      await downloadAuthenticatedCampFile(
        `/camp/registrations/${encodeURIComponent(registrationId)}/prescriptions/${encodeURIComponent(rx.id)}/pdf?download=1`,
        `Nivar-Prescription-${bookingCode}-Rx${rx.version}.pdf`,
        false,
      );
    } catch (err) {
      toast.error("Couldn't download prescription PDF", { description: errorMessage(err) });
    } finally {
      setBusyRxId(null);
    }
  };

  return (
    <section aria-label="Doctor digital prescriptions" className="space-y-3">
      <SectionTitle
        action={
          <span className="text-xs font-medium text-muted-foreground">
            {prescriptions.length} {prescriptions.length === 1 ? "prescription" : "prescriptions"}
          </span>
        }
      >
        Doctor Prescriptions
      </SectionTitle>

      <div className="space-y-3">
        {prescriptions.map((rx) => (
          <Surface key={rx.id} className="space-y-3.5 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-border/70 pb-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-[#014C5E] px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                    Rx #{rx.version}
                  </span>
                  <span className="rounded-full bg-aqua px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                    {CAMP_PRESCRIPTION_STAGE_LABELS[rx.rxStage]}
                  </span>
                  <VerifiedRecordPill version={rx.version} doctorName={rx.doctorName} />
                </div>
                <p className="text-sm font-semibold text-foreground">
                  {rx.diagnosisText}
                </p>
                {rx.doctorQualification && (
                  <p className="text-[11px] text-muted-foreground">
                    {rx.doctorName} · {rx.doctorQualification}
                    {rx.doctorRegNo ? ` · Reg: ${rx.doctorRegNo}` : ""}
                  </p>
                )}
              </div>

              {rx.pdfDownloadUrl && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyRxId === rx.id}
                  onClick={() => void handleDownloadRx(rx)}
                  className="h-9 rounded-full px-3.5 text-xs font-semibold"
                >
                  {busyRxId === rx.id ? (
                    <LoaderCircle className="mr-1.5 size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Download className="mr-1.5 size-3.5" aria-hidden />
                  )}
                  Download Rx PDF
                </Button>
              )}
            </div>

            {rx.medications.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold text-foreground">Prescribed Medicines</p>
                <PatientMedicineList items={rx.medications} />
              </div>
            )}

            {rx.recommendedTests.length > 0 && (
              <div className="rounded-xl border border-primary/20 bg-aqua/35 p-3">
                <p className="text-xs font-semibold text-ink">Recommended Diagnostic Tests</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {rx.recommendedTests.map((t) => (
                    <span
                      key={t}
                      className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-ink ring-1 ring-primary/20"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {rx.advice.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-foreground">Doctor&apos;s Advice</p>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-relaxed text-foreground-2">
                  {rx.advice.map((tip, i) => (
                    <li key={i}>{tip}</li>
                  ))}
                </ul>
              </div>
            )}

            {rx.notesForPatient && (
              <p className="rounded-xl bg-muted/45 px-3 py-2 text-xs leading-relaxed text-foreground-2">
                {rx.notesForPatient}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
              <span>
                {rx.followUpText
                  ? `Follow-up: ${rx.followUpText}`
                  : rx.signedAt
                    ? `Signed ${formatDateTime(rx.signedAt)}`
                    : "Verified Nivar Prescription"}
              </span>
              <span className="font-mono">Seal {formatSealId(rx.contentSha256)}</span>
            </div>
          </Surface>
        ))}
      </div>
    </section>
  );
}

export function CampEcgSection({
  registrationId,
  ecg,
}: {
  registrationId: string;
  ecg: CampEcgUploadDto;
}) {
  const [busyMode, setBusyMode] = useState<"view" | "download" | null>(null);

  const handleOpen = async (mode: "view" | "download") => {
    setBusyMode(mode);
    try {
      await downloadAuthenticatedCampFile(
        `/camp/registrations/${encodeURIComponent(registrationId)}/ecg${mode === "download" ? "?download=1" : ""}`,
        ecg.displayFilename,
        mode === "view",
      );
    } catch (err) {
      toast.error("Couldn't open ECG report", { description: errorMessage(err) });
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <section aria-label="12-Lead Smart ECG Report">
      <SectionTitle
        action={
          <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-[11px] font-semibold text-success">
            v{ecg.version} Ready
          </span>
        }
      >
        Your 12-Lead Smart ECG
      </SectionTitle>
      <Surface className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-600 ring-1 ring-rose-200/80">
            <HeartPulse className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-small font-semibold text-foreground">{ecg.displayFilename}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {ecg.heartRateBpm ? `Heart Rate ${ecg.heartRateBpm} bpm · ` : ""}
              {ecg.rhythmNote || "Uploaded by Nivar Care Team"}
              {" · "}
              {formatDateTime(ecg.uploadedAt)}
            </p>
            {ecg.adminNotes && (
              <p className="mt-1 text-xs text-foreground-2">{ecg.adminNotes}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busyMode !== null}
            onClick={() => void handleOpen("view")}
            className="h-9 rounded-full px-3.5 text-xs font-semibold"
          >
            {busyMode === "view" ? (
              <LoaderCircle className="mr-1.5 size-3.5 animate-spin" aria-hidden />
            ) : (
              <ExternalLink className="mr-1.5 size-3.5" aria-hidden />
            )}
            View ECG
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busyMode !== null}
            onClick={() => void handleOpen("download")}
            className="h-9 rounded-full px-3.5 text-xs font-semibold"
          >
            {busyMode === "download" ? (
              <LoaderCircle className="mr-1.5 size-3.5 animate-spin" aria-hidden />
            ) : (
              <Download className="mr-1.5 size-3.5" aria-hidden />
            )}
            Download ECG
          </Button>
        </div>
      </Surface>
    </section>
  );
}

export function CampPassView({ id }: { id: string }) {
  const [registration, setRegistration] = useState<PatientCampRegistrationDto | null>(null);
  const [slots, setSlots] = useState<CampSlotDto[]>([]);
  const [availableCatalogItems, setAvailableCatalogItems] = useState<CampCatalogItemDto[]>([]);
  const [freeCbcAvailable, setFreeCbcAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [passNonce, setPassNonce] = useState(0);

  const [showReschedule, setShowReschedule] = useState(false);
  const [rescheduleSlotId, setRescheduleSlotId] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState(false);

  const [showAddItems, setShowAddItems] = useState(false);
  const [addItemsTab, setAddItemsTab] = useState<"packages" | "tests">("packages");
  const [pendingAddIds, setPendingAddIds] = useState<string[]>([]);
  const [addingItems, setAddingItems] = useState(false);
  const [claimingFreeCbc, setClaimingFreeCbc] = useState(false);
  const [addingFreeEcg, setAddingFreeEcg] = useState(false);

  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingReceipt, setDownloadingReceipt] = useState(false);

  const trackedRef = useRef<string | null>(null);
  const receiptScrolledRef = useRef(false);

  // Receipt email / "Payment received" notification link to `/app/camp/:id#receipt`. The pass renders after
  // its data loads, so the browser's own hash jump misses it: scroll once the section is on screen.
  useEffect(() => {
    if (loading || !registration || receiptScrolledRef.current) return;
    if (window.location.hash !== `#${CAMP_RECEIPT_ANCHOR}`) return;
    const el = document.getElementById(CAMP_RECEIPT_ANCHOR);
    if (!el) return;
    receiptScrolledRef.current = true;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  }, [loading, registration]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<PassApiPayload>(`/camp/registrations/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((res) => {
        setRegistration(res.registration);
        setSlots(res.slots ?? []);
        setAvailableCatalogItems(res.availableCatalogItems ?? []);
        setFreeCbcAvailable(Boolean(res.freeCbcAvailable));
        setError(null);
        setErrorStatus(null);
        const key = `${res.registration.campSlug}:${res.registration.status}`;
        if (trackedRef.current !== key) {
          trackedRef.current = key;
          trackCampPassViewed({ campSlug: res.registration.campSlug, status: res.registration.status });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorStatus(err instanceof ApiError ? err.status : null);
        setError(errorMessage(err, "Couldn't load your Digital Camp Pass."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, passNonce]);

  const refreshPass = (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setPassNonce((n) => n + 1);
  };

  // Live updates when camp desk updates status, vitals, blood draw, lab dispatch, or uploads report
  useSocketEvent<{ registrationId?: string }>("camp:updated", (payload) => {
    if (!payload?.registrationId || payload.registrationId === id) {
      setPassNonce((n) => n + 1);
    }
  });

  // Catch up when returning from background tab on mobile
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setPassNonce((n) => n + 1);
    };
    const onOnline = () => setPassNonce((n) => n + 1);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const qrUri = useMemo(() => {
    if (!registration) return "";
    const payload =
      registration.qrPayload || formatCampQrPayload(registration.bookingCode, registration.passCodeShort);
    return generateQrDataUri(payload, { size: 220, darkColor: "#013A48", lightColor: "#FFFFFF" });
  }, [registration]);

  const handleReschedule = async () => {
    if (!registration || !rescheduleSlotId || rescheduling) return;
    setRescheduling(true);
    try {
      const res = await api.patch<{ registration: PatientCampRegistrationDto }>(
        `/camp/registrations/${encodeURIComponent(registration.id)}`,
        { action: "reschedule", slotId: rescheduleSlotId },
      );
      setRegistration(res.registration);
      setShowReschedule(false);
      setRescheduleSlotId(null);
      toast.success("Slot updated", {
        description: res.registration.bookedSlot ? `New slot: ${res.registration.bookedSlot.label} IST` : undefined,
      });
    } catch (err) {
      toast.error("Couldn't change slot", { description: errorMessage(err) });
      refreshPass(false);
    } finally {
      setRescheduling(false);
    }
  };

  const handleCancel = async () => {
    if (!registration || cancelling) return;
    setCancelling(true);
    try {
      const res = await api.patch<{ registration: PatientCampRegistrationDto }>(
        `/camp/registrations/${encodeURIComponent(registration.id)}`,
        { action: "cancel", reason: "Cancelled by resident" },
      );
      setRegistration(res.registration);
      setConfirmCancel(false);
      toast.success("Camp registration cancelled");
    } catch (err) {
      toast.error("Couldn't cancel registration", { description: errorMessage(err) });
    } finally {
      setCancelling(false);
    }
  };

  const existingCatalogIds = useMemo(
    () => new Set((registration?.items ?? []).map((item) => item.catalogItemId)),
    [registration?.items],
  );

  const addOnPackages = useMemo(
    () => availableCatalogItems.filter((item) => item.itemType === "subsidized_package" && item.isActive),
    [availableCatalogItems],
  );

  const addOnTests = useMemo(
    () => availableCatalogItems.filter((item) => item.itemType === "subsidized_test" && item.isActive),
    [availableCatalogItems],
  );

  const freeEcgAddOn = useMemo(
    () => availableCatalogItems.find((item) => item.code === "FREE_ECG" && item.isActive) ?? null,
    [availableCatalogItems],
  );

  const addOnOverlapsByCode = useMemo(() => {
    const combinedIds = [...existingCatalogIds, ...pendingAddIds];
    return findOverlappingCatalogTestCodes(combinedIds, availableCatalogItems);
  }, [existingCatalogIds, pendingAddIds, availableCatalogItems]);

  const pendingAddTotal = useMemo(() => {
    const selectedSet = new Set(pendingAddIds);
    return availableCatalogItems
      .filter((item) => selectedSet.has(item.id))
      .reduce((sum, item) => sum + item.campPrice, 0);
  }, [availableCatalogItems, pendingAddIds]);

  const togglePendingAddItem = (item: CampCatalogItemDto) => {
    if (existingCatalogIds.has(item.id)) return;
    if (item.itemType === "subsidized_test" && addOnOverlapsByCode[item.code]) return;

    const already = pendingAddIds.includes(item.id);
    if (already) {
      setPendingAddIds((cur) => cur.filter((x) => x !== item.id));
      return;
    }

    const nextIds = [...pendingAddIds, item.id];
    if (item.itemType === "subsidized_package") {
      const nextOverlaps = findOverlappingCatalogTestCodes([...existingCatalogIds, ...nextIds], availableCatalogItems);
      const overlappingCodes = new Set(Object.keys(nextOverlaps));
      const catalogById = new Map(availableCatalogItems.map((c) => [c.id, c]));
      const cleaned = nextIds.filter((x) => {
        const entry = catalogById.get(x);
        return !(entry && entry.itemType === "subsidized_test" && overlappingCodes.has(entry.code));
      });
      setPendingAddIds(cleaned);
    } else {
      setPendingAddIds(nextIds);
    }
  };

  const handleSaveAddedItems = async () => {
    if (!registration || pendingAddIds.length === 0 || addingItems) return;
    setAddingItems(true);
    try {
      const res = await api.post<{ registration: PatientCampRegistrationDto }>(
        `/camp/registrations/${encodeURIComponent(registration.id)}/items`,
        { catalogItemIds: pendingAddIds },
      );
      setRegistration(res.registration);
      setPendingAddIds([]);
      setShowAddItems(false);
      toast.success("Tests added to your Camp Pass!", {
        description: "₹0 online — pay at the Nivar camp desk via UPI / Cash.",
      });
    } catch (err) {
      toast.error("Couldn't add tests", { description: errorMessage(err) });
      refreshPass(false);
    } finally {
      setAddingItems(false);
    }
  };

  const handleClaimFreeCbc = async () => {
    if (!registration || claimingFreeCbc) return;
    setClaimingFreeCbc(true);
    try {
      const res = await api.post<{ registration: PatientCampRegistrationDto }>(
        `/camp/registrations/${encodeURIComponent(registration.id)}/items`,
        { claimFreeCbc: true },
      );
      setRegistration(res.registration);
      setFreeCbcAvailable(false);
      toast.success("Complimentary CBC added to your Camp Pass!", {
        description: "Show your QR pass at the camp desk for your free blood draw.",
      });
    } catch (err) {
      toast.error("Couldn't add complimentary CBC", { description: errorMessage(err) });
      refreshPass(false);
    } finally {
      setClaimingFreeCbc(false);
    }
  };

  const handleAddFreeEcg = async () => {
    if (!registration || !freeEcgAddOn || addingFreeEcg) return;
    setAddingFreeEcg(true);
    try {
      const res = await api.post<{ registration: PatientCampRegistrationDto }>(
        `/camp/registrations/${encodeURIComponent(registration.id)}/items`,
        { catalogItemIds: [freeEcgAddOn.id] },
      );
      setRegistration(res.registration);
      toast.success("Free ECG (Worth ₹399) added to your Camp Pass!", {
        description: "Show your QR pass at the Nivar canopy for your on-site Smart ECG.",
      });
    } catch (err) {
      toast.error("Couldn't add Free ECG", { description: errorMessage(err) });
      refreshPass(false);
    } finally {
      setAddingFreeEcg(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!registration?.latestReport || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadAuthenticatedCampPdf(registration.id, registration.latestReport.displayFilename);
      trackCampReportViewed({ campSlug: registration.campSlug, action: "download" });
    } catch (err) {
      toast.error("Couldn't download report", { description: errorMessage(err) });
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadReceipt = async () => {
    if (!registration || downloadingReceipt) return;
    setDownloadingReceipt(true);
    try {
      await downloadAuthenticatedCampFile(
        campReceiptApiPath(registration.id),
        campReceiptFilename(registration.bookingCode),
        false,
      );
    } catch (err) {
      toast.error("Couldn't download receipt", { description: errorMessage(err) });
    } finally {
      setDownloadingReceipt(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-36 rounded-full" />
        <Skeleton className="h-72 rounded-3xl" />
        <Skeleton className="h-44 rounded-2xl" />
      </div>
    );
  }

  if (!registration) {
    const gone = errorStatus === 404 || errorStatus === 403;
    return (
      <div className="space-y-4">
        <ErrorState
          title={errorStatus === 404 ? "Camp pass not found" : "Couldn't load your camp pass"}
          message={gone ? "Check the link or open your passes from My Bookings." : error}
          onRetry={gone ? undefined : () => refreshPass(true)}
        />
        <Link
          href="/app/bookings"
          className={cn(buttonVariants({ variant: "outline" }), "h-11 w-full rounded-full text-sm font-semibold")}
        >
          Back to My Bookings
        </Link>
      </div>
    );
  }

  const rank = campStatusRank(registration.status);
  const isCancelled = registration.status === "cancelled";
  const isNoShow = registration.status === "no_show";
  const hasReport = Boolean(registration.latestReport);
  const showConsultStep =
    registration.wantsPreTestDoctorConsult || Boolean(registration.consultCompletedAt) || Boolean(registration.consultation);

  const journeySteps: Array<{
    key: CampRegistrationStatus;
    label: string;
    at: string | null;
    desc: string;
  }> = [
    {
      key: "confirmed",
      label: "Confirmed",
      at: registration.createdAt,
      desc: registration.bookedSlot ? `Reserved for ${registration.bookedSlot.label} IST` : "Camp pass confirmed",
    },
    {
      key: "checked_in",
      label: "Checked In",
      at: registration.actualCheckinAt,
      desc: "Verified at the Nivar canopy desk",
    },
    {
      key: "vitals_done",
      label: "Free 5-Parameter Vitals",
      at: registration.vitalsRecordedAt,
      desc: "BP, SpO₂, instant blood sugar, weight & height + BMI saved",
    },
    ...(showConsultStep
      ? [
          {
            key: "doctor_consulted" as CampRegistrationStatus,
            label: "Doctor Consulted",
            at: registration.consultCompletedAt,
            desc: "Free KMC Nivar doctor consultation",
          },
        ]
      : []),
    ...(!registration.isVitalsOnly
      ? [
          {
            key: "blood_drawn" as CampRegistrationStatus,
            label: "Blood Drawn",
            at: registration.bloodDrawnAt,
            desc: "Sterile sample collected by KSNC registered nurse",
          },
          {
            key: "samples_in_lab" as CampRegistrationStatus,
            label: "Samples Taken to Lab",
            at: registration.labDispatchedAt,
            desc: "Processing at our NABL-accredited partner lab",
          },
          {
            key: "report_ready" as CampRegistrationStatus,
            label: "Report Ready",
            at: registration.reportUploadedAt,
            desc: "Digital report ready on WhatsApp & right here",
          },
        ]
      : []),
  ];

  const shareText = `Nivar Health Camp Pass (${registration.societyName})\nBooking ID: ${registration.bookingCode}\nCustomer ID: ${registration.customerCode}${
    registration.bookedSlot ? `\nSlot: ${registration.bookedSlot.label} IST` : ""
  }\nVenue: ${registration.venue}`;

  const canModifySlot = registration.status === "confirmed";
  const canAddTests = ["confirmed", "checked_in", "vitals_done", "doctor_consulted"].includes(registration.status);
  const canClaimFreeCbc = canAddTests && !registration.freeCbcGranted && freeCbcAvailable;
  const canOpenAddPicker = canAddTests && (availableCatalogItems.length > 0 || canClaimFreeCbc);
  const canCancel = canAddTests;
  const hasPriceOverride =
    registration.priceOverrideAmount !== null ||
    (registration.originalTotalAmount > 0 && registration.originalTotalAmount !== registration.totalAmount);
  const receiptReady = isCampReceiptAvailable(registration);
  const receiptPending =
    !receiptReady && registration.paymentStatus === "paid" && registration.paidAmount > 0 && !registration.bankReceivedVerified;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <Link
          href="/app/bookings"
          className="-ml-2 inline-flex h-10 items-center gap-1 rounded-full pr-3 pl-2 text-small font-medium text-foreground-2 hover:bg-muted hover:text-foreground focus-ring"
        >
          <ChevronLeft className="size-4" aria-hidden />
          My Bookings
        </Link>
        <span className="text-xs font-semibold text-primary">Society Health Camp Pass</span>
      </div>

      {/* LIFECYCLE NOTIFICATION BANNERS (PATIENT-SAFE MESSAGING) */}
      {registration.status === "blood_drawn" && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-success/35 bg-success-bg p-4 text-sm text-foreground"
        >
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
          <div>
            <p className="font-semibold text-success">Blood draw successful!</p>
            <p className="mt-0.5 text-foreground-2">
              Your report will be sent on WhatsApp and will also appear right here in your Nivar account within 12–24
              hours.
            </p>
          </div>
        </div>
      )}

      {registration.status === "samples_in_lab" && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-primary/30 bg-aqua/75 p-4 text-sm text-foreground"
        >
          <FlaskConical className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
          <div>
            <p className="font-semibold text-ink">Samples taken to lab</p>
            <p className="mt-0.5 text-ink-2">
              Your samples have been taken to our NABL-accredited partner lab for processing. We&apos;ll notify you on
              WhatsApp, email, and right here as soon as your report is ready.
            </p>
          </div>
        </div>
      )}

      {(registration.status === "report_ready" || (registration.status === "completed" && hasReport)) &&
        registration.latestReport && (
          <div className="rounded-3xl border border-primary/30 bg-primary p-5 text-white shadow-soft">
            <div className="flex items-start gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white/15 text-trace">
                <FileHeart className="size-6" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-white">Your diagnostic report is ready!</p>
                <p className="mt-0.5 text-sm text-on-pine">
                  View your NABL-accredited lab report right here or download a copy anytime.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <Link
                href={`/app/camp/${registration.id}/report`}
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-marigold px-5 text-sm font-semibold text-ink hover:bg-marigold-hover focus-ring"
              >
                <FileHeart className="size-4" aria-hidden />
                View Report in App
                <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Button
                type="button"
                variant="outline"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadPdf()}
                className="h-11 rounded-full border-white/25 bg-white/10 px-5 text-sm font-semibold text-white hover:bg-white/20 hover:text-white"
              >
                {downloadingPdf ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="size-4" aria-hidden />
                )}
                Download PDF
              </Button>
            </div>
          </div>
        )}

      {/* DIGITAL CAMP PASS CARD (WITH QR, BOOKING ID & CUSTOMER ID) */}
      <section className="theme-pine overflow-hidden rounded-[1.75rem] bg-[linear-gradient(145deg,#014C5E_0%,#0B6E75_55%,#012B36_100%)] p-5 text-white shadow-soft sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-mint-glow ring-1 ring-white/15">
            {isCancelled ? (
              <XCircle className="size-3.5 text-amber-on-dark" aria-hidden />
            ) : (
              <span className="live-dot size-2! text-trace" aria-hidden />
            )}
            {CAMP_STATUS_LABELS[registration.status]}
          </span>
          <span className="text-xs font-semibold text-on-pine-2">{registration.societyName}</span>
        </div>

        <div className="mt-5 flex flex-col items-center gap-5 sm:flex-row sm:items-start">
          {/* Offline-ready SVG QR Code */}
          {!isCancelled && (
            <div className="shrink-0 rounded-2xl bg-white p-3 shadow-soft">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrUri}
                alt={`Digital Camp Pass QR for ${registration.bookingCode}`}
                width={152}
                height={152}
                className="size-36 rounded-md sm:size-40"
              />
              <p className="mt-1.5 text-center font-mono text-[11px] font-bold tracking-widest text-ink">
                {registration.passCodeShort}
              </p>
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
            <div>
              <h1 className="font-display text-2xl leading-tight font-semibold text-white">
                {registration.patientName}
              </h1>
              <p className="mt-0.5 text-sm text-on-pine">
                {registration.towerBlock ? `${registration.towerBlock}, ` : ""}
                {registration.flatNumber ? `Flat ${registration.flatNumber} · ` : ""}
                {registration.patientAge}y{" "}
                {GENDER_LABEL[registration.patientGender] ?? registration.patientGender}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-left">
              <div className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/12">
                <p className="text-[10.5px] font-medium text-on-pine-2 uppercase">Booking ID</p>
                <p className="tabular font-mono text-base font-bold text-white">{registration.bookingCode}</p>
              </div>
              <div className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/12">
                <p className="text-[10.5px] font-medium text-on-pine-2 uppercase">Customer ID</p>
                <p className="tabular font-mono text-base font-bold text-white">{registration.customerCode}</p>
              </div>
            </div>

            <div className="space-y-1 text-sm text-white/95">
              {registration.bookedSlot && (
                <p className="flex items-center justify-center gap-2 font-semibold text-mint-glow sm:justify-start">
                  <Clock className="size-4 shrink-0" aria-hidden />
                  {registration.bookedSlot.label} IST
                </p>
              )}
              <p className="flex items-center justify-center gap-2 text-xs text-on-pine sm:justify-start">
                <CalendarDays className="size-3.5 shrink-0 text-trace" aria-hidden />
                {registration.dateTbd ? "Date announcing soon" : formatCampDateIst(registration.campDate)} ·{" "}
                <MapPin className="size-3.5 shrink-0 text-trace" aria-hidden />
                {registration.venue}
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-1.5 sm:justify-start">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold text-white">
                <Stethoscope className="size-3 text-trace" aria-hidden />
                {registration.wantsPreTestDoctorConsult
                  ? "Pre-Test Doctor Consult Included"
                  : registration.isVitalsOnly
                    ? "Free 5-Parameter Vitals Only"
                    : "Direct Vitals & Blood Draw"}
              </span>
              {registration.freeCbcGranted ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold text-mint-glow">
                  <TestTubeDiagonal className="size-3 text-trace" aria-hidden />
                  Free CBC #{registration.freeCbcQueueNumber ?? "Confirmed"}
                </span>
              ) : registration.isVitalsOnly ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold text-mint-glow">
                  <HeartPulse className="size-3 text-trace" aria-hidden />
                  Vitals &amp; Doctor Check Only
                </span>
              ) : null}
              {registration.items.some((i) => i.code === "FREE_ECG") && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold text-mint-glow">
                  <Activity className="size-3 text-trace" aria-hidden />
                  Free ECG · Afternoon (3–6 PM)
                </span>
              )}
              {registration.items.some((i) => i.code === "CAMP_IV_THERAPY") && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold text-mint-glow">
                  <Droplet className="size-3 text-trace" aria-hidden />
                  IV Care · Afternoon (3–6 PM)
                </span>
              )}
              {registration.items.some((i) => i.code === "CAMP_WOUND_CARE") && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold text-mint-glow">
                  <FileText className="size-3 text-trace" aria-hidden />
                  Wound Care · Afternoon (3–6 PM)
                </span>
              )}
            </div>
          </div>
        </div>

        {registration.items.some((i) =>
          ["FREE_ECG", "CAMP_IV_THERAPY", "CAMP_WOUND_CARE"].includes(i.code),
        ) && (
          <p className="mt-3 rounded-xl bg-amber-400/15 px-3.5 py-2 text-xs leading-relaxed text-amber-100 ring-1 ring-amber-300/30">
            <strong>Afternoon schedule note:</strong> Free ECG, IV Care, and Wound Care take place in the later half of the camp (<strong>3:00 – 6:00 PM</strong>). Morning slots cover vitals &amp; fasting blood tests.
          </p>
        )}

        <p className="mt-4 rounded-xl bg-white/10 px-3.5 py-2.5 text-xs leading-relaxed text-on-pine">
          {registration.statusDescription}
        </p>

        {/* Pass Action Buttons */}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(registration.bookingCode);
              toast.success("Booking ID copied", { description: registration.bookingCode });
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/14 px-3.5 text-xs font-semibold text-white hover:bg-white/22 focus-ring"
          >
            <Copy className="size-3.5" aria-hidden />
            Copy ID
          </button>
          {!registration.dateTbd && !isCancelled && (
            <button
              type="button"
              onClick={() => downloadCampIcs(registration)}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/14 px-3.5 text-xs font-semibold text-white hover:bg-white/22 focus-ring"
            >
              <Download className="size-3.5" aria-hidden />
              Calendar (.ics)
            </button>
          )}
          <a
            href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/14 px-3.5 text-xs font-semibold text-white hover:bg-white/22 focus-ring"
          >
            <Share2 className="size-3.5" aria-hidden />
            Share Pass
          </a>
        </div>
      </section>

      {/* CAMP DOCTOR (IN PERSON AT THE CANOPY) */}
      {!isCancelled && registration.assignedDoctorName && (
        <section aria-label="Your camp doctor">
          <Surface className="flex items-start gap-3 border-emerald-200 bg-emerald-50/55 p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#1E9563] text-white">
              <Stethoscope className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-small font-semibold text-foreground">Your camp doctor</p>
              <p className="mt-0.5 text-xs text-foreground-2">
                Consulting doctor: {registration.assignedDoctorName} · Meets you in person at the Nivar canopy to
                review your vitals, ECG or lab reports and give your digital prescription.
              </p>
            </div>
          </Surface>
        </section>
      )}

      {/* DIGITAL PRESCRIPTIONS (Rx #1, Rx #2+) */}
      {registration.prescriptions && registration.prescriptions.length > 0 && (
        <CampPrescriptionsSection
          registrationId={registration.id}
          bookingCode={registration.bookingCode}
          prescriptions={registration.prescriptions}
        />
      )}

      {/* SEPARATELY UPLOADED 12-LEAD SMART ECG */}
      {registration.latestEcg && (
        <CampEcgSection registrationId={registration.id} ecg={registration.latestEcg} />
      )}

      {/* RECORDED FREE VITALS CARD */}
      {registration.vitals && <CampVitalsGrid vitals={registration.vitals} />}

      {/* DOCTOR CONSULTATION SUMMARY */}
      {registration.consultation && (
        <section aria-label="Doctor consultation notes">
          <SectionTitle>Pre-Test Doctor Consultation</SectionTitle>
          <Surface className="space-y-2.5 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-small font-semibold text-foreground">
                <Stethoscope className="size-4 text-primary" aria-hidden />
                {registration.consultation.doctorName}
              </p>
              <span className="tabular text-xs text-muted-foreground">
                {formatTime(registration.consultation.consultedAt)}
              </span>
            </div>
            {registration.consultation.clinicalSummary && (
              <p className="text-small leading-relaxed text-foreground-2">
                {registration.consultation.clinicalSummary}
              </p>
            )}
            {registration.consultation.fastingGuidanceNote && (
              <p className="rounded-xl bg-aqua/45 px-3 py-2 text-xs text-ink">
                <strong>Guidance:</strong> {registration.consultation.fastingGuidanceNote}
              </p>
            )}
            {registration.consultation.followUpRecommended && (
              <p className="text-xs font-semibold text-primary">
                Follow-up recommended{registration.consultation.followUpNote ? `: ${registration.consultation.followUpNote}` : ""}
              </p>
            )}
          </Surface>
        </section>
      )}

      {/* 6-STAGE LIVE JOURNEY STEPPER */}
      {!isCancelled && !isNoShow && (
        <section aria-label="Camp progress">
          <SectionTitle>Your Camp Journey</SectionTitle>
          <Surface className="p-4 sm:p-5">
            <ol className="space-y-0">
              {journeySteps.map((step, idx) => {
                const stepRank = campStatusRank(step.key);
                const done =
                  rank > stepRank ||
                  (registration.status === "completed") ||
                  (registration.status === "report_ready" && step.key === "report_ready");
                const current = !done && registration.status === step.key;
                const isLast = idx === journeySteps.length - 1;

                return (
                  <li key={step.key} className="relative flex gap-3.5">
                    {!isLast && (
                      <span
                        aria-hidden
                        className={cn(
                          "absolute top-7 bottom-0 left-[13px] w-0.5",
                          done ? "bg-primary" : "bg-border",
                        )}
                      />
                    )}
                    <span
                      className={cn(
                        "relative z-10 grid size-7 shrink-0 place-items-center rounded-full",
                        done
                          ? "bg-primary text-white"
                          : current
                            ? "bg-primary text-white ring-4 ring-primary/15"
                            : "border border-border bg-card text-muted-foreground",
                      )}
                    >
                      {done ? (
                        <Check className="size-3.5" strokeWidth={2.75} aria-hidden />
                      ) : (
                        <span className="size-2 rounded-full bg-current" />
                      )}
                    </span>
                    <div className={cn("min-w-0 flex-1 pt-0.5", isLast ? "pb-0" : "pb-5")}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span
                          className={cn(
                            "text-sm font-semibold",
                            done || current ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {step.label}
                        </span>
                        {step.at && (
                          <span className="tabular text-xs text-muted-foreground">
                            {formatDateTime(step.at)}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{step.desc}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </Surface>
        </section>
      )}

      {/* SELECTED TESTS, SELF-SERVICE ADD-ONS & DESK PAYMENT SUMMARY */}
      <section aria-label="Selected camp services" className="space-y-3">
        <SectionTitle
          action={
            canOpenAddPicker ? (
              <button
                type="button"
                onClick={() => setShowAddItems((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-aqua/60 px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-aqua focus-ring"
              >
                <Sparkles className="size-3.5" aria-hidden />
                {showAddItems ? "Hide test picker" : "Add More Tests / Packages"}
              </button>
            ) : undefined
          }
        >
          Included Checks &amp; Selected Panels
        </SectionTitle>
        <Surface className="divide-y divide-border overflow-hidden">
          {registration.items.length > 0 ? (
            registration.items.map((item) => {
              const isFreeEcg = item.code === "FREE_ECG";
              const hasItemOverride = item.customUnitPrice !== null && item.customUnitPrice !== item.unitPrice;
              const effectivePrice = item.customUnitPrice ?? item.unitPrice;
              return (
                <div
                  key={item.id}
                  className={cn(
                    "flex items-center justify-between gap-3 px-4 py-3",
                    isFreeEcg && "bg-aqua/25",
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-small font-semibold text-foreground">{item.name}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {isFreeEcg && (
                        <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-bold text-success">
                          FREE · Worth {formatINR(item.mrp || 399)}
                        </span>
                      )}
                      {item.addedVia === "doctor_consult" && (
                        <span className="rounded-full bg-aqua px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                          Added after doctor consult
                        </span>
                      )}
                      {item.addedVia === "desk_upsell" && (
                        <span className="rounded-full bg-aqua px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                          Added to pass
                        </span>
                      )}
                      {hasItemOverride && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-semibold text-success">
                          <Tag className="size-3" aria-hidden />
                          Camp adjusted
                        </span>
                      )}
                      {!isFreeEcg && effectivePrice === 0 && (
                        <span className="text-xs font-medium text-success">Complimentary camp benefit</span>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    {isFreeEcg && effectivePrice === 0 && (
                      <span className="tabular mr-1.5 text-xs text-muted-foreground line-through">
                        {formatINR(item.mrp || 399)}
                      </span>
                    )}
                    {!isFreeEcg && hasItemOverride && (
                      <span className="tabular mr-1.5 text-xs text-muted-foreground line-through">
                        {formatINR(item.unitPrice)}
                      </span>
                    )}
                    <span
                      className={cn(
                        "tabular text-small font-semibold",
                        effectivePrice === 0 ? "text-success" : "text-foreground",
                      )}
                    >
                      {effectivePrice > 0 ? formatINR(effectivePrice) : "FREE"}
                    </span>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-small font-semibold text-foreground">
                Free 5-Parameter Basic Vitals{registration.freeCbcGranted ? " + Free CBC Blood Test" : ""}
              </span>
              <span className="text-small font-semibold text-success">FREE</span>
            </div>
          )}

          {/* Camp Desk Total + Admin Custom Price Override + Paid / Balance Due + Receipt */}
          <div id={CAMP_RECEIPT_ANCHOR} className="scroll-mt-24 space-y-2 bg-muted/35 px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-small font-semibold text-foreground">Camp Desk Total</p>
                  {registration.paymentStatus === "paid" && registration.totalAmount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">
                      <CheckCircle2 className="size-3 shrink-0" aria-hidden />
                      Payment Confirmed ✓
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {registration.paymentStatus === "waived"
                    ? "Complimentary / waived at camp desk — ₹0 due"
                    : registration.totalAmount === 0
                      ? "Complimentary — nothing to pay"
                      : registration.paymentStatus === "paid"
                        ? `Paid in full${
                            registration.paymentMethod
                              ? ` via ${CAMP_PAYMENT_METHOD_LABELS[registration.paymentMethod] ?? registration.paymentMethod.toUpperCase()}`
                              : ""
                          }${registration.bankReceivedVerified ? " · Verified in bank" : ""}`
                        : registration.paymentStatus === "partial"
                          ? `Paid ${formatINR(registration.paidAmount)} · Balance due at camp desk (UPI / Bank Transfer / Cash)`
                          : "₹0 payable online · Pay at Camp Desk (UPI / Bank Transfer / Cash)"}
                </p>
              </div>
              <div className="shrink-0 text-right">
                {hasPriceOverride && (
                  <span className="tabular mr-2 text-sm text-muted-foreground line-through">
                    {formatINR(registration.originalTotalAmount)}
                  </span>
                )}
                <span className="tabular text-lg font-bold text-foreground">
                  {registration.totalAmount > 0 ? formatINR(registration.totalAmount) : "₹0"}
                </span>
              </div>
            </div>

            {hasPriceOverride && (
              <div className="flex items-start gap-2 rounded-xl border border-success/30 bg-success-bg/75 px-3 py-2 text-xs text-foreground">
                <Tag className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden />
                <div className="min-w-0">
                  <span className="font-semibold text-success">Special Camp Price Applied</span>
                  {registration.priceOverrideReason && (
                    <span className="text-foreground-2"> · {registration.priceOverrideReason}</span>
                  )}
                </div>
              </div>
            )}

            {(registration.paidAmount > 0 || registration.balanceDue > 0) &&
              registration.totalAmount > 0 &&
              registration.paymentStatus !== "waived" && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2 text-xs">
                  <span className="text-foreground-2">
                    Paid: <strong className="tabular font-semibold text-foreground">{formatINR(registration.paidAmount)}</strong>
                  </span>
                  <span
                    className={cn(
                      "tabular font-semibold",
                      registration.balanceDue > 0 ? "text-primary" : "text-success",
                    )}
                  >
                    {registration.balanceDue > 0
                      ? `Balance Due at Camp Desk: ${formatINR(registration.balanceDue)}`
                      : "Balance Due: ₹0 (Settled)"}
                  </span>
                </div>
              )}

            {/* Payment receipt: appears once the team approves (bank-confirms) a full payment */}
            {receiptReady && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-success/30 bg-card px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-success-bg text-success">
                    <ReceiptText className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground">Payment receipt</p>
                    <p className="tabular font-mono text-[11px] text-muted-foreground">
                      {campReceiptNumber(registration.bookingCode)}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={downloadingReceipt}
                  onClick={() => void handleDownloadReceipt()}
                  className="h-9 rounded-full px-3.5 text-xs font-semibold"
                >
                  {downloadingReceipt ? (
                    <LoaderCircle className="mr-1.5 size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Download className="mr-1.5 size-3.5" aria-hidden />
                  )}
                  Download receipt
                </Button>
              </div>
            )}
            {receiptPending && (
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ReceiptText className="size-3.5 shrink-0" aria-hidden />
                Your receipt will appear here once our team confirms the payment.
              </p>
            )}
          </div>
        </Surface>

        {/* Self-Service Pre-Blood-Draw Add-On Picker */}
        {canOpenAddPicker && !showAddItems && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-primary/30 bg-aqua/30 px-4 py-3 text-xs text-ink-2">
            <span className="min-w-0 flex-1">
              Want to add a subsidized panel{canClaimFreeCbc ? " or complimentary CBC" : ""} before your blood draw?
              All blood tubes are collected in one single prick — pay at camp desk (UPI / Cash).
            </span>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowAddItems(true)}
              className="h-9 shrink-0 rounded-full border-primary/35 bg-card px-4 text-xs font-semibold text-primary hover:bg-white"
            >
              Add More Tests / Packages
            </Button>
          </div>
        )}

        {canOpenAddPicker && showAddItems && (
          <Surface className="space-y-4 border-primary/25 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-small font-semibold text-foreground">Add Subsidized Tests Before Blood Draw</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Selected panels are added to your pass immediately — ₹0 online, pay at the camp desk via UPI / Cash.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddItems(false);
                  setPendingAddIds([]);
                }}
                className="text-xs font-semibold text-muted-foreground underline underline-offset-4 hover:text-foreground focus-ring"
              >
                Close
              </button>
            </div>

            {/* 1-tap Free On-Site Smart ECG (~~₹399~~ FREE) add-on card */}
            {freeEcgAddOn && !existingCatalogIds.has(freeEcgAddOn.id) && (
              <div className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-primary/25 bg-aqua/45 p-3.5 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="flex items-center gap-1.5 text-small font-semibold text-ink">
                      <Activity className="size-4 shrink-0 text-primary" aria-hidden />
                      {freeEcgAddOn.name}
                    </p>
                    <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-bold text-success">
                      {freeEcgAddOn.badgeText || "FREE · Worth ₹399"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-2">
                    <span className="tabular mr-1 line-through">{formatINR(freeEcgAddOn.mrpPrice || 399)}</span>
                    <strong className="font-semibold text-success">FREE</strong> ·{" "}
                    {freeEcgAddOn.subtitle || "On-site 12-lead Smart ECG by KSNC nurse — no blood draw required."}
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={addingFreeEcg}
                  onClick={() => void handleAddFreeEcg()}
                  className="h-10 shrink-0 rounded-full bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-hover"
                >
                  {addingFreeEcg ? (
                    <>
                      <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Adding…
                    </>
                  ) : (
                    "Add Free ECG (₹0)"
                  )}
                </Button>
              </div>
            )}

            {/* Optional 1-tap Free CBC upgrade for Vitals-Only passes while quota lasts */}
            {canClaimFreeCbc && (
              <div className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-success/35 bg-success-bg/70 p-3.5 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-small font-semibold text-success">
                    <TestTubeDiagonal className="size-4 shrink-0" aria-hidden />
                    Add Complimentary CBC Blood Test (₹0)
                  </p>
                  <p className="mt-0.5 text-xs text-foreground-2">
                    Changed your mind about skipping blood tests? Complimentary CBC spots are currently available (1 per
                    mobile number).
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={claimingFreeCbc}
                  onClick={() => void handleClaimFreeCbc()}
                  className="h-10 shrink-0 rounded-full bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-hover"
                >
                  {claimingFreeCbc ? (
                    <>
                      <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Adding…
                    </>
                  ) : (
                    "Add Free CBC (₹0)"
                  )}
                </Button>
              </div>
            )}

            {(addOnPackages.length > 0 || addOnTests.length > 0) && (
              <>
                <div
                  role="tablist"
                  aria-label="Add camp diagnostics"
                  className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/40 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={addItemsTab === "packages"}
                    onClick={() => setAddItemsTab("packages")}
                    className={cn(
                      "min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors outline-none focus-ring",
                      addItemsTab === "packages"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Packages ({addOnPackages.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={addItemsTab === "tests"}
                    onClick={() => setAddItemsTab("tests")}
                    className={cn(
                      "min-h-9 rounded-lg px-3 text-xs font-semibold transition-colors outline-none focus-ring",
                      addItemsTab === "tests"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Individual Tests ({addOnTests.length})
                  </button>
                </div>

                <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
                  {(addItemsTab === "packages" ? addOnPackages : addOnTests).map((item) => {
                    const alreadyBooked = existingCatalogIds.has(item.id);
                    const coveredByPkg =
                      item.itemType === "subsidized_test" ? (addOnOverlapsByCode[item.code] ?? null) : null;
                    const disabled = alreadyBooked || Boolean(coveredByPkg);
                    const picked = pendingAddIds.includes(item.id);

                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={disabled}
                        aria-disabled={disabled}
                        aria-pressed={picked}
                        onClick={() => togglePendingAddItem(item)}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors outline-none focus-ring",
                          disabled
                            ? "cursor-not-allowed bg-muted/40 opacity-75"
                            : picked
                              ? "bg-aqua/45"
                              : "bg-card hover:bg-muted/30",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-small font-semibold text-foreground">{item.name}</span>
                            {alreadyBooked ? (
                              <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10.5px] font-semibold text-success">
                                Already on pass
                              </span>
                            ) : coveredByPkg ? (
                              <span className="rounded-full bg-aqua px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                                Included in {coveredByPkg}
                              </span>
                            ) : item.requiresFasting ? (
                              <span className="rounded-full bg-warning-bg px-2 py-0.5 text-[10.5px] font-semibold text-warning-ink">
                                Fasting
                              </span>
                            ) : null}
                          </div>
                          {(item.includedTests.length > 0 || item.subtitle) && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {item.includedTests.length > 0 ? item.includedTests.join(" · ") : item.subtitle}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <div className="text-right">
                            {alreadyBooked || coveredByPkg ? (
                              <span className="text-xs font-semibold text-primary">
                                {alreadyBooked ? "Added" : "Covered"}
                              </span>
                            ) : (
                              <>
                                <span className="tabular block text-small font-semibold text-foreground">
                                  {formatINR(item.campPrice)}
                                </span>
                                {item.mrpPrice > item.campPrice && (
                                  <span className="tabular block text-[10.5px] text-muted-foreground line-through">
                                    {formatINR(item.mrpPrice)}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                          <span
                            aria-hidden
                            className={cn(
                              "grid size-5 place-items-center rounded-md border-2",
                              disabled
                                ? "border-primary/35 bg-aqua text-primary"
                                : picked
                                  ? "border-primary bg-primary text-white"
                                  : "border-input bg-card",
                            )}
                          >
                            {(disabled || picked) && <Check className="size-3.5" strokeWidth={3} />}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-col items-stretch justify-between gap-3 rounded-2xl bg-aqua/40 p-3.5 sm:flex-row sm:items-center">
                  <div className="text-xs">
                    <p className="font-semibold text-ink">
                      {pendingAddIds.length > 0
                        ? `Adding ${pendingAddIds.length} item${pendingAddIds.length === 1 ? "" : "s"} · ${formatINR(pendingAddTotal)}`
                        : "Select any package or test above to add"}
                    </p>
                    <p className="text-ink-2">₹0 Payable Online · Pay at Camp Desk (UPI / Cash)</p>
                  </div>
                  <Button
                    type="button"
                    disabled={pendingAddIds.length === 0 || addingItems}
                    onClick={() => void handleSaveAddedItems()}
                    className="h-10 rounded-full bg-marigold px-5 text-xs font-semibold text-ink hover:bg-marigold-hover"
                  >
                    {addingItems ? (
                      <>
                        <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Adding…
                      </>
                    ) : (
                      <>
                        Confirm Added Tests
                        <ArrowRight className="size-3.5" aria-hidden />
                      </>
                    )}
                  </Button>
                </div>
              </>
            )}
          </Surface>
        )}
      </section>

      {/* RESCHEDULE / CANCEL CONTROLS (BEFORE BLOOD DRAW) */}
      {(canModifySlot || canCancel) && (
        <section aria-label="Manage camp slot" className="space-y-3">
          <div className="flex flex-wrap gap-2.5">
            {canModifySlot && slots.length > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setShowReschedule((v) => !v);
                  setConfirmCancel(false);
                }}
                className="h-11 rounded-full px-4 text-sm font-semibold"
              >
                <CalendarClock className="size-4" aria-hidden />
                Change 30-min slot
              </Button>
            )}
            {canCancel && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setConfirmCancel((v) => !v);
                  setShowReschedule(false);
                }}
                className="h-11 rounded-full px-4 text-sm font-medium text-muted-foreground hover:text-destructive"
              >
                Cancel registration
              </Button>
            )}
          </div>

          {showReschedule && (
            <Surface className="space-y-3 p-4">
              <p className="text-small font-semibold text-foreground">Pick a new 30-minute slot</p>
              <p className="text-xs text-muted-foreground">
                Note: If you simply arrive early when our desk is free, you don&apos;t need to reschedule — walk right
                up!
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {slots.map((s) => {
                  const isCurrent = s.id === registration.bookedSlot?.id;
                  const past = isRescheduleSlotPast(s, registration.dateTbd);
                  const disabled = past || s.isFull || s.remaining <= 0 || isCurrent;
                  const chosen = rescheduleSlotId === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => setRescheduleSlotId(s.id)}
                      className={cn(
                        "rounded-xl border px-3 py-2 text-left text-xs transition-colors focus-ring",
                        disabled
                          ? "cursor-not-allowed border-border/60 bg-muted/60 text-muted-foreground opacity-65"
                          : chosen
                            ? "border-primary bg-primary text-white"
                            : "border-border bg-card text-foreground hover:border-primary/40",
                      )}
                    >
                      <span className={cn("block font-semibold", past && "line-through")}>{s.label}</span>
                      <span className="mt-0.5 block text-[11px] opacity-80">
                        {isCurrent ? "Current slot" : past ? "Slot passed" : s.isFull ? "Full" : `${s.remaining} left`}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  disabled={!rescheduleSlotId || rescheduling}
                  onClick={() => void handleReschedule()}
                  className="h-10 rounded-full px-5 text-sm font-semibold"
                >
                  {rescheduling && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                  Save new slot
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowReschedule(false)}
                  className="h-10 rounded-full px-4 text-sm"
                >
                  Keep current
                </Button>
              </div>
            </Surface>
          )}

          {confirmCancel && (
            <Surface className="space-y-3 border-destructive/30 p-4">
              <p className="text-small font-semibold text-foreground">Cancel this camp registration?</p>
              <p className="text-xs text-muted-foreground">
                Your 30-minute slot and Free CBC reservation will be released so another {registration.societyName}{" "}
                resident can use them.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  disabled={cancelling}
                  onClick={() => void handleCancel()}
                  className="h-10 rounded-full px-5 text-sm font-semibold"
                >
                  {cancelling && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                  Yes, cancel slot
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmCancel(false)}
                  className="h-10 rounded-full px-4 text-sm"
                >
                  Keep my pass
                </Button>
              </div>
            </Surface>
          )}
        </section>
      )}

      <HelpCard about={`camp pass ${registration.bookingCode}`} />
    </div>
  );
}
