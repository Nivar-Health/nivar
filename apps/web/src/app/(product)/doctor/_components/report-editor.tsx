"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  CalendarCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  CloudOff,
  FileCheck2,
  FilePenLine,
  FlaskConical,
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
import { useAuth } from "@/lib/auth";
import { formatTime, relative } from "@/lib/format";
import { classifyPrescriptionItem, validatePrescriptionList } from "@/lib/tpg-formulary";
import { populated, type Booking, type TelemedConsent } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  ADVICE_TEMPLATES,
  DIAGNOSIS_PICKS,
  DIAGNOSTIC_ORDER_CHIPS,
  FOLLOW_UP_PICKS,
  FREQUENCIES,
  ICD10_CATALOG,
  MEDICINES,
  RN_ORDER_CHIPS,
  ROUTES,
  SOAP_TEMPLATES,
  TIMINGS,
  frequencyLabel,
  suggestedDiagnoses,
  type SoapTemplate,
} from "./clinical";
import { useNow } from "./hooks";
import { newRow, type ReportDraft, type RxRow, type SaveState } from "./use-report-draft";
import { vitalRows } from "./vitals";

export type ClinicalTab = "soap" | "erx" | "orders";

// ---------------------------------------------------------------------------
// Small UI helpers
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
          ? "border-primary bg-primary text-primary-foreground"
          : suggested
            ? "border-foreground/40 bg-muted text-foreground hover:bg-muted/70"
            : "border-border bg-background text-foreground/80 hover:border-foreground/40 hover:bg-muted hover:text-foreground",
      )}
    >
      {suggested && !active && <Sparkles className="size-3 text-muted-foreground" aria-hidden />}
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
          <Loader2 className="size-3.5 animate-spin" /> Syncing draft...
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
          {restoredLocal ? "Recovered local draft — unsaved" : "Backed up locally · saving..."}
        </span>
      );
    case "error":
      return (
        <span className="flex items-center gap-1.5 text-destructive">
          <CloudOff className="size-3.5" /> {state.message}
        </span>
      );
    default:
      return <span className="text-muted-foreground">Local + server autosave active</span>;
  }
}

const selectClass =
  "h-8 w-full min-w-0 appearance-none rounded-lg border border-input bg-card pr-6 pl-2 text-xs outline-none focus-visible:border-ring focus-ring";

const inputClass = "h-8 bg-card text-xs";

// ---------------------------------------------------------------------------
// Auto-insert findings helper
// ---------------------------------------------------------------------------

function findingsText(booking: Booking, ecgRhythm: string, ecgInterpretation: string, stethInterpretation: string): string {
  const parts: string[] = [];
  const rows = vitalRows(booking.vitals).filter((r) => r.value !== null);
  if (rows.length) {
    parts.push(
      `Vitals: ${rows
        .map(
          (r) =>
            `${r.shortLabel} ${r.value}${/^[%°]/.test(r.unit) ? "" : " "}${r.unit}${
              r.critical ? " (CRITICAL)" : r.assessment && r.assessment.level !== "normal" ? ` (${r.assessment.label.toLowerCase()})` : ""
            }`,
        )
        .join(", ")}.`,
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
// TPG 2020 e-Rx Schedule Badge + Row Editor
// ---------------------------------------------------------------------------

function TpgBadge({ schedule }: { schedule: ReturnType<typeof classifyPrescriptionItem>["schedule"] }) {
  switch (schedule) {
    case "prohibited":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border-2 border-[#DC2626] bg-[#FDE8E8] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#9B1C1C] uppercase">
          <Ban className="size-3" aria-hidden /> PROHIBITED · Schedule X — Blocked
        </span>
      );
    case "injectable":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#D97706] bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
          <AlertTriangle className="size-3" aria-hidden /> Injectable — RN Present (§4.3)
        </span>
      );
    case "list_b":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#3B82F6]/50 bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-semibold text-[#1E40AF]">
          List B · Follow-up / Chronic
        </span>
      );
    case "list_o":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#16A34A]/40 bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
          List O · OTC Safe
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#147A74]/40 bg-[#E6F4F3] px-2 py-0.5 text-[10px] font-semibold text-[#0F5C58]">
          List A · Video Consult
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
  const update = (key: string, patch: Partial<RxRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: string) => onChange(rows.filter((r) => r.key !== key));
  const add = () => onChange([...rows, newRow()]);

  return (
    <div className="flex flex-col gap-3">
      <datalist id={listId}>
        {MEDICINES.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      <div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
        <strong className="font-semibold text-foreground">TPG 2020 Formulary Guardrails:</strong> Schedule X / NDPS
        narcotics &amp; sedatives are hard-blocked. List A requires video mode; List B advises follow-up review; IV/IM/SC
        injectables require Nivar RN bedside attestation (§4.3).
      </div>

      <ul className="flex flex-col gap-2.5">
        {rows.map((r, i) => {
          const hasText = Boolean(r.medicine.trim() || r.genericName.trim());
          const cls = hasText ? classifyPrescriptionItem(r) : null;
          return (
            <li
              key={r.key}
              className={cn(
                "flex flex-col gap-2 rounded-xl border p-3",
                cls?.blocked
                  ? "border-2 border-[#DC2626] bg-[#FDE8E8]/55"
                  : cls?.requiresRnAttestation
                    ? "border-[#D97706]/60 bg-[#FEF3C7]/25"
                    : "border-border bg-card",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-muted-foreground">Medicine #{i + 1}</span>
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

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input
                  aria-label={`Medicine ${i + 1}`}
                  list={listId}
                  value={r.medicine}
                  autoFocus={!r.medicine && i === rows.length - 1}
                  placeholder="Medicine / Brand (e.g. Paracetamol 650 mg)"
                  onChange={(e) => update(r.key, { medicine: e.target.value })}
                  className={cn(inputClass, "font-medium")}
                />
                <Input
                  aria-label="Generic name"
                  value={r.genericName}
                  placeholder="Generic name (TPG recommended)"
                  onChange={(e) => update(r.key, { genericName: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <Input
                  aria-label="Dosage"
                  value={r.dosage}
                  placeholder="1 tab / 4 mg"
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
                <div className="relative">
                  <select
                    aria-label="Frequency"
                    value={r.frequency}
                    onChange={(e) => update(r.key, { frequency: e.target.value })}
                    className={selectClass}
                  >
                    {FREQUENCIES.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                    {r.frequency && !FREQUENCIES.some((f) => f.value === r.frequency) && (
                      <option value={r.frequency}>{r.frequency}</option>
                    )}
                  </select>
                  <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-muted-foreground" />
                </div>
                <div className="relative">
                  <select
                    aria-label="Timing"
                    value={r.timing}
                    onChange={(e) => update(r.key, { timing: e.target.value })}
                    className={selectClass}
                  >
                    <option value="">Timing</option>
                    {TIMINGS.map((t) => (
                      <option key={t} value={t}>
                        {t}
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
                  className={cn(inputClass, "col-span-2 sm:col-span-1")}
                />
              </div>

              <Input
                aria-label="Special instructions"
                value={r.notes}
                placeholder="Instructions (e.g. Take with water, stop if rash develops)"
                onChange={(e) => update(r.key, { notes: e.target.value })}
                className={inputClass}
              />

              {/* Regulatory feedback callouts */}
              {cls?.blocked && (
                <div role="alert" className="flex items-start gap-2 rounded-lg bg-[#DC2626] px-2.5 py-2 text-[11px] font-medium text-white">
                  <Ban className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>
                    <strong>Hard Blocked:</strong> {cls.reason} Remove this medication to publish the report.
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
                    <strong>TPG 2020 §4.3 RN-Present Injectable Attestation:</strong> I confirm a qualified Nivar RN is
                    physically at the bedside ({hasBedsideRn ? "RN assigned & on-site" : "verify RN presence"}) with
                    safe setup for {r.route || "injectable"} administration and 15-min post-dose observation.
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

      <Button type="button" variant="outline" size="sm" onClick={add} className="h-9 border-dashed text-xs">
        <Plus className="size-3.5" /> Add medication (TPG validated)
      </Button>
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
      toast.success(`TPG §4.3 consent recorded (${language} · ${consentedBy === "patient" ? "Patient" : "Guardian/Proxy"})`);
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
      <Button type="button" size="sm" disabled={saving} onClick={() => void recordConsent()} className="h-7 px-2.5 text-[11px]">
        {saving ? <Loader2 className="size-3 animate-spin" /> : <CheckCircle2 className="size-3" />}
        Record Verbal Consent
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main 3-Tab Clinical Action Editor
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
  const [icdQuery, setIcdQuery] = useState("");
  const [customLab, setCustomLab] = useState("");
  const [customRnOrder, setCustomRnOrder] = useState("");
  const [adviceText, setAdviceText] = useState("");
  const [diagnosisError, setDiagnosisError] = useState(false);
  const diagnosisRef = useRef<HTMLInputElement>(null);
  const ids = {
    diagnosis: useId(),
    cc: useId(),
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
  const inConsult = booking.status === "consult";
  const hasBedsideRn = Boolean(booking.nurse && ["arrived", "testing", "consult"].includes(booking.status));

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

  // TPG 2020 Pre-Publish Readiness Verification (Tweak #4 accepts MBBS alone!)
  const doctorReg = (user?.registrationNo ?? "").trim();
  const doctorQuals = (user?.qualifications ?? "").trim();
  const rmpVerified = Boolean(doctorReg && doctorQuals);
  const consentRecorded = Boolean(booking.telemedConsent?.granted);
  const hasCapturedEcg = Boolean(booking.ecg && (booking.ecg.captured || booking.ecg.capturedAt || booking.ecg.samples?.length));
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
    if (!q) return ICD10_CATALOG.slice(0, 8);
    return ICD10_CATALOG.filter(
      (c) => c.code.toLowerCase().includes(q) || c.label.toLowerCase().includes(q),
    ).slice(0, 8);
  }, [icdQuery]);

  const applyTemplate = (tpl: SoapTemplate) => {
    setDraft((d) => ({
      ...d,
      diagnosis: tpl.diagnosis,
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

  const openPublishModal = () => {
    if (!draft.diagnosis.trim()) {
      setDiagnosisError(true);
      onTabChange("soap");
      window.setTimeout(() => diagnosisRef.current?.focus(), 60);
    }
    onPreviewOpenChange(true);
  };

  const confirmPublish = async () => {
    const res = await publish();
    if (res.ok) onPreviewOpenChange(false);
  };

  return (
    <section
      className="flex h-full min-h-0 flex-col rounded-2xl border bg-card shadow-soft"
      aria-label="Clinical documentation and e-Rx"
    >
      {/* Top Clinical Action Tabs (Alt+1 / Alt+2 / Alt+3) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5">
        <div role="tablist" aria-label="Clinical action tabs" className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {(
            [
              { id: "soap", label: "SOAP", kbd: "⌥1", icon: FilePenLine, badge: draft.icd10Codes.length || undefined },
              {
                id: "erx",
                label: "e-Rx",
                kbd: "⌥2",
                icon: Pill,
                badge: medicines.length || undefined,
                danger: !rxSafe,
              },
              {
                id: "orders",
                label: "Orders & Sign",
                kbd: "⌥3",
                icon: ClipboardCheck,
                badge: publishBlockers.length || undefined,
                warn: publishBlockers.length > 0,
              },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(t.id)}
                className={cn(
                  "flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors outline-none focus-ring",
                  active ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{t.label}</span>
                {"danger" in t && t.danger ? (
                  <span className="rounded-full bg-[#DC2626] px-1.5 py-px text-[10px] font-bold text-white">!</span>
                ) : t.badge ? (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums",
                      "warn" in t && t.warn
                        ? "bg-[#FEF3C7] text-[#92400E]"
                        : "bg-muted text-foreground",
                    )}
                  >
                    {t.badge}
                  </span>
                ) : null}
                <kbd className="hidden rounded bg-muted/80 px-1 py-0.5 font-mono text-[9px] text-muted-foreground 2xl:inline">
                  {t.kbd}
                </kbd>
              </button>
            );
          })}
        </div>
        {!canDraft && (
          <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-semibold text-[#92400E]">
            Local draft (syncs on tests)
          </span>
        )}
      </div>

      {/* Scrollable Tab Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {/* TAB 1: STRUCTURED SOAP */}
        {activeTab === "soap" && (
          <div className="flex flex-col gap-4">
            {/* 6 Quick Templates */}
            <div>
              <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">Clinical quick-templates</p>
              <div className="flex flex-wrap gap-1.5">
                {SOAP_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="inline-flex h-7 items-center gap-1 rounded-full border border-[#147A74]/30 bg-[#E6F4F3]/50 px-2.5 text-[11px] font-semibold text-[#0F5C58] transition-colors outline-none hover:bg-[#E6F4F3] focus-ring"
                  >
                    <Wand2 className="size-3" aria-hidden />
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Diagnosis + ICD-10 */}
            <div>
              <FieldLabel htmlFor={ids.diagnosis} hint="Required to sign">
                Diagnosis (Assessment)
              </FieldLabel>
              <Input
                id={ids.diagnosis}
                ref={diagnosisRef}
                value={draft.diagnosis}
                aria-invalid={diagnosisError || undefined}
                placeholder="e.g. Hypertensive urgency without acute end-organ damage"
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
              <div className="mt-2 flex flex-wrap gap-1">
                {DIAGNOSIS_PICKS.slice(0, 8).map((d) => (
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
              </div>

              {/* Searchable ICD-10 chips */}
              <div className="mt-2.5 rounded-xl border border-border bg-muted/30 p-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-muted-foreground">ICD-10 Codes</span>
                  {draft.icd10Codes.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {draft.icd10Codes.map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => toggleIcd(code)}
                          className="inline-flex items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary-foreground"
                        >
                          {code} <X className="size-2.5" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={icdQuery}
                    onChange={(e) => setIcdQuery(e.target.value)}
                    placeholder="Search ICD-10 (e.g. I10, diabetes, fever, chest pain)..."
                    className="h-8 bg-card pl-8 text-xs"
                  />
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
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
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-card text-foreground hover:bg-muted",
                        )}
                      >
                        <span className="font-mono font-bold">{entry.code}</span>
                        <span className="max-w-[140px] truncate opacity-85">{entry.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* S: Chief Complaint & HPI */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor={ids.cc}>S · Chief Complaint</FieldLabel>
                <Textarea
                  id={ids.cc}
                  value={draft.soap.chiefComplaint}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDraft((d) => ({ ...d, soap: { ...d.soap, chiefComplaint: v } }));
                  }}
                  placeholder="Primary presenting symptom & duration..."
                  className="min-h-[72px] bg-card text-xs leading-relaxed"
                />
              </div>
              <div>
                <FieldLabel htmlFor={ids.hpi}>S · History of Present Illness (HPI)</FieldLabel>
                <Textarea
                  id={ids.hpi}
                  value={draft.soap.hpi}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDraft((d) => ({ ...d, soap: { ...d.soap, hpi: v } }));
                  }}
                  placeholder="Onset, progression, negative red flags..."
                  className="min-h-[72px] bg-card text-xs leading-relaxed"
                />
              </div>
            </div>

            {/* O: Examination Findings + Auto-insert Vitals/ECG/Steth */}
            <div>
              <FieldLabel
                htmlFor={ids.exam}
                action={
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px] font-semibold text-primary hover:text-primary"
                    onClick={() => {
                      const text = findingsText(
                        booking,
                        draft.ecgRhythm,
                        draft.ecgInterpretation,
                        draft.stethInterpretation,
                      );
                      if (!text) {
                        toast.info("No vitals or device readings recorded yet.");
                        return;
                      }
                      setDraft((d) => ({
                        ...d,
                        soap: {
                          ...d.soap,
                          examFindings: d.soap.examFindings.trim()
                            ? `${d.soap.examFindings.trim()}\n${text}`
                            : text,
                        },
                      }));
                    }}
                  >
                    <Wand2 className="size-3" /> Auto-insert Vitals / ECG / Steth
                  </Button>
                }
              >
                O · Examination &amp; Telemetry Findings
              </FieldLabel>
              <Textarea
                id={ids.exam}
                value={draft.soap.examFindings}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraft((d) => ({ ...d, soap: { ...d.soap, examFindings: v } }));
                }}
                placeholder="Objective bedside findings, vitals, ECG, auscultation..."
                className="min-h-[84px] bg-card text-xs leading-relaxed"
              />
            </div>

            {/* A & P */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor={ids.assessment}>A · Clinical Assessment</FieldLabel>
                <Textarea
                  id={ids.assessment}
                  value={draft.soap.assessment}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDraft((d) => ({ ...d, soap: { ...d.soap, assessment: v } }));
                  }}
                  placeholder="Differential & clinical reasoning..."
                  className="min-h-[76px] bg-card text-xs leading-relaxed"
                />
              </div>
              <div>
                <FieldLabel htmlFor={ids.plan}>P · Management Plan</FieldLabel>
                <Textarea
                  id={ids.plan}
                  value={draft.soap.plan}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDraft((d) => ({ ...d, soap: { ...d.soap, plan: v } }));
                  }}
                  placeholder="Therapeutic plan, red-flag return precautions..."
                  className="min-h-[76px] bg-card text-xs leading-relaxed"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: TPG 2020 VALIDATED e-Rx */}
        {activeTab === "erx" && (
          <RxBuilder
            rows={draft.prescription}
            listId={ids.rx}
            hasBedsideRn={hasBedsideRn}
            onChange={(prescription) => setDraft((d) => ({ ...d, prescription }))}
          />
        )}

        {/* TAB 3: ORDERS, FOLLOW-UP & TPG 2020 PRE-PUBLISH CHECKLIST */}
        {activeTab === "orders" && (
          <div className="flex flex-col gap-5">
            {/* Diagnostic Lab Orders */}
            <div>
              <FieldLabel hint={draft.diagnosticOrders.length ? `${draft.diagnosticOrders.length} ordered` : undefined}>
                <span className="inline-flex items-center gap-1.5">
                  <FlaskConical className="size-3.5 text-muted-foreground" /> Diagnostic &amp; Lab Orders
                </span>
              </FieldLabel>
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
                <ul className="mt-2 flex flex-col gap-1">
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
                className="mt-2 flex gap-1.5"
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

            {/* Bedside RN Orders */}
            <div>
              <FieldLabel hint={draft.rnOrders.length ? `${draft.rnOrders.length} active` : undefined}>
                <span className="inline-flex items-center gap-1.5">
                  <Stethoscope className="size-3.5 text-muted-foreground" /> Bedside RN Orders
                </span>
              </FieldLabel>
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
                <ul className="mt-2 flex flex-col gap-1">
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
                className="mt-2 flex gap-1.5"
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

            {/* Patient Advice */}
            <div>
              <FieldLabel htmlFor={ids.advice}>Patient Advice &amp; Return Precautions</FieldLabel>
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
                {ADVICE_TEMPLATES.filter((t) => !draft.advice.includes(t)).slice(0, 6).map((t) => (
                  <Chip key={t} onClick={() => addAdvice(t)}>
                    <Plus className="size-2.5" /> {t}
                  </Chip>
                ))}
              </div>
            </div>

            {/* Follow-Up (Tier-1 Ops flag) + Emergency Referral */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-foreground">
                  <input
                    type="checkbox"
                    checked={draft.followUpNeeded}
                    onChange={(e) => setDraft((d) => ({ ...d, followUpNeeded: e.target.checked }))}
                    className="size-4 rounded accent-primary"
                  />
                  <CalendarCheck className="size-3.5 text-primary" aria-hidden />
                  Follow-up nurse / doctor visit needed (flags Ops care desk)
                </label>
              </div>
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

            {/* TPG 2020 Pre-Publish Verification Checklist */}
            <div className="rounded-xl border border-border bg-card p-3">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-foreground">
                <FileCheck2 className="size-4 text-primary" aria-hidden />
                TPG 2020 Pre-Publish Readiness Checklist
              </p>
              <ul className="flex flex-col gap-2 text-xs">
                {/* 1. RMP Credentials */}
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
                        : "Missing medical qualification (MBBS) or RMP registration number on profile."}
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
                          Not yet captured by RN. Record verbal consent below before signing:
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
                          className="text-[11px] font-semibold text-primary underline"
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
                          : "ECG strip captured — open ECG panel to enter findings and tick Sign off ECG."}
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
                    <p className="font-semibold text-foreground">4. Diagnosis &amp; TPG Formulary Safety</p>
                    <p className="text-[11px] text-muted-foreground">
                      {!diagnosisReady
                        ? "Enter a diagnosis in the SOAP tab."
                        : !rxSafe
                          ? `${rxValidation.blockedItems.length} prohibited Schedule X drug(s) blocked in e-Rx.`
                          : `Diagnosis set · ${medicines.length} medicine${medicines.length === 1 ? "" : "s"} validated (0 prohibited).`}
                    </p>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>

      {/* Pinned Sticky Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-card/95 px-4 py-3 backdrop-blur-md">
        <div role="status" className="min-w-0 text-[11px]">
          <SaveIndicator state={saveState} restoredLocal={restoredLocal} />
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
            Save draft <kbd className="ml-1 hidden font-mono text-[10px] opacity-70 sm:inline">⌘S</kbd>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={openPublishModal}
            disabled={!canPublish || busy !== null}
            title={canPublish ? "Preview Annexure-2 PDF & Sign (Cmd+Enter)" : "Start video consult first to publish"}
            className="h-9 px-3.5 text-xs font-semibold"
          >
            <ShieldCheck className="size-3.5" />
            {inConsult ? "Preview & Sign" : "Preview & Publish"}
            <kbd className="ml-1 hidden font-mono text-[10px] opacity-75 sm:inline">⌘↵</kbd>
          </Button>
        </div>
      </div>

      {/* Annexure-2 Preview & Sign Official PDF Modal */}
      <Dialog open={previewOpen} onOpenChange={(open) => busy === null && onPreviewOpenChange(open)}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              <ShieldCheck className="size-5 text-primary" />
              TPG 2020 Annexure-2 Preview &amp; Sign
            </DialogTitle>
            <DialogDescription>
              Review the final clinical summary before cryptographic SHA-256 sealing and PDF generation for{" "}
              <strong>{booking.patient.name}</strong> ({customer ? customer.name : "patient"}). Once signed, corrections
              require a versioned signed addendum.
            </DialogDescription>
          </DialogHeader>

          {/* Blockers */}
          {publishBlockers.length > 0 && (
            <div role="alert" className="rounded-xl border-2 border-[#DC2626] bg-[#FDE8E8] p-3 text-xs text-[#9B1C1C]">
              <p className="font-bold uppercase">Resolve before signing ({publishBlockers.length}):</p>
              <ul className="mt-1 list-disc pl-4">
                {publishBlockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              {!consentRecorded && (
                <InlineConsentCapture bookingId={booking.id} onRecorded={onBookingUpdated} />
              )}
            </div>
          )}

          {/* Annexure-2 Summary Card */}
          <div className="flex flex-col gap-3 rounded-xl border bg-muted/35 p-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-2.5">
              <div>
                <p className="font-bold text-foreground">{user?.name}</p>
                <p className="text-muted-foreground">
                  {[doctorQuals || "Qualification missing", doctorReg ? `Reg. ${doctorReg}` : "Reg. missing", user?.councilName || "State Medical Council"].join(" · ")}
                </p>
              </div>
              <div className="text-right font-mono text-[11px] text-muted-foreground">
                <p>{booking.code} · Mode: Video + Bedside RN</p>
                <p>Patient: {booking.patient.name} ({booking.patient.age}y)</p>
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

            {hasCapturedEcg && (
              <div>
                <p className="font-semibold text-muted-foreground">Doctor ECG Sign-Off</p>
                <p className="mt-0.5 text-foreground">
                  {draft.ecgRhythm ? `${draft.ecgRhythm} — ` : ""}
                  {draft.ecgInterpretation || "Not signed off"}
                </p>
              </div>
            )}

            <div>
              <p className="font-semibold text-muted-foreground">e-Prescription ({medicines.length})</p>
              {medicines.length > 0 ? (
                <ul className="mt-1 flex flex-col gap-1">
                  {medicines.map((r) => (
                    <li key={r.key} className="text-foreground">
                      <strong>{r.medicine}</strong>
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

            {(draft.diagnosticOrders.length > 0 || draft.rnOrders.length > 0) && (
              <div className="grid gap-2 sm:grid-cols-2">
                {draft.diagnosticOrders.length > 0 && (
                  <div>
                    <p className="font-semibold text-muted-foreground">Lab / Diagnostic Orders</p>
                    <p className="mt-0.5 text-foreground">
                      {draft.diagnosticOrders.map((o) => `${o.test}${o.priority === "urgent" ? " (URGENT)" : ""}`).join(", ")}
                    </p>
                  </div>
                )}
                {draft.rnOrders.length > 0 && (
                  <div>
                    <p className="font-semibold text-muted-foreground">Bedside RN Orders</p>
                    <p className="mt-0.5 text-foreground">
                      {draft.rnOrders.map((o) => o.instruction).join("; ")}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
              <span>
                <strong>Follow-up:</strong> {draft.followUp.trim() || (draft.followUpNeeded ? "Follow-up recommended" : "None")}
              </span>
              {draft.emergencyReferral && (
                <span className="rounded-full bg-[#DC2626] px-2.5 py-0.5 font-bold text-white uppercase">
                  108 / ER Referral Flagged
                </span>
              )}
            </div>
          </div>

          {saveState.kind === "error" && (
            <p className="flex items-center gap-1.5 text-xs text-destructive">
              <AlertCircle className="size-3.5" /> {saveState.message}
            </p>
          )}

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
