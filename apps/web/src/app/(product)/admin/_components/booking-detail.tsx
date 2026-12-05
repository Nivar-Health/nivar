"use client";

import { useCallback, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Ban,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FileHeart,
  FileText,
  HeartPulse,
  History,
  Home,
  IndianRupee,
  Lock,
  Mail,
  MapPin,
  Navigation,
  Phone,
  Pill,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Stethoscope,
  Unlock,
  UserRound,
  UsersRound,
  Wallet,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { BookingStepper } from "@/components/booking-stepper";
import { EcgStrip, LiveMap } from "@/components/live";
import { DownloadFileButton, FilePreviewDialog } from "@/components/ops/authenticated-file";
import {
  DutyStatusBadge,
  FollowUpBadge,
  PaymentBadge,
  RedFlagBadge,
  ReportStatusBadge,
} from "@/components/ops/ops-badges";
import { BreakGlassCountdown } from "@/components/ops/sla-timer";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-menu";
import {
  CANCELLABLE_STATUSES,
  EXPRESS_SLOT,
  STATUS_META,
  SUGAR_TYPE_LABEL,
  formatDateTime,
  formatINR,
  formatPhone,
  relative,
  scheduleLabel,
  vitalAssessment,
  vitalToneClass,
  type VitalAssessment,
} from "@/lib/format";
import { useBooking, useNurseLocation } from "@/lib/socket";
import { dosePattern, medicineInstruction } from "@/lib/rx-dosing";
import {
  populated,
  type Booking,
  type BookingStatus,
  type Package,
  type Service,
  type UserSummary,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatBpReadingsBreakdown, formatScalarReadingsBreakdown } from "@/lib/vitals-avg";
import { EmptyState, ErrorState, FieldLabel, Panel, SERVICE_SHORT } from "./admin-ui";
import { AssignDialog } from "./assign-dialog";
import { BreakGlassDialog, type BreakGlassSession } from "./break-glass-dialog";
import { CancelDialog } from "./cancel-dialog";
import { CollectPaymentDialog } from "./collect-payment-dialog";
import { RescheduleDialog } from "./reschedule-dialog";
import { ShareReportDialog } from "./share-report-dialog";
import { useAdminResource, useNow } from "./use-admin-data";

const RELATION: Record<string, string> = {
  self: "Self",
  parent: "Parent",
  spouse: "Spouse",
  child: "Child",
  other: "Family",
};
const GENDER: Record<string, string> = { male: "Male", female: "Female", other: "Other" };
const HISTORY_LABEL: Record<BookingStatus, string> = {
  pending_payment: "Booking placed",
  confirmed: "Booking confirmed",
  assigned: "Care team assigned",
  en_route: "Nurse started the trip",
  arrived: "Nurse arrived",
  testing: "Tests started",
  consult: "Video consult started",
  reporting: "Report in progress",
  completed: "Report published",
  cancelled: "Booking cancelled",
};
const RESCHEDULABLE_STATUSES: BookingStatus[] = ["pending_payment", "confirmed", "assigned"];
const ASSIGNABLE_STATUSES: BookingStatus[] = ["confirmed", "assigned", "en_route"];

function Fact({ label, children, icon }: { label: string; children: ReactNode; icon: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-3 px-5 py-4">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-card text-foreground [&_svg]:size-4">
        {icon}
      </span>
      <div className="min-w-0">
        <FieldLabel>{label}</FieldLabel>
        <div className="mt-1 text-sm leading-snug font-medium">{children}</div>
      </div>
    </div>
  );
}

function StaffCard({
  person,
  role,
  live,
  closed,
}: {
  person: UserSummary | null;
  role: "Nurse" | "Doctor";
  live?: boolean;
  closed?: boolean;
}) {
  if (!person) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-dashed border-border px-3.5 py-3">
        <span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
          {role === "Nurse" ? <UserRound className="size-4" /> : <Stethoscope className="size-4" />}
        </span>
        <div>
          <div className="text-sm font-medium text-muted-foreground">No {role.toLowerCase()} yet</div>
          <div className="text-xs text-muted-foreground">
            {closed ? "None was assigned to this visit" : "Assign a care team to dispatch this visit"}
          </div>
        </div>
      </div>
    );
  }
  const detail =
    role === "Doctor"
      ? [person.qualifications, person.specialization, person.registrationNo].filter(Boolean).join(" · ")
      : person.qualifications;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border px-3.5 py-3">
      <div className="relative">
        <UserAvatar name={person.name} src={person.avatarUrl} size="lg" />
        {live && (
          <span className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full bg-card">
            <span className="live-dot size-2 text-signal" />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-semibold">{person.name}</span>
          <span className="rounded bg-muted px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">{role}</span>
          {person.dutyStatus && <DutyStatusBadge status={person.dutyStatus} compact />}
        </div>
        {detail && <div className="mt-0.5 truncate text-xs text-muted-foreground">{detail}</div>}
        <div className="mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground">
          {person.yearsExperience ? <span>{person.yearsExperience} yrs experience</span> : null}
          {person.phone && (
            <a href={`tel:${person.phone}`} className="inline-flex w-fit items-center gap-1 hover:text-foreground">
              <Phone className="size-3" />
              {formatPhone(person.phone)}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function VitalTile({
  label,
  value,
  unit,
  assessment,
  hint,
}: {
  label: string;
  value: string;
  unit: string;
  assessment?: VitalAssessment;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        {assessment && (
          <span className={cn("rounded-full px-1.5 py-px text-[10.5px] font-medium ring-1 ring-inset", vitalToneClass(assessment))}>
            {assessment.label}
          </span>
        )}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span className="text-xl font-semibold tracking-tight tabular-nums">{value}</span>
        <span className="text-xs text-muted-foreground">{unit}</span>
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/**
 * Tier 1 Always-Visible Non-PHI Operational Safety Card (Decision D6).
 * Displays Red-Flag/NEWS2 escalation tier, active alerts count & ack status, Report Pending/Published,
 * Follow-Up Needed, Payment status, Consent status, and Rx attachment — without revealing raw PHI!
 */
function Tier1SafetyCard({
  booking,
  onViewRx,
}: {
  booking: Booking;
  onViewRx: () => void;
}) {
  const severity = booking.highestAlertSeverity ?? "none";
  const hasAlert = severity !== "none";
  const isCritical = severity === "critical";
  const alerts = booking.alerts ?? [];
  const openAlerts = alerts.filter((a) => !a.resolvedAt);
  const ackedAlerts = alerts.filter((a) => Boolean(a.acknowledgedAt));

  return (
    <Panel
      title="Operational safety & delivery status (Tier-1 Non-PHI)"
      description="Visible to Ops without unlocking protected clinical records"
      icon={isCritical ? <ShieldAlert className="text-danger" /> : <ShieldCheck className="text-primary" />}
    >
      <div className="flex flex-col gap-3.5 p-5">
        {hasAlert && (
          <div
            role="alert"
            className={cn(
              "rounded-xl border-2 p-3.5",
              isCritical ? "border-danger bg-danger-bg text-danger" : "border-warning/60 bg-warning-bg text-warning",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <RedFlagBadge
                  severity={severity}
                  news2Score={booking.news2Score}
                  activeAlertsCount={booking.activeAlertsCount ?? openAlerts.length}
                />
                <span className="text-xs font-semibold">
                  {openAlerts.length > 0
                    ? `${openAlerts.length} unacknowledged clinical ${openAlerts.length === 1 ? "alert" : "alerts"}`
                    : `${ackedAlerts.length} alert${ackedAlerts.length === 1 ? "" : "s"} acknowledged by clinician`}
                </span>
              </div>
              <span className="text-[11px] font-medium opacity-85">
                {isCritical ? "Verify doctor join & ER escalation readiness" : "Monitor clinician review"}
              </span>
            </div>
            {alerts.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {alerts.slice(0, 6).map((a) => (
                  <li
                    key={a.id}
                    className="inline-flex items-center gap-1 rounded-md border border-current/25 bg-card/85 px-2 py-0.5 font-mono text-[11px] font-semibold"
                  >
                    <span>{a.code}</span>
                    <span className="font-sans text-[10px] font-normal text-muted-foreground">
                      {a.acknowledgedAt ? "· Acked" : "· Open"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <ReportStatusBadge status={booking.reportStatus} />
          <FollowUpBadge needed={booking.followUpNeeded} />
          <PaymentBadge booking={booking} />
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
              booking.telemedConsent?.granted
                ? "border-success/40 bg-success-bg text-success"
                : "border-border bg-muted/50 text-muted-foreground",
            )}
          >
            {booking.telemedConsent?.granted ? <CheckCircle2 className="size-3" /> : <AlertTriangle className="size-3" />}
            {booking.telemedConsent?.granted ? "TPG 2020 consent recorded" : "Teleconsult consent pending"}
          </span>
          {booking.ecg?.captured && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground">
              ECG strip captured
            </span>
          )}
          {booking.stethoscope?.captured && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground">
              Stethoscope captured
            </span>
          )}
          {booking.prescriptionFileId && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 gap-1 rounded-full border-primary/40 bg-aqua/60 px-2.5 text-[11px] font-semibold text-primary"
              onClick={onViewRx}
            >
              <FileText className="size-3" />
              View Patient Rx
            </Button>
          )}
          {booking.rating && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                booking.rating.score <= 3
                  ? "border-danger/40 bg-danger-bg text-danger"
                  : "border-success/40 bg-success-bg text-success",
              )}
              title={booking.rating.comment || undefined}
            >
              <Star className="size-3 fill-current" aria-hidden />
              <span>{booking.rating.score}/5</span>
              {typeof booking.rating.npsScore === "number" && (
                <span className="opacity-80">· NPS {booking.rating.npsScore}</span>
              )}
            </span>
          )}
        </div>
      </div>
    </Panel>
  );
}

/**
 * Tier 2 Clinical Record Panel: Masked by Default + 1-Click Audited 15-Min Break-Glass (Decision D6).
 */
function ClinicalRecordSection({
  booking,
  breakGlass,
  onRequestUnlock,
  onLockNow,
}: {
  booking: Booking;
  breakGlass: BreakGlassSession | null;
  onRequestUnlock: () => void;
  onLockNow: () => void;
}) {
  if (!breakGlass) {
    return (
      <Panel
        title="Clinical record (Tier-2 PHI)"
        description="Masked by default under DPDP Act 2023 & Rules 2025"
        icon={<Lock />}
      >
        <div className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/25 bg-aqua text-primary">
              <Lock className="size-5" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-foreground">DPDP Protected Clinical Record</h3>
              <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">
                SOAP notes, diagnosis, raw vitals, ECG waveforms, stethoscope findings, and prescriptions are masked for standard dispatch operations. Unlocking requires a justification and logs <code className="rounded bg-muted px-1 py-px text-[11px]">BREAK_GLASS_CLINICAL_VIEW</code> to the immutable audit ledger.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={onRequestUnlock}
            className="shrink-0 border-danger/50 text-danger hover:bg-danger-bg hover:text-danger"
          >
            <Unlock />
            Unlock Clinical View (Break-Glass)
          </Button>
        </div>
      </Panel>
    );
  }

  const { vitals: v, ecg, stethoscope: steth, report, clinicalReport, alerts } = breakGlass.clinical;
  const pdfFileId = clinicalReport?.pdfFileId ?? report?.pdfFileId ?? null;

  const tiles: ReactNode[] = [];
  if (v?.bpSystolic && v?.bpDiastolic) {
    const bpBreakdown = formatBpReadingsBreakdown(v);
    tiles.push(
      <VitalTile
        key="bp"
        label={bpBreakdown ? "Blood pressure (avg)" : "Blood pressure"}
        value={`${v.bpSystolic}/${v.bpDiastolic}`}
        unit="mmHg"
        hint={bpBreakdown ?? undefined}
        assessment={vitalAssessment("bp", { systolic: v.bpSystolic, diastolic: v.bpDiastolic })}
      />,
    );
  }
  if (v?.sugar) {
    const sugarBreakdown = formatScalarReadingsBreakdown(v.readings?.sugar);
    const sugarHint = [v.sugarType ? SUGAR_TYPE_LABEL[v.sugarType] : null, sugarBreakdown].filter(Boolean).join(" · ");
    tiles.push(
      <VitalTile
        key="sugar"
        label={sugarBreakdown ? "Blood sugar (avg)" : "Blood sugar"}
        value={String(v.sugar)}
        unit="mg/dL"
        hint={sugarHint || undefined}
        assessment={vitalAssessment("sugar", v.sugar, { sugarType: v.sugarType })}
      />,
    );
  }
  if (v?.heartRate) {
    const hrBreakdown = formatScalarReadingsBreakdown(v.readings?.heartRate);
    tiles.push(
      <VitalTile
        key="hr"
        label={hrBreakdown ? "Heart rate (avg)" : "Heart rate"}
        value={String(v.heartRate)}
        unit="bpm"
        hint={hrBreakdown ?? undefined}
        assessment={vitalAssessment("heartRate", v.heartRate)}
      />,
    );
  }
  if (v?.spo2) {
    const spo2Breakdown = formatScalarReadingsBreakdown(v.readings?.spo2);
    tiles.push(
      <VitalTile
        key="spo2"
        label={spo2Breakdown ? "SpO2 (avg)" : "SpO2"}
        value={String(v.spo2)}
        unit="%"
        hint={spo2Breakdown ?? undefined}
        assessment={vitalAssessment("spo2", v.spo2)}
      />,
    );
  }
  if (v?.temperatureF) {
    const tempBreakdown = formatScalarReadingsBreakdown(v.readings?.temperatureF, { decimals: 1 });
    tiles.push(
      <VitalTile
        key="temp"
        label={tempBreakdown ? "Temperature (avg)" : "Temperature"}
        value={v.temperatureF.toFixed(1)}
        unit="°F"
        hint={tempBreakdown ?? undefined}
        assessment={vitalAssessment("temperature", v.temperatureF)}
      />,
    );
  }
  if (v?.respiratoryRate) {
    const rrBreakdown = formatScalarReadingsBreakdown(v.readings?.respiratoryRate);
    tiles.push(
      <VitalTile
        key="rr"
        label={rrBreakdown ? "Resp. rate (avg)" : "Resp. rate"}
        value={String(v.respiratoryRate)}
        unit="/min"
        hint={rrBreakdown ?? undefined}
      />,
    );
  }
  if (v?.weightKg) {
    tiles.push(<VitalTile key="w" label="Weight" value={String(v.weightKg)} unit="kg" />);
  }

  const soap = clinicalReport?.soap ?? report?.soap;
  const diagnosis = clinicalReport?.diagnosisText || report?.diagnosis;
  const rx = clinicalReport?.prescription?.length ? clinicalReport.prescription : (report?.prescription ?? []);
  const advice = clinicalReport?.advice?.length ? clinicalReport.advice : (report?.advice ?? []);
  const hasAny = tiles.length || ecg || steth || diagnosis || alerts.length;

  return (
    <Panel
      title="Clinical record (Read-only Break-Glass)"
      description={v?.recordedAt ? `Vitals recorded ${relative(v.recordedAt)}` : "Full Tier-2 PHI snapshot"}
      icon={<HeartPulse className="text-danger" />}
      action={
        pdfFileId ? <DownloadFileButton fileId={pdfFileId} label="Download Signed PDF" size="sm" /> : undefined
      }
    >
      {/* Active 15:00 Break-Glass countdown banner */}
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-danger/30 bg-danger-bg px-5 py-2.5 text-xs text-danger"
      >
        <div className="flex items-center gap-2 font-semibold">
          <Unlock className="size-3.5 shrink-0" />
          <span>
            Read-only Break-Glass active · expires in{" "}
            <BreakGlassCountdown expiresAt={breakGlass.expiresAt} onExpire={onLockNow} />
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onLockNow}
          className="h-7 border-danger/40 bg-card px-2.5 text-xs text-danger hover:bg-danger/10"
        >
          <Lock className="size-3" />
          Lock now
        </Button>
      </div>

      {!hasAny ? (
        <EmptyState
          icon={<HeartPulse />}
          title="No clinical data recorded yet"
          body="Vitals, ECG, stethoscope findings, and doctor notes will appear once captured."
        />
      ) : (
        <div className="flex flex-col gap-5 p-5">
          {alerts.length > 0 && (
            <div className="rounded-xl border border-danger/40 bg-danger-bg/60 p-3.5">
              <div className="text-xs font-semibold text-danger">Clinical Alerts ({alerts.length})</div>
              <ul className="mt-2 grid gap-1.5 text-xs">
                {alerts.map((a) => (
                  <li key={a.id} className="rounded-lg border border-border bg-card px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">{a.message}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">{a.code}</span>
                    </div>
                    {a.resolutionNote && (
                      <p className="mt-1 text-muted-foreground">Clinician resolution: {a.resolutionNote}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tiles.length > 0 && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{tiles}</div>}

          {ecg && (
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span>Smart ECG</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {ecg.rhythm || "Rhythm pending doctor review"}
                    {ecg.heartRate ? ` · ${Math.round(ecg.heartRate)} bpm` : ""}
                  </span>
                  <span
                    className={cn(
                      "rounded-full border px-2 py-px text-[10.5px] font-medium",
                      ecg.doctorSignedOff || clinicalReport?.ecgSignedOff
                        ? "border-success/40 bg-success-bg text-success"
                        : "border-warning/50 bg-warning-bg text-warning",
                    )}
                  >
                    {ecg.doctorSignedOff || clinicalReport?.ecgSignedOff ? "Doctor signed off" : "Awaiting doctor sign-off"}
                  </span>
                </div>
                {ecg.capturedAt && <span className="text-xs text-muted-foreground">Captured {formatDateTime(ecg.capturedAt)}</span>}
              </div>
              {ecg.samples?.length ? (
                <EcgStrip samples={ecg.samples} sampleRate={ecg.sampleRate} heartRate={ecg.heartRate} variant="brand" secondsPerRow={10} dense />
              ) : null}
              {(clinicalReport?.ecgInterpretation || ecg.interpretation) && (
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {clinicalReport?.ecgInterpretation || ecg.interpretation}
                </p>
              )}
            </div>
          )}

          {steth && (
            <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 px-3.5 py-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card text-foreground ring-1 ring-border">
                <Stethoscope className="size-4" />
              </span>
              <div className="min-w-0 text-sm">
                <div className="font-semibold">
                  Smart stethoscope
                  {steth.heartRate ? (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{Math.round(steth.heartRate)} bpm</span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-[13px] text-muted-foreground">
                  {clinicalReport?.stethInterpretation || steth.findings}
                </p>
              </div>
            </div>
          )}

          {(diagnosis || soap) && (
            <div className="rounded-xl border border-border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <FileHeart className="size-4 text-muted-foreground" />
                  Doctor&apos;s report {clinicalReport ? `(v${clinicalReport.version})` : ""}
                </div>
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
                    clinicalReport?.signedAt || report?.publishedAt
                      ? "bg-success-bg text-success ring-success/40"
                      : "bg-warning-bg text-warning ring-warning/40",
                  )}
                >
                  {clinicalReport?.signedAt || report?.publishedAt
                    ? `Published ${formatDateTime(clinicalReport?.signedAt ?? report?.publishedAt)}`
                    : "Draft (Doctor-only publish)"}
                </span>
              </div>
              <div className="grid gap-3 px-4 py-3 text-sm">
                {diagnosis && (
                  <div>
                    <FieldLabel>Diagnosis</FieldLabel>
                    <p className="mt-0.5 font-medium">{diagnosis}</p>
                    {clinicalReport?.icd10Codes?.length ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {clinicalReport.icd10Codes.map((code) => (
                          <span key={code} className="rounded bg-muted px-1.5 py-px font-mono text-[11px]">
                            {code}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}

                {soap && (soap.chiefComplaint || soap.hpi || soap.examFindings || soap.assessment || soap.plan) && (
                  <div className="grid gap-2 rounded-lg bg-muted/35 p-3 text-xs">
                    {soap.chiefComplaint && (
                      <div><strong className="text-foreground">Chief complaint:</strong> {soap.chiefComplaint}</div>
                    )}
                    {soap.hpi && <div><strong className="text-foreground">HPI:</strong> {soap.hpi}</div>}
                    {soap.examFindings && <div><strong className="text-foreground">Exam:</strong> {soap.examFindings}</div>}
                    {soap.assessment && <div><strong className="text-foreground">Assessment:</strong> {soap.assessment}</div>}
                    {soap.plan && <div><strong className="text-foreground">Plan:</strong> {soap.plan}</div>}
                  </div>
                )}

                {report?.summary && <p className="text-[13px] leading-relaxed text-muted-foreground">{report.summary}</p>}

                {rx.length > 0 && (
                  <div>
                    <FieldLabel>Prescription</FieldLabel>
                    <ul className="mt-1 grid gap-1.5">
                      {rx.map((p, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-2 text-[13px]">
                          <Pill className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="font-medium">{p.medicine}</span>
                          <span className="text-muted-foreground">
                            {[dosePattern(p.frequency), medicineInstruction(p)].filter(Boolean).join(" · ")}
                          </span>
                          {p.schedule && (
                            <span className="rounded bg-muted px-1.5 py-px text-[10px] font-medium uppercase text-muted-foreground">
                              {p.schedule.replace("_", " ")}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {advice.length > 0 && (
                  <div>
                    <FieldLabel>Advice</FieldLabel>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                      {advice.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {(clinicalReport?.followUpText || report?.followUp) && (
                  <p className="text-[13px]">
                    <span className="text-muted-foreground">Follow-up: </span>
                    {clinicalReport?.followUpText || report?.followUp}
                  </p>
                )}

                {clinicalReport?.contentSha256 && (
                  <div className="border-t border-border/60 pt-2 font-mono text-[10.5px] text-muted-foreground">
                    Signed by {clinicalReport.doctorQualificationSnapshot || "RMP"} · Reg {clinicalReport.doctorRegNoSnapshot || "—"} · SHA-256 {clinicalReport.contentSha256.slice(0, 16)}…
                  </div>
                )}
              </div>
            </div>
          )}

          {booking.rating && (
            <div className="flex items-center gap-2 text-sm">
              <span className="flex">
                {Array.from({ length: 5 }, (_, i) => (
                  <Star
                    key={i}
                    className={cn("size-4", i < booking.rating!.score ? "fill-foreground text-foreground" : "text-border")}
                  />
                ))}
              </span>
              {booking.rating.comment && <span className="text-muted-foreground">&ldquo;{booking.rating.comment}&rdquo;</span>}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

function noteBeyondTitle(note: string | undefined, title: string): string {
  if (!note) return "";
  return note.toLowerCase().startsWith(title.toLowerCase()) ? note.slice(title.length).trim() : note;
}

function TimelineList({ booking }: { booking: Booking }) {
  const entries = [...(booking.timeline ?? [])].reverse();
  return (
    <Panel title="Activity log" description={`${entries.length} events`} icon={<History />}>
      <ol className="px-5 py-4">
        {entries.map((e, idx) => {
          const meta = STATUS_META[e.status];
          const Icon = meta.icon;
          const last = idx === entries.length - 1;
          const note = noteBeyondTitle(e.note, HISTORY_LABEL[e.status]);
          return (
            <li key={`${e.status}-${e.at}-${idx}`} className="relative flex gap-3">
              {!last && <span aria-hidden className="absolute top-8 bottom-0 left-[13px] w-px bg-border" />}
              <span
                className={cn(
                  "relative z-10 mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ring-1 ring-inset [&_svg]:size-3.5",
                  meta.badgeClass,
                )}
              >
                <Icon aria-hidden />
              </span>
              <div className={cn("min-w-0 flex-1 pt-1", !last && "pb-4")}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-[13px] font-medium">{HISTORY_LABEL[e.status]}</span>
                  <span className="text-xs text-muted-foreground tabular-nums" title={formatDateTime(e.at)}>
                    {formatDateTime(e.at)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {note}
                  {note && e.by ? " · " : ""}
                  {e.by ? `by ${e.by}` : ""}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-24 w-full rounded-[14px]" />
      <div className="grid gap-5 lg:grid-cols-3">
        <Skeleton className="h-80 rounded-[14px] lg:col-span-2" />
        <Skeleton className="h-80 rounded-[14px]" />
      </div>
    </div>
  );
}

export function BookingDetail({ id }: { id: string }) {
  const { booking, error, errorStatus, loading, setBooking, reload } = useBooking(id);
  const catalog = useAdminResource<{ packages: Package[]; services: Service[] }>("/admin/packages");
  const nurseLoc = useNurseLocation(booking?.status === "en_route" || booking?.status === "arrived" ? id : null, booking?.nurseLocation);
  const [assignOpen, setAssignOpen] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [collectOpen, setCollectOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [breakGlassOpen, setBreakGlassOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [rxPreviewOpen, setRxPreviewOpen] = useState(false);
  const [breakGlass, setBreakGlass] = useState<BreakGlassSession | null>(null);
  useNow(30_000);

  const lockNow = useCallback(() => {
    setBreakGlass((cur) => {
      if (cur) toast.info("Clinical view re-locked (Tier-2 PHI masked)");
      return null;
    });
  }, []);

  const back = (
    <Link
      href="/admin/bookings"
      className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      All bookings
    </Link>
  );

  if (loading) return <DetailSkeleton />;
  if (!booking) {
    return (
      <>
        {back}
        {errorStatus === 404 ? (
          <EmptyState icon={<ClipboardList />} title="Booking not found" body="It may have been removed, or the link is wrong." />
        ) : (
          <ErrorState message={error ?? "Couldn't load this booking."} onRetry={reload} />
        )}
      </>
    );
  }

  const b = booking;
  const nurse = populated(b.nurse);
  const doctor = populated(b.doctor);
  const customer = populated(b.customer);
  const canAssign = ASSIGNABLE_STATUSES.includes(b.status);
  const canReschedule = RESCHEDULABLE_STATUSES.includes(b.status);
  const canCancel = CANCELLABLE_STATUSES.includes(b.status);
  const canCollectPayment = b.status !== "cancelled" && (b.payment?.status ?? "pending") === "pending";
  const canShareReport = b.status === "completed";
  const showMap = b.status === "en_route" || b.status === "arrived";
  const pkg = catalog.data?.packages.find((p) => p.id === b.packageId);
  const serviceName = (code: string) =>
    catalog.data?.services.find((s) => s.code === code)?.name ?? SERVICE_SHORT[code as keyof typeof SERVICE_SHORT] ?? code;
  const nurseLive = ["en_route", "arrived", "testing", "consult"].includes(b.status);
  const doctorLive = b.status === "consult" || b.status === "reporting";

  return (
    <>
      {back}
      <div className="mb-5 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono text-[28px] leading-none font-semibold tracking-tight">{b.code}</h1>
            <StatusBadge status={b.status} />
            <RedFlagBadge severity={b.highestAlertSeverity} news2Score={b.news2Score} activeAlertsCount={b.activeAlertsCount} />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {b.patient.name} · {b.address.area} · booked {relative(b.createdAt)}
            {b.rescheduledCount ? ` · rescheduled ${b.rescheduledCount}×` : ""}
          </p>
        </div>

        {/* Full Ops Dispatch & Billing Action Bar (Strictly NO Admin Publish Report button!) */}
        <div className="flex shrink-0 flex-wrap gap-2">
          {canCollectPayment && (
            <Button
              size="sm"
              className="h-9 bg-success text-white hover:bg-success/90"
              onClick={() => setCollectOpen(true)}
            >
              <Wallet />
              Mark Payment Collected
            </Button>
          )}
          {canShareReport && (
            <Button size="sm" variant="outline" className="h-9" onClick={() => setShareOpen(true)}>
              <Share2 />
              Share DPDP Report Link
            </Button>
          )}
          {canReschedule && (
            <Button size="sm" variant="outline" className="h-9" onClick={() => setRescheduleOpen(true)}>
              <CalendarClock />
              Reschedule
            </Button>
          )}
          {canAssign && (
            <Button size="sm" className="h-9 px-3.5" onClick={() => setAssignOpen(true)}>
              <UsersRound />
              {b.status === "en_route" ? "Swap Care Team" : b.nurse ? "Reassign Team" : "Assign Team"}
            </Button>
          )}
          {canCancel && (
            <Button
              size="sm"
              variant="outline"
              className="h-9 text-destructive hover:bg-destructive/5 hover:text-destructive"
              onClick={() => setCancelOpen(true)}
            >
              <Ban />
              Cancel
            </Button>
          )}
        </div>
      </div>

      {/* Summary strip + stepper */}
      <div className="mb-5 overflow-hidden rounded-[14px] border border-border bg-card shadow-soft">
        <div className="grid grid-cols-1 divide-y divide-border/70 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-[1.35fr_1.15fr_1fr_1fr] lg:divide-x [&>*]:border-border/70 sm:[&>*:nth-child(-n+2)]:border-b lg:[&>*:nth-child(-n+2)]:border-b-0">
          <Fact label="Visit" icon={b.slot === EXPRESS_SLOT ? <Zap /> : <CalendarClock />}>
            {scheduleLabel(b.scheduledDate, b.slot)}
          </Fact>
          <Fact label="Amount & payment" icon={<IndianRupee />}>
            <span className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">{formatINR(b.amount)}</span>
              <PaymentBadge booking={b} />
            </span>
          </Fact>
          <Fact label={pkg ? "Package" : "Services"} icon={<ClipboardList />}>
            <span className="block truncate">{pkg ? pkg.name : `${b.serviceCodes.length} services`}</span>
          </Fact>
          <Fact label="Booked by" icon={<UserRound />}>
            <span className="block truncate">{customer?.name ?? "Customer"}</span>
          </Fact>
        </div>
        <div className="border-t border-border/70 px-5 pt-5 pb-4">
          <BookingStepper booking={b} />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-5 lg:col-span-2">
          <Tier1SafetyCard booking={b} onViewRx={() => setRxPreviewOpen(true)} />

          {showMap && (
            <Panel
              title={b.status === "en_route" ? "Nurse on the way" : "Nurse at the patient's home"}
              description={
                b.status === "arrived"
                  ? `Arrived ${relative(b.timeline.findLast((e) => e.status === "arrived")?.at)}`
                  : nurseLoc?.at
                    ? `Location updated ${relative(nurseLoc.at)}`
                    : "Waiting for the nurse's first location update"
              }
              icon={<Navigation />}
              action={
                <span className="inline-flex items-center gap-1.5 rounded-full bg-background px-2 py-0.5 text-[10.5px] font-medium text-foreground ring-1 ring-border ring-inset">
                  <span className="live-dot size-1.5 text-signal" />
                  Live
                </span>
              }
            >
              <div className="p-3">
                <LiveMap
                  home={{ lat: b.address.lat, lng: b.address.lng, label: b.patient.name }}
                  nurse={b.status === "arrived" ? { lat: b.address.lat, lng: b.address.lng } : nurseLoc}
                  nurseName={nurse?.name}
                  height={320}
                  dense
                  className="rounded-xl"
                />
              </div>
            </Panel>
          )}

          <ClinicalRecordSection
            booking={b}
            breakGlass={breakGlass}
            onRequestUnlock={() => setBreakGlassOpen(true)}
            onLockNow={lockNow}
          />

          <TimelineList booking={b} />
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Patient & Address" icon={<Home />}>
            <div className="flex flex-col gap-4 p-5">
              <div className="flex items-center gap-3">
                <UserAvatar name={b.patient.name} size="lg" />
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold">{b.patient.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {b.patient.age} yrs · {GENDER[b.patient.gender] ?? b.patient.gender} · {RELATION[b.patient.relation] ?? "Self"}
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-2.5 text-[13px]">
                <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 leading-relaxed">
                  <div className="font-medium">{b.address.label}</div>
                  <div className="text-muted-foreground">
                    {b.address.line1}, {b.address.area}, {b.address.city} {b.address.pincode}
                  </div>
                  {b.address.landmark && (
                    <div className="mt-0.5 text-xs text-muted-foreground">Landmark: {b.address.landmark}</div>
                  )}
                </div>
              </div>
              {customer && (
                <div className="grid gap-1.5 rounded-xl bg-muted/50 px-3.5 py-3 text-[13px]">
                  <FieldLabel>Account holder</FieldLabel>
                  <div className="font-medium">{customer.name}</div>
                  {customer.phone && (
                    <a href={`tel:${customer.phone}`} className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
                      <Phone className="size-3.5" />
                      {formatPhone(customer.phone)}
                    </a>
                  )}
                  {customer.email && (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <Mail className="size-3.5" />
                      {customer.email}
                    </span>
                  )}
                </div>
              )}
              {b.notes && (
                <div className="text-[13px]">
                  <FieldLabel>Booking notes</FieldLabel>
                  <p className="mt-1 leading-relaxed text-foreground/85">{b.notes}</p>
                </div>
              )}
            </div>
          </Panel>

          <Panel
            title="Care team"
            icon={<UsersRound />}
            action={
              canAssign ? (
                <Button size="sm" variant="outline" onClick={() => setAssignOpen(true)}>
                  {b.nurse ? "Reassign" : "Assign"}
                </Button>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-2.5 p-4">
              <StaffCard person={nurse} role="Nurse" live={nurseLive} closed={b.status === "cancelled"} />
              <StaffCard person={doctor} role="Doctor" live={doctorLive} closed={b.status === "cancelled"} />
            </div>
          </Panel>

          <Panel title="Order & Billing" icon={<BadgeCheck />}>
            <div className="flex flex-col gap-3 p-5 text-[13px]">
              {pkg && (
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{pkg.name}</span>
                  <span className="text-muted-foreground line-through tabular-nums">{formatINR(pkg.mrp)}</span>
                </div>
              )}
              <ul className="grid gap-1.5">
                {b.serviceCodes.map((c) => (
                  <li key={c} className="flex items-center gap-2 text-muted-foreground">
                    <span className="size-1 rounded-full bg-muted-foreground/60" />
                    {serviceName(c)}
                  </li>
                ))}
              </ul>
              <div className="flex items-baseline justify-between border-t border-border/70 pt-3">
                <span className="font-medium">Total</span>
                <span className="text-base font-semibold tabular-nums">{formatINR(b.amount)}</span>
              </div>
              {b.payment?.txnId && (
                <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                  <div className="flex items-baseline justify-between gap-3">
                    <span>Ref {b.payment.txnId}</span>
                    {b.payment.paidAt && <span>{formatDateTime(b.payment.paidAt)}</span>}
                  </div>
                  {b.payment.collectedBy && <span>Collected by {b.payment.collectedBy}</span>}
                </div>
              )}
              {canCollectPayment && (
                <Button
                  size="sm"
                  className="mt-1 w-full bg-success text-white hover:bg-success/90"
                  onClick={() => setCollectOpen(true)}
                >
                  <Wallet />
                  Mark Payment Collected
                </Button>
              )}
            </div>
          </Panel>
        </div>
      </div>

      <AssignDialog booking={b} open={assignOpen} onOpenChange={setAssignOpen} onAssigned={setBooking} />
      <RescheduleDialog booking={b} open={rescheduleOpen} onOpenChange={setRescheduleOpen} onRescheduled={setBooking} />
      <CollectPaymentDialog booking={b} open={collectOpen} onOpenChange={setCollectOpen} onCollected={setBooking} />
      <CancelDialog booking={b} open={cancelOpen} onOpenChange={setCancelOpen} onCancelled={setBooking} />
      <BreakGlassDialog
        bookingId={b.id}
        bookingCode={b.code}
        open={breakGlassOpen}
        onOpenChange={setBreakGlassOpen}
        onUnlocked={(session) => setBreakGlass(session)}
      />
      <ShareReportDialog
        bookingId={b.id}
        bookingCode={b.code}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />
      <FilePreviewDialog
        fileId={b.prescriptionFileId ?? null}
        open={rxPreviewOpen}
        onOpenChange={setRxPreviewOpen}
        title={`Prescription · ${b.code}`}
      />
    </>
  );
}
