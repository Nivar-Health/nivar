"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  CalendarCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  FileCheck2,
  FlaskConical,
  HeartPulse,
  Info,
  Loader2,
  Pill,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Sparkles,
  Stethoscope,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/logo";
import {
  AveragedVitalsStrip,
  PrescriptionTimetable,
  ReturnPrecautionsBox,
  VerifiedRecordPill,
} from "@/components/doctor/prescription-blocks";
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
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateLong, formatTime, relative } from "@/lib/format";
import { classifyPrescriptionItem, validatePrescriptionList } from "@/lib/tpg-formulary";
import { populated, type Booking, type TelemedConsent } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  ADVICE_TEMPLATES,
  DIAGNOSIS_PICKS,
  DIAGNOSTIC_ORDER_CHIPS,
  FOLLOW_UP_PICKS,
  ICD10_CATALOG,
  MEDICINES,
  RN_ORDER_CHIPS,
  ROUTES,
  SOAP_TEMPLATES,
  frequencyLabel,
  suggestedDiagnoses,
  type SoapTemplate,
} from "./clinical";
import { useNow } from "./hooks";
import { newRow, type ReportDraft, type RxRow, type SaveState } from "./use-report-draft";
import { vitalRows } from "./vitals";

export type ClinicalTab = "soap" | "erx" | "orders";

// ---------------------------------------------------------------------------
// Quick-Pick Constants for Fast Indian e-Rx Entry
// ---------------------------------------------------------------------------

const INDIAN_SCHEDULE_PILLS = [
  { value: "BD", pattern: "1-0-1", sub: "BD" },
  { value: "OD", pattern: "1-0-0", sub: "OD" },
  { value: "HS", pattern: "0-0-1", sub: "HS" },
  { value: "TDS", pattern: "1-1-1", sub: "TDS" },
  { value: "SOS", pattern: "SOS", sub: "As needed" },
  { value: "STAT", pattern: "STAT", sub: "Now" },
  { value: "Once a week", pattern: "1/wk", sub: "Weekly" },
] as const;

const MEAL_TIMING_PILLS = ["After food", "Before food", "Empty stomach", "At bedtime"] as const;

const DURATION_QUICK_CHIPS = ["3 days", "5 days", "7 days", "14 days", "30 days"] as const;

// ---------------------------------------------------------------------------
// Small UI Helpers
// ---------------------------------------------------------------------------

function FieldLabel({
  htmlFor,
  children,
  action,
  hint,
}: {
  htmlFor?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
      <label htmlFor={htmlFor} className="text-xs font-semibold text-foreground">
        {children}
        {hint && <span className="ml-1.5 font-normal text-muted-foreground">{hint}</span>}
      </label>
      {action}
    </div>
  );
}

function Chip({
  active,
  suggested,
  onClick,
  children,
}: {
  active?: boolean;
  suggested?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors outline-none focus-ring",
        active
          ? "border-primary bg-primary text-white"
          : suggested
            ? "border-primary/40 bg-[#E6F4F3]/70 text-[#014C5E] hover:bg-[#E6F4F3]"
            : "border-border bg-background text-foreground/80 hover:border-foreground/40 hover:bg-muted hover:text-foreground",
      )}
    >
      {suggested && !active && <Sparkles className="size-3 text-primary" aria-hidden />}
      {active && <Check className="size-3" />}
      {children}
    </button>
  );
}

function SaveIndicator({ state, restoredLocal }: { state: SaveState; restoredLocal: boolean }) {
  const now = useNow(15_000, state.kind === "saved");
  void now;
  switch (state.kind) {
    case "saving":
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Syncing...
        </span>
      );
    case "saved":
      return (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Check className="size-3.5 text-success" /> Saved {relative(state.at)}
        </span>
      );
    case "dirty":
      return (
        <span className="text-muted-foreground">
          {restoredLocal ? "Recovered draft" : "Autosaving..."}
        </span>
      );
    case "error":
      return (
        <span className="flex items-center gap-1.5 text-destructive">
          <CloudOff className="size-3.5" /> {state.message}
        </span>
      );
    default:
      return <span className="text-muted-foreground">Autosave active</span>;
  }
}

const selectClass =
  "h-8 w-full min-w-0 appearance-none rounded-lg border border-input bg-card pr-6 pl-2 text-xs outline-none focus-visible:border-ring focus-ring";

const inputClass = "h-8 bg-card text-xs";

// ---------------------------------------------------------------------------
// Auto-insert findings helper (includes multi-reading averages provenance!)
// ---------------------------------------------------------------------------

function findingsText(booking: Booking, ecgRhythm: string, ecgInterpretation: string, stethInterpretation: string): string {
  const parts: string[] = [];
  const rows = vitalRows(booking.vitals).filter((r) => r.value !== null);
  if (rows.length) {
    parts.push(
      `Vitals: ${rows
        .map((r) => {
          const avgNote = r.breakdown ? ` (${r.breakdown})` : "";
          const flagNote = r.critical
            ? " [CRITICAL]"
            : r.assessment && r.assessment.level !== "normal"
              ? ` [${r.assessment.label}]`
              : "";
          return `${r.shortLabel} ${r.value}${/^[%°]/.test(r.unit) ? "" : " "}${r.unit}${avgNote}${flagNote}`;
        })
        .join("; ")}.`,
    );
  }
  if (booking.ecg) {
    const interp = ecgInterpretation.trim() || ecgRhythm.trim();
    parts.push(
      interp
        ? `ECG (${Math.round(booking.ecg.heartRate)} bpm): ${interp.replace(/\.?$/, ".")}`
        : `ECG captured at ${Math.round(booking.ecg.heartRate)} bpm (awaiting doctor interpretation).`,
    );
  }
  const steth = stethInterpretation.trim() || booking.stethoscope?.findings?.trim();
  if (steth) parts.push(`Auscultation: ${steth.replace(/\.?$/, ".")}`);
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// TPG 2020 e-Rx Schedule Badge + De-Bloated Medicine Card Builder
// ---------------------------------------------------------------------------

function TpgBadge({ schedule }: { schedule: ReturnType<typeof classifyPrescriptionItem>["schedule"] }) {
  switch (schedule) {
    case "prohibited":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border-2 border-[#DC2626] bg-[#FDE8E8] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#9B1C1C] uppercase">
          <Ban className="size-3" aria-hidden /> Schedule X — Blocked
        </span>
      );
    case "injectable":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#D97706] bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
          <AlertTriangle className="size-3" aria-hidden /> Injectable (§4.3 RN)
        </span>
      );
    case "list_b":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#3B82F6]/45 bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#1E40AF]">
          List B · Chronic
        </span>
      );
    case "list_o":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#16A34A]/35 bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
          List O · OTC
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#147A74]/35 bg-[#E6F4F3] px-2 py-0.5 text-[10px] font-semibold text-[#0F5C58]">
          List A · Video Rx
        </span>
      );
  }
}

function RxBuilder({
  rows,
  onChange,
  listId,
  hasBedsideRn,
}: {
  rows: RxRow[];
  onChange: (rows: RxRow[]) => void;
  listId: string;
  hasBedsideRn: boolean;
}) {
  const [quickMed, setQuickMed] = useState("");
  const [showTpgInfo, setShowTpgInfo] = useState(false);

  const update = (key: string, patch: Partial<RxRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: string) => onChange(rows.filter((r) => r.key !== key));

  const addQuickMedicine = (medName?: string) => {
    const raw = (medName ?? quickMed).trim();
    const isInj = /^inj\.?\s/i.test(raw);
    onChange([
      ...rows,
      newRow({
        medicine: raw,
        dosage: isInj ? "1 amp" : "1 tab",
        route: isInj ? "IV" : "PO",
        frequency: isInj ? "STAT" : "BD",
        timing: isInj ? "" : "After food",
        duration: isInj ? "Single dose" : "5 days",
      }),
    ]);
    setQuickMed("");
  };

  return (
    <div className="flex flex-col gap-3">
      <datalist id={listId}>
        {MEDICINES.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      {/* Section Header + Compact TPG Guardrail Info Toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Pill className="size-4 text-primary" aria-hidden />
          <h3 className="text-xs font-bold tracking-wide text-foreground uppercase">
            e-Prescription ({rows.filter((r) => r.medicine.trim()).length})
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setShowTpgInfo((v) => !v)}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Info className="size-3" aria-hidden />
          TPG 2020 Rules
        </button>
      </div>

      {showTpgInfo && (
        <div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
          <strong className="font-semibold text-foreground">TPG 2020 Formulary Guardrails:</strong> Schedule X / NDPS
          narcotics &amp; sedatives are hard-blocked. List A requires video mode; List B advises follow-up review;
          IV/IM/SC injectables require Nivar RN bedside attestation (§4.3).
        </div>
      )}

      {/* Fast Quick-Add Medicine Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          addQuickMedicine();
        }}
        className="flex gap-1.5"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            list={listId}
            value={quickMed}
            onChange={(e) => setQuickMed(e.target.value)}
            placeholder="Quick-add medicine (e.g. Paracetamol 650 mg, Amlodipine 5 mg)..."
            aria-label="Quick-add medicine"
            className="h-9 bg-card pl-8 text-xs"
          />
        </div>
        <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0 px-3 text-xs font-semibold">
          <Plus className="size-3.5" /> Add
        </Button>
      </form>

      {/* Medicine Cards */}
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-5 text-center">
          <p className="text-xs text-muted-foreground">
            Search &amp; add a medicine above, or skip to Advice / Lab Orders if no medication is needed.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => addQuickMedicine("")}
            className="mt-2.5 h-8 text-xs"
          >
            <Plus className="size-3.5" /> Add blank medication row
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {rows.map((r, i) => {
            const hasText = Boolean(r.medicine.trim() || r.genericName.trim());
            const cls = hasText ? classifyPrescriptionItem(r) : null;
            return (
              <li
                key={r.key}
                className={cn(
                  "flex flex-col gap-2.5 rounded-xl border p-3",
                  cls?.blocked
                    ? "border-2 border-[#DC2626] bg-[#FDE8E8]/55"
                    : cls?.requiresRnAttestation
                      ? "border-[#D97706]/60 bg-[#FEF3C7]/25"
                      : "border-border bg-card shadow-2xs",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#014C5E]">Rx #{i + 1}</span>
                  <div className="flex items-center gap-1.5">
                    {cls && <TpgBadge schedule={cls.schedule} />}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove medicine ${i + 1}`}
                      onClick={() => remove(r.key)}
                      className="size-7 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Medicine Name + Generic + Dose + Route */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Input
                    aria-label={`Medicine ${i + 1}`}
                    list={listId}
                    value={r.medicine}
                    autoFocus={!r.medicine && i === rows.length - 1}
                    placeholder="Medicine / Brand (e.g. Paracetamol 650 mg)"
                    onChange={(e) => update(r.key, { medicine: e.target.value })}
                    className={cn(inputClass, "font-semibold")}
                  />
                  <Input
                    aria-label="Generic name"
                    value={r.genericName}
                    placeholder="Generic salt (TPG recommended)"
                    onChange={(e) => update(r.key, { genericName: e.target.value })}
                    className={inputClass}
                  />
                </div>

                {/* 1-Tap Indian Dosage Schedule Pills (1-0-1, 1-0-0, 0-0-1, 1-1-1, SOS) */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[10.5px] font-semibold text-muted-foreground">
                    Dosage Schedule (Morning – Afternoon – Night)
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {INDIAN_SCHEDULE_PILLS.map((sched) => {
                      const active = r.frequency === sched.value;
                      return (
                        <button
                          key={sched.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => update(r.key, { frequency: sched.value })}
                          className={cn(
                            "inline-flex h-7 items-center gap-1 rounded-lg border px-2 font-mono text-[11px] font-bold transition-colors outline-none focus-ring",
                            active
                              ? "border-primary bg-primary text-white"
                              : "border-border bg-background text-foreground hover:border-primary/40 hover:bg-[#E6F4F3]/60",
                          )}
                        >
                          <span>{sched.pattern}</span>
                          <span className={cn("font-sans text-[10px] font-medium", active ? "text-white/80" : "text-muted-foreground")}>
                            {sched.sub}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Meal Timing Pills + Dose / Route / Duration */}
                <div className="flex flex-wrap items-center gap-1">
                  {MEAL_TIMING_PILLS.map((t) => {
                    const active = r.timing === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={active}
                        onClick={() => update(r.key, { timing: active ? "" : t })}
                        className={cn(
                          "inline-flex h-6 items-center rounded-full border px-2 text-[10.5px] font-medium transition-colors",
                          active
                            ? "border-[#147A74] bg-[#E6F4F3] font-semibold text-[#014C5E]"
                            : "border-border bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <Input
                    aria-label="Dosage"
                    value={r.dosage}
                    placeholder="Dose (1 tab)"
                    onChange={(e) => update(r.key, { dosage: e.target.value })}
                    className={inputClass}
                  />
                  <div className="relative">
                    <select
                      aria-label="Route"
                      value={r.route}
                      onChange={(e) => update(r.key, { route: e.target.value })}
                      className={selectClass}
                    >
                      {ROUTES.map((rt) => (
                        <option key={rt} value={rt}>
                          {rt}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-muted-foreground" />
                  </div>
                  <Input
                    aria-label="Duration"
                    value={r.duration}
                    placeholder="5 days"
                    onChange={(e) => update(r.key, { duration: e.target.value })}
                    className={inputClass}
                  />
                </div>

                {/* Duration quick-chips */}
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-[10px] font-medium text-muted-foreground">Duration:</span>
                  {DURATION_QUICK_CHIPS.map((dur) => (
                    <button
                      key={dur}
                      type="button"
                      onClick={() => update(r.key, { duration: dur })}
                      className={cn(
                        "rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                        r.duration === dur
                          ? "border-primary bg-primary/10 font-semibold text-primary"
                          : "border-border bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {dur}
                    </button>
                  ))}
                </div>

                <Input
                  aria-label="Special instructions"
                  value={r.notes}
                  placeholder="Optional patient instructions (e.g. Take with warm water; stop if rash)"
                  onChange={(e) => update(r.key, { notes: e.target.value })}
                  className={inputClass}
                />

                {/* Regulatory Callouts */}
                {cls?.blocked && (
                  <div role="alert" className="flex items-start gap-2 rounded-lg bg-[#DC2626] px-2.5 py-2 text-[11px] font-medium text-white">
                    <Ban className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>
                      <strong>Hard Blocked:</strong> {cls.reason} Remove this medication to publish.
                    </span>
                  </div>
                )}

                {cls && !cls.blocked && cls.requiresRnAttestation && (
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#D97706]/50 bg-white px-2.5 py-2 text-[11px] text-[#92400E]">
                    <input
                      type="checkbox"
                      checked={r.rnAttested}
                      onChange={(e) => update(r.key, { rnAttested: e.target.checked })}
                      className="mt-0.5 size-3.5 rounded accent-[#D97706]"
                    />
                    <span>
                      <strong>TPG 2020 §4.3 RN-Present Injectable Attestation:</strong> I confirm a qualified Nivar RN
                      is at bedside ({hasBedsideRn ? "RN on-site" : "verify RN presence"}) with 15-min post-dose
                      observation.
                    </span>
                  </label>
                )}

                {cls && !cls.blocked && !cls.requiresRnAttestation && (cls.schedule === "list_a" || cls.schedule === "list_b") && (
                  <p className="text-[11px] text-muted-foreground">{cls.reason}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inline TPG 2020 §4.3 Consent Capture (if Nurse hasn't captured yet)
// ---------------------------------------------------------------------------

function InlineConsentCapture({
  bookingId,
  onRecorded,
}: {
  bookingId: string;
  onRecorded: (b: Booking) => void;
}) {
  const [consentedBy, setConsentedBy] = useState<"patient" | "guardian_proxy">("patient");
  const [language, setLanguage] = useState<"English" | "Kannada" | "Hindi">("English");
  const [saving, setSaving] = useState(false);

  const recordConsent = async () => {
    setSaving(true);
    try {
      const res = await api.post<{ booking: Booking; telemedConsent: TelemedConsent }>(
        `/bookings/${bookingId}/consent`,
        {
          granted: true,
          consentedBy,
          language,
          method: "doctor_verbal",
        },
      );
      onRecorded(res.booking);
      toast.success(
        `TPG §4.3 consent recorded (${language} · ${consentedBy === "patient" ? "Patient" : "Guardian/Proxy"})`,
      );
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't record teleconsult consent."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#D97706]/40 bg-white p-2">
      <select
        aria-label="Consenting party"
        value={consentedBy}
        onChange={(e) => setConsentedBy(e.target.value as "patient" | "guardian_proxy")}
        className="h-7 rounded-md border border-input bg-background px-2 text-[11px] font-medium"
      >
        <option value="patient">Patient</option>
        <option value="guardian_proxy">Guardian / Proxy</option>
      </select>
      <select
        aria-label="Consent language"
        value={language}
        onChange={(e) => setLanguage(e.target.value as "English" | "Kannada" | "Hindi")}
        className="h-7 rounded-md border border-input bg-background px-2 text-[11px] font-medium"
      >
        <option value="English">English</option>
        <option value="Kannada">Kannada</option>
        <option value="Hindi">Hindi</option>
      </select>
      <Button
        type="button"
        size="sm"
        disabled={saving}
        onClick={() => void recordConsent()}
        className="h-7 px-2.5 text-[11px]"
      >
        {saving ? <Loader2 className="size-3 animate-spin" /> : <CheckCircle2 className="size-3" />}
        Record Verbal Consent
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main 3-Step Guided Doctor Clinical & Prescription Wizard (#6, #8)
// ---------------------------------------------------------------------------

export function ReportEditor({
  booking,
  report,
  onBookingUpdated,
  activeTab,
  onTabChange,
  previewOpen,
  onPreviewOpenChange,
  onJumpToEcg,
}: {
  booking: Booking;
  report: ReportDraft;
  onBookingUpdated: (b: Booking) => void;
  activeTab: ClinicalTab;
  onTabChange: (tab: ClinicalTab) => void;
  previewOpen: boolean;
  onPreviewOpenChange: (open: boolean) => void;
  onJumpToEcg?: () => void;
}) {
  const { user } = useAuth();
  const { draft, setDraft, saveState, restoredLocal, canDraft, canPublish, flush, publish, busy } = report;

  // Progressive disclosure toggles (keeps form lean & uncluttered!)
  const [showMoreDx, setShowMoreDx] = useState(false);
  const [icdOpen, setIcdOpen] = useState(false);
  const [icdQuery, setIcdQuery] = useState("");
  const [detailedSoapOpen, setDetailedSoapOpen] = useState(() =>
    Boolean(draft.soap.hpi.trim() || draft.soap.assessment.trim() || draft.soap.plan.trim()),
  );
  const [labsOpen, setLabsOpen] = useState(() => draft.diagnosticOrders.length > 0);
  const [rnOrdersOpen, setRnOrdersOpen] = useState(() => draft.rnOrders.length > 0);
  const [checklistExpanded, setChecklistExpanded] = useState(false);

  const [customLab, setCustomLab] = useState("");
  const [customRnOrder, setCustomRnOrder] = useState("");
  const [adviceText, setAdviceText] = useState("");
  const [diagnosisError, setDiagnosisError] = useState(false);

  const bodyRef = useRef<HTMLDivElement>(null);
  const diagnosisRef = useRef<HTMLInputElement>(null);
  const ids = {
    diagnosis: useId(),
    cc: useId(),
    summary: useId(),
    hpi: useId(),
    exam: useId(),
    assessment: useId(),
    plan: useId(),
    followUp: useId(),
    advice: useId(),
    rx: useId(),
  };

  const suggestions = useMemo(() => suggestedDiagnoses(booking), [booking]);
  const customer = populated(booking.customer);
  const nurse = populated(booking.nurse);
  const hasBedsideRn = Boolean(booking.nurse && ["arrived", "testing", "consult"].includes(booking.status));

  // Prioritize vitals-suggested diagnoses in top 4 chips
  const orderedDxPicks = useMemo(() => {
    const sug = DIAGNOSIS_PICKS.filter((d) => suggestions.has(d));
    const rest = DIAGNOSIS_PICKS.filter((d) => !suggestions.has(d));
    return [...sug, ...rest];
  }, [suggestions]);

  const medicines = useMemo(() => draft.prescription.filter((r) => r.medicine.trim()), [draft.prescription]);
  const rxValidation = useMemo(
    () =>
      validatePrescriptionList(
        medicines.map((r) => ({
          medicine: r.medicine,
          genericName: r.genericName || undefined,
          dosage: r.dosage,
          frequency: r.frequency,
          duration: r.duration,
          route: r.route || undefined,
          timing: r.timing || undefined,
          notes: r.notes || undefined,
          rnAttested: r.rnAttested,
        })),
      ),
    [medicines],
  );

  // TPG 2020 Pre-Publish Readiness Verification (accepts MBBS alone!)
  const doctorReg = (user?.registrationNo ?? "").trim();
  const doctorQuals = (user?.qualifications ?? "").trim();
  const rmpVerified = Boolean(doctorReg && doctorQuals);
  const consentRecorded = Boolean(booking.telemedConsent?.granted);
  const hasCapturedEcg = Boolean(
    booking.ecg && (booking.ecg.captured || booking.ecg.capturedAt || booking.ecg.samples?.length),
  );
  const ecgReady = !hasCapturedEcg || (draft.ecgSignedOff && Boolean(draft.ecgInterpretation.trim()));
  const diagnosisReady = Boolean(draft.diagnosis.trim());
  const rxSafe = rxValidation.valid;

  const publishBlockers: string[] = [];
  if (!rmpVerified) publishBlockers.push("RMP registration number & qualification (e.g. MBBS) missing on profile");
  if (!consentRecorded) publishBlockers.push("TPG 2020 §4.3 explicit telemedicine consent not recorded");
  if (!ecgReady) publishBlockers.push("Captured ECG requires doctor interpretation & explicit sign-off");
  if (!diagnosisReady) publishBlockers.push("Diagnosis is required before signing");
  if (!rxSafe) publishBlockers.push("Prohibited Schedule X / NDPS medication must be removed");

  const filteredIcd = useMemo(() => {
    const q = icdQuery.trim().toLowerCase();
    if (!q) return ICD10_CATALOG.slice(0, 6);
    return ICD10_CATALOG.filter(
      (c) => c.code.toLowerCase().includes(q) || c.label.toLowerCase().includes(q),
    ).slice(0, 8);
  }, [icdQuery]);

  const goStep = (next: ClinicalTab) => {
    onTabChange(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  const applyTemplate = (tpl: SoapTemplate) => {
    setDraft((d) => ({
      ...d,
      diagnosis: tpl.diagnosis,
      summary: d.summary.trim() ? d.summary : `${tpl.soap.assessment ?? ""} ${tpl.soap.plan ?? ""}`.trim(),
      icd10Codes: Array.from(new Set([...d.icd10Codes, ...tpl.icd10Codes])),
      soap: {
        chiefComplaint: tpl.soap.chiefComplaint ?? d.soap.chiefComplaint,
        hpi: tpl.soap.hpi ?? d.soap.hpi,
        examFindings: d.soap.examFindings.trim()
          ? `${d.soap.examFindings.trim()}\n${tpl.soap.examFindings ?? ""}`
          : (tpl.soap.examFindings ?? ""),
        assessment: tpl.soap.assessment ?? d.soap.assessment,
        plan: tpl.soap.plan ?? d.soap.plan,
      },
      advice: Array.from(new Set([...d.advice, ...tpl.advice])),
      followUp: tpl.followUp,
      followUpNeeded: tpl.followUpNeeded,
      emergencyReferral: Boolean(tpl.emergencyReferral || d.emergencyReferral),
      diagnosticOrders: tpl.diagnosticOrders
        ? [
            ...d.diagnosticOrders,
            ...tpl.diagnosticOrders.filter((o) => !d.diagnosticOrders.some((x) => x.test === o.test)),
          ]
        : d.diagnosticOrders,
      rnOrders: tpl.rnOrders
        ? [
            ...d.rnOrders,
            ...tpl.rnOrders.filter((o) => !d.rnOrders.some((x) => x.instruction === o.instruction)),
          ]
        : d.rnOrders,
    }));
    if (tpl.diagnosticOrders?.length) setLabsOpen(true);
    setDiagnosisError(false);
    toast.success(`Applied "${tpl.label}" clinical template`);
  };

  const toggleIcd = (code: string) => {
    setDraft((d) => ({
      ...d,
      icd10Codes: d.icd10Codes.includes(code)
        ? d.icd10Codes.filter((c) => c !== code)
        : [...d.icd10Codes, code],
    }));
  };

  const toggleLabOrder = (test: string, priority: "routine" | "urgent" = "routine") => {
    setDraft((d) => {
      const exists = d.diagnosticOrders.some((o) => o.test.toLowerCase() === test.toLowerCase());
      return {
        ...d,
        diagnosticOrders: exists
          ? d.diagnosticOrders.filter((o) => o.test.toLowerCase() !== test.toLowerCase())
          : [...d.diagnosticOrders, { test, priority }],
      };
    });
  };

  const toggleLabPriority = (test: string) => {
    setDraft((d) => ({
      ...d,
      diagnosticOrders: d.diagnosticOrders.map((o) =>
        o.test === test ? { ...o, priority: o.priority === "urgent" ? "routine" : "urgent" } : o,
      ),
    }));
  };

  const addAdvice = (raw: string) => {
    const v = raw.trim();
    if (!v) return;
    setDraft((d) =>
      d.advice.some((a) => a.toLowerCase() === v.toLowerCase()) ? d : { ...d, advice: [...d.advice, v] },
    );
  };

  const autoFillFindings = () => {
    const text = findingsText(booking, draft.ecgRhythm, draft.ecgInterpretation, draft.stethInterpretation);
    if (!text) {
      toast.info("No vitals or device readings recorded yet.");
      return;
    }
    setDraft((d) => ({
      ...d,
      summary: d.summary.trim() ? `${d.summary.trim()}\n${text}` : text,
      soap: {
        ...d.soap,
        examFindings: d.soap.examFindings.trim() ? `${d.soap.examFindings.trim()}\n${text}` : text,
      },
    }));
    toast.success("Inserted averaged vitals & telemetry findings");
  };

  const confirmPublish = async () => {
    if (!draft.diagnosis.trim()) {
      setDiagnosisError(true);
      goStep("soap");
      window.setTimeout(() => diagnosisRef.current?.focus(), 60);
      return;
    }
    const res = await publish();
    if (res.ok) {
      const hasCapturedSteth = Boolean(
        (booking.stethoscope &&
          (booking.stethoscope.captured ||
            booking.stethoscope.capturedAt ||
            booking.stethoscope.samples?.length ||
            booking.stethoscope.findings?.trim())) ||
          draft.stethInterpretation.trim(),
      );
      trackEvent(ANALYTICS_EVENTS.REPORT_PUBLISHED, {
        has_ecg: hasCapturedEcg,
        has_steth: hasCapturedSteth,
        rx_item_count: medicines.length,
        follow_up_needed: Boolean(draft.followUpNeeded || draft.followUp.trim()),
      });
      onPreviewOpenChange(false);
    }
  };

  const canSkipToReview = diagnosisReady && rxSafe && activeTab !== "orders";
  const allChecksPass = publishBlockers.length === 0;

  // Clean preview summary text matching backend `composeSummary`
  const previewSummaryText = useMemo(() => {
    if (draft.summary.trim()) return draft.summary.trim();
    const parts: string[] = [];
    if (draft.soap.chiefComplaint.trim()) parts.push(`Chief complaint: ${draft.soap.chiefComplaint.trim()}`);
    if (draft.soap.assessment.trim()) parts.push(`Assessment: ${draft.soap.assessment.trim()}`);
    if (draft.soap.plan.trim()) parts.push(`Plan: ${draft.soap.plan.trim()}`);
    return parts.join("\n");
  }, [draft.summary, draft.soap]);

  return (
    <section
      className="flex h-full min-h-0 flex-col rounded-2xl border bg-card shadow-soft"
      aria-label="Guided clinical assessment and prescription wizard"
    >
      {/* Top 3-Step Clickable Wizard Progress Bar */}
      <div className="flex flex-col gap-2 border-b bg-[#F6FAFB]/70 px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <ol role="tablist" aria-label="Clinical documentation steps" className="grid flex-1 grid-cols-3 gap-1.5">
            {(
              [
                {
                  id: "soap" as const,
                  num: 1,
                  label: "Assessment",
                  done: diagnosisReady && ecgReady,
                  issue: false,
                },
                {
                  id: "erx" as const,
                  num: 2,
                  label: "Prescription",
                  done: rxSafe && (medicines.length > 0 || draft.advice.length > 0),
                  issue: !rxSafe,
                  count: medicines.length || undefined,
                },
                {
                  id: "orders" as const,
                  num: 3,
                  label: "Review & Publish",
                  done: allChecksPass,
                  issue: publishBlockers.length > 0 && activeTab === "orders",
                  count: publishBlockers.length || undefined,
                },
              ]
            ).map((step) => {
              const active = activeTab === step.id;
              return (
                <li key={step.id} className="min-w-0">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => goStep(step.id)}
                    className={cn(
                      "flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition-all outline-none focus-ring",
                      active
                        ? "border-primary bg-primary text-white shadow-2xs"
                        : step.issue
                          ? "border-[#DC2626]/50 bg-[#FDE8E8]/70 text-[#9B1C1C] hover:bg-[#FDE8E8]"
                          : step.done
                            ? "border-[#16A34A]/35 bg-[#ECFDF5]/80 text-[#166534] hover:bg-[#ECFDF5]"
                            : "border-border bg-card text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold tabular-nums",
                        active
                          ? "bg-white/20 text-white"
                          : step.issue
                            ? "bg-[#DC2626] text-white"
                            : step.done
                              ? "bg-[#16A34A] text-white"
                              : "bg-muted text-foreground",
                      )}
                    >
                      {step.issue ? "!" : step.done && !active ? <Check className="size-3" /> : step.num}
                    </span>
                    <span className="truncate">{step.label}</span>
                    {step.id === "erx" && step.count ? (
                      <span
                        className={cn(
                          "hidden rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums sm:inline",
                          active ? "bg-white/20 text-white" : "bg-muted text-foreground",
                        )}
                      >
                        {step.count}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Utility sub-row: Draft status + Fast "Skip to Review" link */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          {!canDraft ? (
            <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 font-semibold text-[#92400E]">
              Local draft (auto-syncs when tests start)
            </span>
          ) : (
            <span className="text-muted-foreground">
              {activeTab === "soap"
                ? "Step 1 of 3 · Capture chief complaint, diagnosis & findings"
                : activeTab === "erx"
                  ? "Step 2 of 3 · Add medicines, lab tests, advice & follow-up"
                  : "Step 3 of 3 · Verify TPG 2020 readiness, preview patient Rx & sign"}
            </span>
          )}
          {canSkipToReview && (
            <button
              type="button"
              onClick={() => goStep("orders")}
              className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
            >
              Skip to Review <ArrowRight className="size-3" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Step Body */}
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {/* ================================================================= */}
        {/* STEP 1 — ASSESSMENT & FINDINGS                                    */}
        {/* ================================================================= */}
        {activeTab === "soap" && (
          <div className="flex flex-col gap-4">
            {/* Single-row Horizontally Scrollable Clinical Quick-Templates */}
            <div>
              <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">Quick SOAP templates</p>
              <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {SOAP_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[#147A74]/30 bg-[#E6F4F3]/60 px-2.5 text-[11px] font-semibold text-[#014C5E] transition-colors outline-none hover:bg-[#E6F4F3] focus-ring"
                  >
                    <Wand2 className="size-3 shrink-0" aria-hidden />
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Chief Complaint */}
            <div>
              <FieldLabel htmlFor={ids.cc}>Chief Complaint</FieldLabel>
              <Textarea
                id={ids.cc}
                value={draft.soap.chiefComplaint}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraft((d) => ({ ...d, soap: { ...d.soap, chiefComplaint: v } }));
                }}
                placeholder="Primary presenting symptom & duration (e.g. Fever with cough for 2 days)..."
                className="min-h-[58px] bg-card text-xs leading-relaxed"
              />
            </div>

            {/* Primary Diagnosis + Top 4 Chips + Collapsible ICD-10 */}
            <div>
              <FieldLabel htmlFor={ids.diagnosis} hint="Required to publish">
                Diagnosis
              </FieldLabel>
              <Input
                id={ids.diagnosis}
                ref={diagnosisRef}
                value={draft.diagnosis}
                aria-invalid={diagnosisError || undefined}
                placeholder="e.g. Stage 1 hypertension / Acute viral fever"
                onChange={(e) => {
                  setDiagnosisError(false);
                  const value = e.target.value;
                  setDraft((d) => ({ ...d, diagnosis: value }));
                }}
                className="h-9 bg-card text-sm font-semibold"
              />
              {diagnosisError && (
                <p className="mt-1 flex items-center gap-1 text-xs text-destructive">
                  <AlertCircle className="size-3.5" /> Enter a provisional or confirmed diagnosis before publishing.
                </p>
              )}

              {/* Top 4 Vitals-Smart Chips + More Toggle */}
              <div className="mt-2 flex flex-wrap items-center gap-1">
                {(showMoreDx ? orderedDxPicks : orderedDxPicks.slice(0, 4)).map((d) => (
                  <Chip
                    key={d}
                    active={draft.diagnosis === d}
                    suggested={suggestions.has(d)}
                    onClick={() => {
                      setDiagnosisError(false);
                      setDraft((x) => ({ ...x, diagnosis: x.diagnosis === d ? "" : d }));
                    }}
                  >
                    {d}
                  </Chip>
                ))}
                <button
                  type="button"
                  onClick={() => setShowMoreDx((v) => !v)}
                  className="inline-flex h-7 items-center rounded-full px-2 text-[11px] font-semibold text-primary hover:bg-muted"
                >
                  {showMoreDx ? "Less" : `+${orderedDxPicks.length - 4} more`}
                </button>
              </div>

              {/* Collapsible Searchable ICD-10 Picker */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {draft.icd10Codes.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => toggleIcd(code)}
                    className="inline-flex h-6 items-center gap-1 rounded-md bg-primary px-2 font-mono text-[10.5px] font-semibold text-white"
                  >
                    {code} <X className="size-2.5" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setIcdOpen((v) => !v)}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-dashed border-border bg-muted/40 px-2 text-[11px] font-medium text-foreground hover:bg-muted"
                >
                  <Plus className="size-3" /> {icdOpen ? "Hide ICD-10" : "Add ICD-10 code"}
                </button>
              </div>

              {icdOpen && (
                <div className="mt-2 rounded-xl border border-border bg-muted/30 p-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={icdQuery}
                      onChange={(e) => setIcdQuery(e.target.value)}
                      placeholder="Search ICD-10 (e.g. I10, diabetes, fever, chest pain)..."
                      className="h-8 bg-card pl-8 text-xs"
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {filteredIcd.map((entry) => {
                      const active = draft.icd10Codes.includes(entry.code);
                      return (
                        <button
                          key={entry.code}
                          type="button"
                          onClick={() => toggleIcd(entry.code)}
                          title={entry.label}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors",
                            active
                              ? "border-primary bg-primary text-white"
                              : "border-border bg-card text-foreground hover:bg-muted",
                          )}
                        >
                          <span className="font-mono font-bold">{entry.code}</span>
                          <span className="max-w-[150px] truncate opacity-85">{entry.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Clinical Summary & Bedside Findings + Auto-Fill Button */}
            <div>
              <FieldLabel
                htmlFor={ids.summary}
                action={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px] font-semibold text-primary hover:text-primary"
                    onClick={autoFillFindings}
                  >
                    <Wand2 className="size-3" /> Auto-fill from vitals/ECG
                  </Button>
                }
              >
                Clinical Summary &amp; Findings
              </FieldLabel>
              <Textarea
                id={ids.summary}
                value={draft.summary}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraft((d) => ({ ...d, summary: v }));
                }}
                placeholder="Plain-language patient summary & objective bedside findings (auto-populated from vitals/ECG or SOAP)..."
                className="min-h-[84px] bg-card text-xs leading-relaxed"
              />
            </div>

            {/* Clear Doctor ECG & Stethoscope Sign-Off Status Pill */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#F6FAFB]/80 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    !hasCapturedEcg
                      ? "bg-muted text-muted-foreground"
                      : ecgReady
                        ? "bg-[#ECFDF5] text-[#166534] ring-1 ring-[#16A34A]/30"
                        : "bg-[#FDE8E8] text-[#9B1C1C] ring-1 ring-[#DC2626]/40",
                  )}
                >
                  <HeartPulse className="size-3" aria-hidden />
                  {!hasCapturedEcg
                    ? "ECG: Not captured"
                    : ecgReady
                      ? `ECG Signed (${draft.ecgRhythm || "Reviewed"})`
                      : "ECG sign-off required"}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                    draft.stethInterpretation.trim()
                      ? "bg-[#E6F4F3] text-[#014C5E]"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  <Stethoscope className="size-3" aria-hidden />
                  {draft.stethInterpretation.trim() ? "Stethoscope noted" : "Stethoscope optional"}
                </span>
              </div>
              {hasCapturedEcg && !ecgReady && onJumpToEcg && (
                <button
                  type="button"
                  onClick={onJumpToEcg}
                  className="text-[11px] font-bold text-[#9B1C1C] underline hover:text-[#7F1D1D]"
                >
                  Review &amp; Sign ECG →
                </button>
              )}
            </div>

            {/* Collapsible Optional Full HPI / Exam / Assessment / Plan */}
            <div className="rounded-xl border border-border bg-card">
              <button
                type="button"
                onClick={() => setDetailedSoapOpen((v) => !v)}
                aria-expanded={detailedSoapOpen}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/40 rounded-xl"
              >
                <span>Optional Detailed SOAP (HPI · Exam · Assessment · Plan)</span>
                {detailedSoapOpen ? <ChevronUp className="size-4 text-muted-foreground" /> : <ChevronDown className="size-4 text-muted-foreground" />}
              </button>
              {detailedSoapOpen && (
                <div className="grid gap-3 border-t border-border p-3 sm:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor={ids.hpi}>History of Present Illness (HPI)</FieldLabel>
                    <Textarea
                      id={ids.hpi}
                      value={draft.soap.hpi}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDraft((d) => ({ ...d, soap: { ...d.soap, hpi: v } }));
                      }}
                      placeholder="Onset, progression, negative red flags..."
                      className="min-h-[64px] bg-background text-xs leading-relaxed"
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor={ids.exam}>Objective Exam Findings</FieldLabel>
                    <Textarea
                      id={ids.exam}
                      value={draft.soap.examFindings}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDraft((d) => ({ ...d, soap: { ...d.soap, examFindings: v } }));
                      }}
                      placeholder="Vitals, general exam, telemetry..."
                      className="min-h-[64px] bg-background text-xs leading-relaxed"
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor={ids.assessment}>Clinical Assessment</FieldLabel>
                    <Textarea
                      id={ids.assessment}
                      value={draft.soap.assessment}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDraft((d) => ({ ...d, soap: { ...d.soap, assessment: v } }));
                      }}
                      placeholder="Differential & clinical reasoning..."
                      className="min-h-[64px] bg-background text-xs leading-relaxed"
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor={ids.plan}>Management Plan</FieldLabel>
                    <Textarea
                      id={ids.plan}
                      value={draft.soap.plan}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDraft((d) => ({ ...d, soap: { ...d.soap, plan: v } }));
                      }}
                      placeholder="Therapeutic plan & monitoring..."
                      className="min-h-[64px] bg-background text-xs leading-relaxed"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* STEP 2 — PRESCRIPTION (e-Rx) & CARE PLAN                          */}
        {/* ================================================================= */}
        {activeTab === "erx" && (
          <div className="flex flex-col gap-4">
            {/* Hero: e-Rx Builder with 1-Tap Indian Dosage Schedule Pills */}
            <RxBuilder
              rows={draft.prescription}
              listId={ids.rx}
              hasBedsideRn={hasBedsideRn}
              onChange={(prescription) => setDraft((d) => ({ ...d, prescription }))}
            />

            <div className="h-px bg-border" />

            {/* Diagnostic Lab Order Chips (Collapsible) */}
            <div className="rounded-xl border border-border bg-card">
              <button
                type="button"
                onClick={() => setLabsOpen((v) => !v)}
                aria-expanded={labsOpen}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/40 rounded-xl"
              >
                <span className="inline-flex items-center gap-1.5">
                  <FlaskConical className="size-3.5 text-primary" aria-hidden />
                  Diagnostic &amp; Lab Orders
                  {draft.diagnosticOrders.length > 0 && (
                    <span className="rounded-full bg-[#E6F4F3] px-1.5 py-px text-[10px] font-bold text-[#014C5E] tabular-nums">
                      {draft.diagnosticOrders.length}
                    </span>
                  )}
                </span>
                {labsOpen ? <ChevronUp className="size-4 text-muted-foreground" /> : <ChevronDown className="size-4 text-muted-foreground" />}
              </button>
              {labsOpen && (
                <div className="flex flex-col gap-2 border-t border-border p-3">
                  <div className="flex flex-wrap gap-1.5">
                    {DIAGNOSTIC_ORDER_CHIPS.map((test) => {
                      const active = draft.diagnosticOrders.some((o) => o.test === test);
                      return (
                        <Chip key={test} active={active} onClick={() => toggleLabOrder(test)}>
                          {test}
                        </Chip>
                      );
                    })}
                  </div>
                  {draft.diagnosticOrders.length > 0 && (
                    <ul className="flex flex-col gap-1">
                      {draft.diagnosticOrders.map((o) => (
                        <li
                          key={o.test}
                          className="flex items-center justify-between gap-2 rounded-lg border bg-background px-2.5 py-1.5 text-xs"
                        >
                          <span className="font-medium">{o.test}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleLabPriority(o.test)}
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[10px] font-bold uppercase",
                                o.priority === "urgent"
                                  ? "bg-[#FDE8E8] text-[#9B1C1C]"
                                  : "bg-muted text-muted-foreground",
                              )}
                            >
                              {o.priority ?? "routine"}
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${o.test}`}
                              onClick={() => toggleLabOrder(o.test)}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <X className="size-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!customLab.trim()) return;
                      toggleLabOrder(customLab.trim());
                      setCustomLab("");
                    }}
                    className="flex gap-1.5"
                  >
                    <Input
                      value={customLab}
                      onChange={(e) => setCustomLab(e.target.value)}
                      placeholder="Add custom lab / imaging order..."
                      className={inputClass}
                    />
                    <Button type="submit" variant="outline" size="sm" disabled={!customLab.trim()} className="h-8 px-2.5 text-xs">
                      <Plus className="size-3.5" /> Add
                    </Button>
                  </form>
                </div>
              )}
            </div>

            {/* Patient Advice Templates */}
            <div>
              <FieldLabel htmlFor={ids.advice}>Patient Advice &amp; Precautions</FieldLabel>
              {draft.advice.length > 0 && (
                <ul className="mb-2 flex flex-col gap-1">
                  {draft.advice.map((a, i) => (
                    <li
                      key={`${a}-${i}`}
                      className="flex items-start justify-between gap-2 rounded-lg border bg-background px-2.5 py-1.5 text-xs"
                    >
                      <span>• {a}</span>
                      <button
                        type="button"
                        aria-label={`Remove advice ${i + 1}`}
                        onClick={() => setDraft((d) => ({ ...d, advice: d.advice.filter((_, j) => j !== i) }))}
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addAdvice(adviceText);
                  setAdviceText("");
                }}
                className="flex gap-1.5"
              >
                <Input
                  id={ids.advice}
                  value={adviceText}
                  onChange={(e) => setAdviceText(e.target.value)}
                  placeholder="Add patient advice..."
                  className={inputClass}
                />
                <Button type="submit" variant="outline" size="sm" disabled={!adviceText.trim()} className="h-8 px-2.5 text-xs">
                  <Plus className="size-3.5" /> Add
                </Button>
              </form>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {ADVICE_TEMPLATES.filter((t) => !draft.advice.includes(t))
                  .slice(0, 5)
                  .map((t) => (
                    <Chip key={t} onClick={() => addAdvice(t)}>
                      <Plus className="size-2.5" /> {t}
                    </Chip>
                  ))}
              </div>
            </div>

            {/* Follow-Up Toggle & Timeframe + Emergency Referral */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-[#F6FAFB]/80 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-foreground">
                <input
                  type="checkbox"
                  checked={draft.followUpNeeded}
                  onChange={(e) => setDraft((d) => ({ ...d, followUpNeeded: e.target.checked }))}
                  className="size-4 rounded accent-primary"
                />
                <CalendarCheck className="size-3.5 text-primary" aria-hidden />
                Follow-up nurse / doctor visit needed (flags care desk)
              </label>
              <Input
                id={ids.followUp}
                value={draft.followUp}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraft((d) => ({ ...d, followUp: v, followUpNeeded: v.trim() ? true : d.followUpNeeded }));
                }}
                placeholder="e.g. Review in 2 weeks with home BP log"
                className={inputClass}
              />
              <div className="flex flex-wrap gap-1">
                {FOLLOW_UP_PICKS.map((f) => (
                  <Chip
                    key={f}
                    active={draft.followUp === f}
                    onClick={() => setDraft((d) => ({ ...d, followUp: f, followUpNeeded: true }))}
                  >
                    {f}
                  </Chip>
                ))}
              </div>

              <label
                className={cn(
                  "mt-1 flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors",
                  draft.emergencyReferral
                    ? "border-2 border-[#DC2626] bg-[#FDE8E8] text-[#9B1C1C]"
                    : "border-border bg-card text-foreground",
                )}
              >
                <input
                  type="checkbox"
                  checked={draft.emergencyReferral}
                  onChange={(e) => setDraft((d) => ({ ...d, emergencyReferral: e.target.checked }))}
                  className="size-4 rounded accent-[#DC2626]"
                />
                <Siren className="size-4 shrink-0" aria-hidden />
                Emergency Referral (108 Ambulance / Hospital ER Advised)
              </label>
            </div>

            {/* Optional Bedside RN Orders Accordion */}
            <div className="rounded-xl border border-border bg-card">
              <button
                type="button"
                onClick={() => setRnOrdersOpen((v) => !v)}
                aria-expanded={rnOrdersOpen}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/40 rounded-xl"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Stethoscope className="size-3.5 text-muted-foreground" aria-hidden />
                  Optional Formal Bedside RN Orders
                  {draft.rnOrders.length > 0 && (
                    <span className="rounded-full bg-[#E6F4F3] px-1.5 py-px text-[10px] font-bold text-[#014C5E] tabular-nums">
                      {draft.rnOrders.length}
                    </span>
                  )}
                </span>
                {rnOrdersOpen ? <ChevronUp className="size-4 text-muted-foreground" /> : <ChevronDown className="size-4 text-muted-foreground" />}
              </button>
              {rnOrdersOpen && (
                <div className="flex flex-col gap-2 border-t border-border p-3">
                  <div className="flex flex-wrap gap-1.5">
                    {RN_ORDER_CHIPS.map((item) => {
                      const active = draft.rnOrders.some((o) => o.instruction === item.order.instruction);
                      return (
                        <Chip
                          key={item.label}
                          active={active}
                          onClick={() =>
                            setDraft((d) => ({
                              ...d,
                              rnOrders: active
                                ? d.rnOrders.filter((o) => o.instruction !== item.order.instruction)
                                : [...d.rnOrders, item.order],
                            }))
                          }
                        >
                          {item.label}
                        </Chip>
                      );
                    })}
                  </div>
                  {draft.rnOrders.length > 0 && (
                    <ul className="flex flex-col gap-1">
                      {draft.rnOrders.map((o, idx) => (
                        <li
                          key={`${o.instruction}-${idx}`}
                          className="flex items-start justify-between gap-2 rounded-lg border bg-background px-2.5 py-1.5 text-xs"
                        >
                          <span>
                            {o.instruction}
                            {o.postDoseObsMin ? (
                              <span className="ml-1.5 text-[11px] font-semibold text-[#0F5C58]">
                                ({o.postDoseObsMin}m obs)
                              </span>
                            ) : null}
                          </span>
                          <button
                            type="button"
                            aria-label="Remove RN order"
                            onClick={() =>
                              setDraft((d) => ({ ...d, rnOrders: d.rnOrders.filter((_, i) => i !== idx) }))
                            }
                            className="shrink-0 text-muted-foreground hover:text-destructive"
                          >
                            <X className="size-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!customRnOrder.trim()) return;
                      setDraft((d) => ({
                        ...d,
                        rnOrders: [...d.rnOrders, { instruction: customRnOrder.trim() }],
                      }));
                      setCustomRnOrder("");
                    }}
                    className="flex gap-1.5"
                  >
                    <Input
                      value={customRnOrder}
                      onChange={(e) => setCustomRnOrder(e.target.value)}
                      placeholder="Add custom bedside RN instruction..."
                      className={inputClass}
                    />
                    <Button type="submit" variant="outline" size="sm" disabled={!customRnOrder.trim()} className="h-8 px-2.5 text-xs">
                      <Plus className="size-3.5" /> Add
                    </Button>
                  </form>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* STEP 3 — TPG CHECKLIST, LIVE PATIENT-VIEW PREVIEW & PUBLISH       */}
        {/* ================================================================= */}
        {activeTab === "orders" && (
          <div className="flex flex-col gap-4">
            {/* Interactive 4-Point TPG 2020 Readiness Strip */}
            <div
              className={cn(
                "rounded-xl border p-3",
                allChecksPass
                  ? "border-[#16A34A]/35 bg-[#ECFDF5]/60"
                  : "border-[#D97706]/50 bg-[#FEF3C7]/30",
              )}
            >
              <button
                type="button"
                onClick={() => setChecklistExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left text-xs font-bold"
              >
                <span className="flex items-center gap-1.5">
                  {allChecksPass ? (
                    <CheckCircle2 className="size-4 text-[#16A34A]" aria-hidden />
                  ) : (
                    <FileCheck2 className="size-4 text-[#92400E]" aria-hidden />
                  )}
                  <span className={allChecksPass ? "text-[#166534]" : "text-foreground"}>
                    {allChecksPass
                      ? "All 4 TPG 2020 requirements verified — ready to sign"
                      : `TPG 2020 Readiness (${4 - publishBlockers.length}/4 passed · ${publishBlockers.length} pending)`}
                  </span>
                </span>
                {allChecksPass && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#166534]">
                    {checklistExpanded ? "Hide" : "Details"}
                    {checklistExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  </span>
                )}
              </button>

              {(!allChecksPass || checklistExpanded) && (
                <ul className="mt-2.5 flex flex-col gap-2 border-t border-border/60 pt-2.5 text-xs">
                  {/* 1. RMP Credentials (MBBS alone supported) */}
                  <li className="flex items-start gap-2">
                    {rmpVerified ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#16A34A]" />
                    ) : (
                      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#DC2626]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-foreground">1. RMP Credentials Verified</p>
                      <p className="text-[11px] text-muted-foreground">
                        {rmpVerified
                          ? `${user?.name} · ${doctorQuals} · ${doctorReg} (${user?.councilName || "State Medical Council"})`
                          : "Missing medical qualification (e.g. MBBS) or RMP registration number on profile."}
                      </p>
                    </div>
                  </li>

                  {/* 2. TPG 2020 §4.3 Consent */}
                  <li className="flex items-start gap-2">
                    {consentRecorded ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#16A34A]" />
                    ) : (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#D97706]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-foreground">2. Explicit TPG 2020 §4.3 Teleconsult Consent</p>
                      {consentRecorded && booking.telemedConsent ? (
                        <p className="text-[11px] text-[#166534]">
                          Recorded at {formatTime(booking.telemedConsent.capturedAt)} ·{" "}
                          {booking.telemedConsent.consentedBy === "guardian_proxy" ? "Guardian/Proxy" : "Patient"} (
                          {booking.telemedConsent.language || "English"})
                        </p>
                      ) : (
                        <>
                          <p className="text-[11px] text-[#92400E]">
                            Not yet recorded by bedside RN. Capture verbal consent below:
                          </p>
                          <InlineConsentCapture bookingId={booking.id} onRecorded={onBookingUpdated} />
                        </>
                      )}
                    </div>
                  </li>

                  {/* 3. Doctor ECG Sign-Off */}
                  <li className="flex items-start gap-2">
                    {ecgReady ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#16A34A]" />
                    ) : (
                      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#DC2626]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-foreground">3. Doctor ECG Sign-Off</p>
                        {!ecgReady && onJumpToEcg && (
                          <button
                            type="button"
                            onClick={onJumpToEcg}
                            className="text-[11px] font-bold text-primary underline"
                          >
                            Review &amp; Sign ECG →
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {!hasCapturedEcg
                          ? "No ECG captured on this visit."
                          : ecgReady
                            ? `Signed off: ${draft.ecgRhythm || "Reviewed"} — ${draft.ecgInterpretation}`
                            : "Captured ECG requires interpretation & doctor sign-off."}
                      </p>
                    </div>
                  </li>

                  {/* 4. Diagnosis & TPG e-Rx */}
                  <li className="flex items-start gap-2">
                    {diagnosisReady && rxSafe ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#16A34A]" />
                    ) : (
                      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#DC2626]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-foreground">4. Diagnosis &amp; TPG e-Rx Safety</p>
                        {!diagnosisReady ? (
                          <button
                            type="button"
                            onClick={() => goStep("soap")}
                            className="text-[11px] font-bold text-primary underline"
                          >
                            Enter Diagnosis →
                          </button>
                        ) : !rxSafe ? (
                          <button
                            type="button"
                            onClick={() => goStep("erx")}
                            className="text-[11px] font-bold text-[#9B1C1C] underline"
                          >
                            Fix Prescription →
                          </button>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {!diagnosisReady
                          ? "Diagnosis is required before signing."
                          : !rxSafe
                            ? `${rxValidation.blockedItems.length} Schedule X medication(s) blocked.`
                            : `Diagnosis set · ${medicines.length} medicine${medicines.length === 1 ? "" : "s"} validated (0 prohibited).`}
                      </p>
                    </div>
                  </li>
                </ul>
              )}
            </div>

            {/* Live Visual Patient Prescription Preview Card */}
            <div className="overflow-hidden rounded-2xl border border-border bg-white shadow-soft">
              {/* Branded Deep Nivar Teal Clinic Letterhead */}
              <div className="bg-primary px-4 py-3 text-white">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <LogoMark variant="light" className="size-8 shrink-0" />
                    <div>
                      <p className="font-display text-lg leading-none font-semibold tracking-tight">nivar.</p>
                      <p className="mt-0.5 text-[10px] text-white/80">Patient Prescription Preview · TPG 2020</p>
                    </div>
                  </div>
                  <div className="text-right text-[11px] leading-snug">
                    <p className="font-bold">{user?.name || "Attending Doctor"}</p>
                    <p className="text-white/80">
                      {[doctorQuals || "Qualifications pending", doctorReg ? `Reg. ${doctorReg}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                </div>
              </div>
              <div className="h-1 bg-[#147A74]/35" />

              <div className="flex flex-col gap-3.5 p-3.5 text-xs">
                {/* Patient & Visit Meta Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#F6FAFB] px-3 py-2">
                  <div>
                    <p className="font-bold text-ink">
                      {booking.patient.name}{" "}
                      <span className="font-normal text-muted-foreground">
                        ({booking.patient.age}y · {booking.patient.gender})
                      </span>
                    </p>
                    <p className="text-[10.5px] text-muted-foreground">
                      {formatDateLong(booking.scheduledDate)} · {nurse ? `RN ${nurse.name}` : "Bedside RN"} ·{" "}
                      <span className="font-mono">{booking.code}</span>
                    </p>
                  </div>
                  <VerifiedRecordPill className="text-[10px]" />
                </div>

                {draft.emergencyReferral && (
                  <div className="flex items-center gap-2 rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] px-3 py-2 text-xs font-bold text-[#9B1C1C]">
                    <Siren className="size-4 shrink-0" aria-hidden />
                    URGENT HOSPITAL / 108 ER EVALUATION ADVISED
                  </div>
                )}

                {/* Diagnosis & Summary */}
                <div>
                  <p className="text-[10px] font-bold tracking-wide text-muted-foreground uppercase">Diagnosis</p>
                  <p className="mt-0.5 text-sm font-bold text-ink">
                    {draft.diagnosis.trim() || <span className="text-destructive italic">Diagnosis not entered yet</span>}
                  </p>
                  {draft.icd10Codes.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {draft.icd10Codes.map((c) => (
                        <span key={c} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                          {c}
                        </span>
                      ))}
                    </div>
                  )}
                  {previewSummaryText && (
                    <p className="mt-1.5 leading-relaxed whitespace-pre-line text-foreground-2">{previewSummaryText}</p>
                  )}
                </div>

                {/* Averaged Vitals Summary */}
                <AveragedVitalsStrip vitals={booking.vitals} compact />

                {/* Prescription Timetable (UPPERCASE + Visual M-A-N) */}
                <div>
                  <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-[#014C5E] uppercase">
                    <span className="font-display text-base leading-none normal-case italic">℞</span>
                    Prescription ({medicines.length})
                  </p>
                  <PrescriptionTimetable
                    compact
                    items={medicines.map((r) => ({
                      medicine: r.medicine,
                      genericName: r.genericName || undefined,
                      dosage: r.dosage,
                      frequency: r.frequency,
                      duration: r.duration,
                      route: r.route || undefined,
                      timing: r.timing || undefined,
                      notes: r.notes || undefined,
                    }))}
                  />
                </div>

                {/* Labs & Advice */}
                {draft.diagnosticOrders.length > 0 && (
                  <div>
                    <p className="text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
                      Recommended Tests
                    </p>
                    <p className="mt-0.5 text-foreground">
                      {draft.diagnosticOrders
                        .map((o) => `${o.test}${o.priority === "urgent" ? " (URGENT)" : ""}`)
                        .join(" · ")}
                    </p>
                  </div>
                )}

                {draft.advice.length > 0 && (
                  <div>
                    <p className="text-[10px] font-bold tracking-wide text-muted-foreground uppercase">Advice</p>
                    <ul className="mt-1 space-y-0.5 text-foreground-2">
                      {draft.advice.map((a, i) => (
                        <li key={i}>• {a}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {draft.followUp.trim() && (
                  <div className="rounded-xl border border-[#147A74]/25 bg-[#E6F4F3]/60 px-3 py-2 font-medium text-[#014C5E]">
                    <strong>Follow-up:</strong> {draft.followUp}
                  </div>
                )}

                <ReturnPrecautionsBox />
              </div>
            </div>

            {saveState.kind === "error" && (
              <p className="flex items-center gap-1.5 text-xs text-destructive">
                <AlertCircle className="size-3.5" /> {saveState.message}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Pinned Step-Contextual Sticky Navigation Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-card/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-2">
          {activeTab !== "soap" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => goStep(activeTab === "orders" ? "erx" : "soap")}
              className="h-9 px-3 text-xs"
            >
              <ArrowLeft className="size-3.5" />
              Back
            </Button>
          )}
          <div role="status" className="hidden min-w-0 text-[11px] sm:block">
            <SaveIndicator state={saveState} restoredLocal={restoredLocal} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void flush()}
            disabled={!canDraft || busy !== null || saveState.kind === "saving"}
            className="h-9 px-3 text-xs"
          >
            Save draft
          </Button>

          {activeTab === "soap" ? (
            <Button type="button" size="sm" onClick={() => goStep("erx")} className="h-9 px-3.5 text-xs font-semibold">
              Next: Prescription
              <ArrowRight className="size-3.5" />
            </Button>
          ) : activeTab === "erx" ? (
            <Button
              type="button"
              size="sm"
              onClick={() => goStep("orders")}
              className="h-9 px-3.5 text-xs font-semibold"
            >
              Next: Review &amp; Publish
              <ArrowRight className="size-3.5" />
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!canPublish || busy !== null || publishBlockers.length > 0}
              onClick={() => void confirmPublish()}
              title={
                !canPublish
                  ? "Start video consult first to publish"
                  : publishBlockers.length > 0
                    ? publishBlockers[0]
                    : "Sign & publish official branded PDF"
              }
              className="h-9 bg-[#147A74] px-4 text-xs font-semibold text-white hover:bg-[#0F5C58]"
            >
              {busy === "publishing" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="size-3.5" />
              )}
              {busy === "publishing" ? "Sealing & Generating PDF..." : "Sign & Publish Official PDF"}
            </Button>
          )}
        </div>
      </div>

      {/* Cmd+Enter Full Preview & Confirm Modal (preserved for keyboard workflow) */}
      <Dialog open={previewOpen} onOpenChange={(open) => busy === null && onPreviewOpenChange(open)}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              <ShieldCheck className="size-5 text-primary" />
              Confirm &amp; Sign Official Clinical PDF
            </DialogTitle>
            <DialogDescription>
              Review the final record for <strong>{booking.patient.name}</strong> (
              {customer ? customer.name : "patient"}). Once signed, corrections require a versioned addendum.
            </DialogDescription>
          </DialogHeader>

          {publishBlockers.length > 0 && (
            <div role="alert" className="rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] p-3 text-xs text-[#9B1C1C]">
              <p className="font-bold uppercase">Resolve before signing ({publishBlockers.length}):</p>
              <ul className="mt-1 list-disc pl-4">
                {publishBlockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              {!consentRecorded && <InlineConsentCapture bookingId={booking.id} onRecorded={onBookingUpdated} />}
            </div>
          )}

          <div className="flex flex-col gap-3 rounded-xl border bg-muted/35 p-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-2.5">
              <div>
                <p className="font-bold text-foreground">{user?.name}</p>
                <p className="text-muted-foreground">
                  {[
                    doctorQuals || "Qualification missing",
                    doctorReg ? `Reg. ${doctorReg}` : "Reg. missing",
                    user?.councilName || "State Medical Council",
                  ].join(" · ")}
                </p>
              </div>
              <div className="text-right font-mono text-[11px] text-muted-foreground">
                <p>{booking.code} · Video + Bedside RN</p>
                <p>
                  {booking.patient.name} ({booking.patient.age}y)
                </p>
              </div>
            </div>

            <div>
              <p className="font-semibold text-muted-foreground">Diagnosis</p>
              <p className="mt-0.5 text-sm font-bold text-foreground">
                {draft.diagnosis.trim() || "— Missing —"}
                {draft.icd10Codes.length > 0 && (
                  <span className="ml-2 font-mono text-xs font-medium text-muted-foreground">
                    [{draft.icd10Codes.join(", ")}]
                  </span>
                )}
              </p>
            </div>

            <div>
              <p className="font-semibold text-muted-foreground">e-Prescription ({medicines.length})</p>
              {medicines.length > 0 ? (
                <ul className="mt-1 flex flex-col gap-1">
                  {medicines.map((r) => (
                    <li key={r.key} className="text-foreground">
                      <strong>{r.medicine.toUpperCase()}</strong>
                      {r.genericName ? ` (${r.genericName})` : ""}
                      {[r.dosage, r.route, r.frequency ? frequencyLabel(r.frequency) : "", r.timing, r.duration]
                        .filter(Boolean)
                        .map((part) => ` · ${part}`)
                        .join("")}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-0.5 text-muted-foreground">No medications prescribed.</p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
              <span>
                <strong>Follow-up:</strong>{" "}
                {draft.followUp.trim() || (draft.followUpNeeded ? "Follow-up recommended" : "None")}
              </span>
              {draft.emergencyReferral && (
                <span className="rounded-full bg-[#DC2626] px-2.5 py-0.5 font-bold text-white uppercase">
                  108 / ER Referral Flagged
                </span>
              )}
            </div>
          </div>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" disabled={busy !== null} />}>Keep editing</DialogClose>
            <Button
              disabled={busy !== null || publishBlockers.length > 0 || !canPublish}
              onClick={() => void confirmPublish()}
              className="px-4"
            >
              {busy === "publishing" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              {busy === "publishing" ? "Sealing & Generating PDF..." : "Sign & Publish Official PDF"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
