"use client";

import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ClipboardPlus,
  Download,
  Eye,
  FileText,
  FlaskConical,
  HeartPulse,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ADVICE_TEMPLATES,
  DIAGNOSTIC_ORDER_CHIPS,
  FOLLOW_UP_PICKS,
} from "@/app/(product)/doctor/_components/clinical";
import { MedicineRowEditor, NEW_MEDICINE_DOSING, hasNoDoseTime } from "@/app/(product)/doctor/_components/medicine-row";
import { PrescribedMedicineList, normalizeDosing } from "@/app/(product)/doctor/_components/prescribed-medicines";
import { VerifiedRecordPill } from "@/components/doctor/prescription-blocks";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { API_BASE, api, errorMessage, qs, tokenStore } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  CAMP_BMI_LABELS,
  CAMP_PRESCRIPTION_STAGE_LABELS,
  CAMP_STATUS_LABELS,
  type AdminCampRegistrationDto,
  type CampBmiRiskBucket,
  type CampCatalogItemDto,
  type CampPrescriptionDto,
  type CampPrescriptionStage,
  type CampPublicDto,
} from "@/lib/camp-types";
import { formatSealId } from "@/lib/pdf-report";
import { useSocketEvent } from "@/lib/socket";
import { getSupabase } from "@/lib/supabase";
import { classifyPrescriptionItem } from "@/lib/tpg-formulary";
import type { PrescriptionItem } from "@/lib/types";
import { cn } from "@/lib/utils";

type CampListEntry = CampPublicDto & {
  stats?: {
    totalRegistered: number;
    checkedIn: number;
    vitalsDone: number;
    doctorConsulted: number;
  };
};

type ScopeFilter = "assigned" | "all";
type QueueFilter = "all" | "awaiting_rx1" | "needs_rx2" | "rx_issued";

const BMI_BADGE_CLASS: Record<CampBmiRiskBucket, string> = {
  underweight: "border-amber-300 bg-amber-50 text-amber-800",
  normal: "border-emerald-300 bg-emerald-50 text-emerald-800",
  overweight: "border-amber-300 bg-amber-50 text-amber-900",
  obese: "border-rose-300 bg-rose-50 text-rose-800",
};

/** Phones: 44px tap targets. Desktop keeps the denser chip sizes. */
const TAP_CHIP = "min-h-11 px-3.5 text-sm md:min-h-0 md:px-2.5 md:text-[11px]";

async function freshAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}

async function openAuthenticatedBlob(path: string, downloadFilename?: string): Promise<void> {
  const token = await freshAccessToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Could not load document (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (downloadFilename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

/** A medicine row in the composer; `key` keeps each row's local state attached to it. */
type MedDraft = PrescriptionItem & { key: string };

let medSeq = 0;
const nextMedKey = () => `med-${(medSeq += 1)}`;

/** New rows: no route (never asked), twice a day after food for 5 days. */
function emptyMed(key: string): MedDraft {
  return {
    key,
    medicine: "",
    genericName: "",
    dosage: "",
    ...NEW_MEDICINE_DOSING,
    notes: "",
  };
}

/** The API payload for one row (drops the local key and empty optional fields). */
function toPrescriptionItem(m: MedDraft): PrescriptionItem {
  const item: PrescriptionItem = {
    medicine: m.medicine.trim(),
    dosage: (m.dosage ?? "").trim(),
    frequency: (m.frequency ?? "").trim(),
    duration: (m.duration ?? "").trim(),
  };
  if (m.genericName?.trim()) item.genericName = m.genericName.trim();
  if (m.route?.trim()) item.route = m.route.trim();
  if (m.timing?.trim()) item.timing = m.timing.trim();
  if (m.notes?.trim()) item.notes = m.notes.trim();
  if (m.rnAttested) item.rnAttested = true;
  return item;
}

function needsSecondPrescription(reg: AdminCampRegistrationDto): boolean {
  const rxList = reg.prescriptions ?? [];
  if (rxList.length === 0) return false;
  const latest = rxList[rxList.length - 1];
  const recommendedTests = (latest.recommendedTests?.length ?? 0) > 0 || (latest.recommendedCatalogItemIds?.length ?? 0) > 0;
  const hasNewResults =
    Boolean(reg.latestReport && (!latest.signedAt || Date.parse(reg.latestReport.uploadedAt) > Date.parse(latest.signedAt))) ||
    Boolean(reg.latestEcg && (!latest.signedAt || Date.parse(reg.latestEcg.uploadedAt) > Date.parse(latest.signedAt)));
  return (recommendedTests && rxList.length === 1) || hasNewResults || latest.followUpNeeded;
}

export function CampDoctorWorkspace() {
  const { user } = useAuth();
  const currentDoctorId = user?.id ?? null;
  const [camps, setCamps] = useState<CampListEntry[]>([]);
  const [selectedCampId, setSelectedCampId] = useState<string>("");
  const [campsLoading, setCampsLoading] = useState(true);

  const [catalog, setCatalog] = useState<CampCatalogItemDto[]>([]);
  const [registrations, setRegistrations] = useState<AdminCampRegistrationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [scopeInitialized, setScopeInitialized] = useState(false);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [search, setSearch] = useState("");

  // Active patient selection
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileShowChart, setMobileShowChart] = useState(false);

  // Inline document preview dialog (ECG image/PDF or Lab PDF)
  const [docPreview, setDocPreview] = useState<{
    title: string;
    subtitle: string;
    apiPath: string;
    mimeType: string;
    filename: string;
  } | null>(null);
  const [previewBlob, setPreviewBlob] = useState<{
    key: string;
    url: string | null;
    error: string | null;
  }>({ key: "", url: null, error: null });

  // Load camps list
  useEffect(() => {
    let active = true;
    api
      .get<{ camps: CampListEntry[] }>("/admin/camps")
      .then((res) => {
        if (!active) return;
        const list = res.camps ?? [];
        setCamps(list);
        if (list.length > 0) {
          const preferred =
            list.find((c) => c.status === "live") ??
            list.find((c) => c.status === "open") ??
            list[0];
          setSelectedCampId(preferred.id);
        }
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setCampsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Load registrations for selected camp
  const loadRegistrations = useCallback(
    async (silent = false) => {
      if (!selectedCampId) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const query = qs({
          includeMeta: "true",
          limit: 200,
        });
        const res = await api.get<{
          registrations: AdminCampRegistrationDto[];
          camp?: CampPublicDto;
          catalog?: CampCatalogItemDto[];
        }>(`/admin/camps/${selectedCampId}/registrations${query}`);

        const activeRows = (res.registrations ?? []).filter((r) => r.status !== "cancelled");
        setRegistrations(activeRows);
        if (res.catalog) setCatalog(res.catalog);

        // On first load, default to "Assigned to Me" if any patients are assigned to this doctor
        if (!scopeInitialized && currentDoctorId) {
          const hasAssigned = activeRows.some((r) => r.assignedDoctorId === currentDoctorId);
          setScopeFilter(hasAssigned ? "assigned" : "all");
          setScopeInitialized(true);
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [selectedCampId, scopeInitialized, currentDoctorId],
  );

  useEffect(() => {
    const t = window.setTimeout(() => void loadRegistrations(false), 0);
    return () => window.clearTimeout(t);
  }, [loadRegistrations]);

  useSocketEvent("camp:updated", () => {
    void loadRegistrations(true);
  });

  // Load authenticated blob when preview modal opens
  useEffect(() => {
    if (!docPreview) return;
    const key = docPreview.apiPath;
    const controller = new AbortController();
    let createdUrl: string | null = null;

    void freshAccessToken()
      .then((token) =>
        fetch(`${API_BASE}${docPreview.apiPath}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          signal: controller.signal,
          cache: "no-store",
        }),
      )
      .then(async (res) => {
        if (!res.ok) throw new Error(`Could not load document (${res.status})`);
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        setPreviewBlob({ key, url: createdUrl, error: null });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setPreviewBlob({
            key,
            url: null,
            error: err instanceof Error ? err.message : "Could not preview file",
          });
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [docPreview]);

  const counts = useMemo(() => {
    const assigned = registrations.filter((r) => currentDoctorId !== null && r.assignedDoctorId === currentDoctorId);
    const scoped = scopeFilter === "assigned" ? assigned : registrations;
    return {
      assignedCount: assigned.length,
      allCount: registrations.length,
      awaitingRx1: scoped.filter((r) => (r.prescriptions?.length ?? 0) === 0).length,
      needsRx2: scoped.filter((r) => needsSecondPrescription(r)).length,
      rxIssued: scoped.filter((r) => (r.prescriptions?.length ?? 0) > 0).length,
    };
  }, [registrations, scopeFilter, currentDoctorId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registrations.filter((r) => {
      if (scopeFilter === "assigned" && r.assignedDoctorId !== currentDoctorId) return false;
      if (queueFilter === "awaiting_rx1" && (r.prescriptions?.length ?? 0) > 0) return false;
      if (queueFilter === "needs_rx2" && !needsSecondPrescription(r)) return false;
      if (queueFilter === "rx_issued" && (r.prescriptions?.length ?? 0) === 0) return false;

      if (!q) return true;
      return (
        r.patientName.toLowerCase().includes(q) ||
        r.bookingCode.toLowerCase().includes(q) ||
        r.customerCode.toLowerCase().includes(q) ||
        r.phone.includes(q) ||
        r.flatNumber.toLowerCase().includes(q) ||
        r.towerBlock.toLowerCase().includes(q)
      );
    });
  }, [registrations, scopeFilter, queueFilter, search, currentDoctorId]);

  const selectedReg = useMemo(() => {
    if (selectedId) {
      const match = registrations.find((r) => r.id === selectedId);
      if (match) return match;
    }
    return filtered[0] ?? null;
  }, [registrations, filtered, selectedId]);

  const activePreviewState = docPreview && previewBlob.key === docPreview.apiPath ? previewBlob : null;

  if (campsLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="size-6 animate-spin text-[#014C5E]" />
      </div>
    );
  }

  if (camps.length === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-card p-8 text-center">
        <Stethoscope className="mx-auto size-10 text-muted-foreground" />
        <h1 className="mt-3 font-display text-xl font-semibold">No Health Camps Available</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Once an admin opens a society health camp and assigns patients, they will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-4">
      {/* Top Workspace Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-soft sm:p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#014C5E] text-white">
            <Stethoscope className="size-5" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-base font-semibold text-[#013A48] sm:text-lg">
              Health Camp Consultations
            </h1>
            <p className="hidden text-xs text-muted-foreground sm:block">
              Review nurse vitals, ECGs &amp; lab reports, then sign Rx #1 and any follow-up prescriptions.
            </p>
          </div>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          {camps.length > 1 && (
            <select
              aria-label="Select health camp"
              value={selectedCampId}
              onChange={(e) => {
                setSelectedCampId(e.target.value);
                setSelectedId(null);
                setScopeInitialized(false);
              }}
              className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base font-medium md:h-9 md:text-xs lg:max-w-xs"
            >
              {camps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.society.name} · {c.title}
                </option>
              ))}
            </select>
          )}

          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="ml-auto size-11 shrink-0 md:size-9"
            onClick={() => void loadRegistrations(false)}
            aria-label="Refresh patient list"
            title="Refresh patient list"
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-danger/30 bg-danger-bg px-4 py-3 text-xs text-danger">
          {error}
        </div>
      )}

      {/* Split Workspace: Patient Queue (Left) + Clinical Chart & Rx Composer (Right) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* LEFT PANE: Patient Queue & Search */}
        <aside
          className={cn(
            "flex min-w-0 flex-col rounded-2xl border border-border bg-card shadow-soft lg:col-span-4 xl:col-span-4",
            mobileShowChart && "hidden lg:flex",
          )}
        >
          <div className="space-y-3 border-b border-border p-3.5">
            {/* Scope Toggle: Assigned to Me vs All Camp Users */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/60 p-1">
              <button
                type="button"
                onClick={() => setScopeFilter("assigned")}
                aria-pressed={scopeFilter === "assigned"}
                className={cn(
                  "flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold transition-colors md:min-h-0 md:px-2.5 md:text-xs",
                  scopeFilter === "assigned"
                    ? "bg-[#014C5E] text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <UserCheck className="size-3.5 shrink-0" />
                <span>
                  <span className="sm:hidden">Mine</span>
                  <span className="hidden sm:inline">Assigned to Me</span> ({counts.assignedCount})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter("all")}
                aria-pressed={scopeFilter === "all"}
                className={cn(
                  "flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-semibold transition-colors md:min-h-0 md:px-2.5 md:text-xs",
                  scopeFilter === "all"
                    ? "bg-[#014C5E] text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Users className="size-3.5 shrink-0" />
                <span>
                  <span className="sm:hidden">All</span>
                  <span className="hidden sm:inline">All Camp Users</span> ({counts.allCount})
                </span>
              </button>
            </div>

            {/* Instant Search */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground md:size-3.5" />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, mobile, booking ID, flat"
                aria-label="Search patients"
                className="h-11 pr-11 pl-9 md:h-9 md:pr-8 md:pl-8 md:text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted md:right-1 md:size-7"
                >
                  <X className="size-4 md:size-3.5" />
                </button>
              )}
            </div>

            {/* Queue Stage Pills */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: "all", label: "All" },
                  { key: "awaiting_rx1", label: `Awaiting Rx #1 (${counts.awaitingRx1})` },
                  { key: "needs_rx2", label: `Needs Rx #2 (${counts.needsRx2})` },
                  { key: "rx_issued", label: `Rx Issued (${counts.rxIssued})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setQueueFilter(tab.key)}
                  aria-pressed={queueFilter === tab.key}
                  className={cn(
                    "rounded-full border px-2.5 py-1 font-medium transition-colors",
                    TAP_CHIP,
                    queueFilter === tab.key
                      ? "border-[#014C5E] bg-[#E4EFF2] text-[#013A48] font-semibold"
                      : "border-border bg-background text-muted-foreground hover:bg-muted",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Patient Cards */}
          <div className="divide-y divide-border/70 lg:max-h-[calc(100vh-280px)] lg:overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                <p className="font-medium text-foreground">No patients match this filter.</p>
                {scopeFilter === "assigned" && counts.allCount > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-3 h-11 text-sm md:h-8 md:text-xs"
                    onClick={() => setScopeFilter("all")}
                  >
                    Browse All {counts.allCount} Camp Users
                  </Button>
                )}
              </div>
            ) : (
              filtered.map((reg) => {
                const isSelected = selectedReg?.id === reg.id;
                const rxCount = reg.prescriptions?.length ?? 0;
                const dueForRx2 = needsSecondPrescription(reg);
                const assignedToMe = Boolean(currentDoctorId && reg.assignedDoctorId === currentDoctorId);

                return (
                  <button
                    key={reg.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(reg.id);
                      setMobileShowChart(true);
                    }}
                    className={cn(
                      "w-full min-w-0 px-3.5 py-3 text-left transition-colors hover:bg-muted/35",
                      isSelected && "border-l-4 border-l-[#014C5E] bg-[#F6FAFB]",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-foreground">
                            {reg.patientName}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {reg.patientAge}
                            {reg.patientGender[0]?.toUpperCase()}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          <span className="font-mono font-semibold text-[#014C5E]">{reg.bookingCode}</span>
                          {" · "}
                          {[reg.towerBlock, reg.flatNumber].filter(Boolean).join(" ") || `+91 ${reg.phone}`}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {rxCount > 0 ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                            Rx #{rxCount}
                          </span>
                        ) : (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                            No Rx
                          </span>
                        )}
                        {dueForRx2 && (
                          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                            Rx #{rxCount + 1} Ready
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Vitals + Diagnostic Quick Strip */}
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      {assignedToMe && (
                        <span className="rounded bg-[#E4EFF2] px-1.5 py-0.5 text-[10px] font-semibold text-[#014C5E]">
                          Assigned to you
                        </span>
                      )}
                      {reg.vitals?.hasRedFlag && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-danger-bg px-1.5 py-0.5 text-[10px] font-bold text-danger">
                          <AlertTriangle className="size-2.5" />
                          Red Flag
                        </span>
                      )}
                      {reg.vitals?.bpSystolic && reg.vitals?.bpDiastolic && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                          BP {reg.vitals.bpSystolic}/{reg.vitals.bpDiastolic}
                        </span>
                      )}
                      {reg.vitals?.spo2 && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                          SpO2 {reg.vitals.spo2}%
                        </span>
                      )}
                      {reg.vitals?.sugarMgDl && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                          Sugar {reg.vitals.sugarMgDl}
                        </span>
                      )}
                      {reg.latestEcg && (
                        <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 ring-1 ring-rose-200">
                          ECG ✓
                        </span>
                      )}
                      {reg.latestReport && (
                        <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 ring-1 ring-sky-200">
                          Lab PDF ✓
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Patient Clinical Chart + Multi-Rx Funnel */}
        <section
          className={cn(
            "min-w-0 lg:col-span-8 xl:col-span-8",
            !mobileShowChart && "hidden lg:block",
          )}
        >
          {selectedReg ? (
            <CampPatientClinicalChart
              key={`${selectedReg.id}:${selectedReg.prescriptions?.length ?? 0}:${selectedReg.version}`}
              campId={selectedCampId}
              registration={selectedReg}
              catalog={catalog}
              onBackMobile={() => setMobileShowChart(false)}
              onPreviewDocument={(doc) => setDocPreview(doc)}
              onPrescriptionSigned={() => void loadRegistrations(true)}
            />
          ) : (
            <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card p-8 text-center">
              <Stethoscope className="size-10 text-muted-foreground/60" />
              <h2 className="mt-3 font-display text-base font-semibold">Select a patient from the queue</h2>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Review recorded vitals, uploaded ECGs &amp; lab reports, and write Rx #1 or a follow-up prescription.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Inline Authenticated Preview Modal (ECG image/PDF or Lab PDF) */}
      <Dialog open={Boolean(docPreview)} onOpenChange={(open) => !open && setDocPreview(null)}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileText className="size-4 text-[#014C5E]" />
              {docPreview?.title}
            </DialogTitle>
            <DialogDescription className="text-xs break-words">{docPreview?.subtitle}</DialogDescription>
          </DialogHeader>

          {docPreview && (
            <div className="space-y-3">
              {!activePreviewState ? (
                <div className="flex h-[50vh] items-center justify-center rounded-xl border border-border bg-muted/20 sm:h-[62vh]">
                  <Loader2 className="size-6 animate-spin text-[#014C5E]" />
                </div>
              ) : activePreviewState.error ? (
                <div className="rounded-xl border border-danger/30 bg-danger-bg p-4 text-xs text-danger">
                  {activePreviewState.error}
                </div>
              ) : docPreview.mimeType.startsWith("image/") ? (
                <div className="flex max-h-[65vh] items-center justify-center overflow-auto rounded-xl border border-border bg-muted/20 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activePreviewState.url ?? ""}
                    alt={docPreview.title}
                    className="max-h-[62vh] w-auto rounded-lg object-contain"
                  />
                </div>
              ) : (
                <iframe
                  title={docPreview.title}
                  src={activePreviewState.url ?? ""}
                  className="h-[60vh] w-full rounded-xl border border-border bg-white sm:h-[65vh]"
                />
              )}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-11 min-w-0 md:h-8"
                  onClick={() =>
                    void openAuthenticatedBlob(`${docPreview.apiPath}?download=1`, docPreview.filename).catch((err) =>
                      toast.error("Download failed", { description: errorMessage(err) }),
                    )
                  }
                >
                  <Download className="mr-1.5 size-3.5" />
                  <span className="truncate">Download ({docPreview.filename})</span>
                </Button>
                <Button type="button" size="sm" className="h-11 md:h-8" onClick={() => setDocPreview(null)}>
                  Close
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Right-Pane Patient Clinical Chart + Multi-Rx Funnel
// ---------------------------------------------------------------------------

/** A card whose body can be folded away (handy on a phone, where panels stack). Open by default. */
function CollapsiblePanel({
  title,
  icon,
  meta,
  className,
  children,
}: {
  title: string;
  icon: ReactNode;
  meta?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const contentId = useId();
  return (
    <section className={cn("min-w-0 rounded-2xl border border-border bg-card p-3 shadow-soft sm:p-4", className)}>
      <h3 className="text-sm font-semibold text-[#013A48]">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((v) => !v)}
          className="-my-1.5 flex min-h-11 w-full items-center justify-between gap-2 rounded-lg text-left outline-none focus-ring md:min-h-8"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {icon}
            {title}
          </span>
          <span className="flex shrink-0 items-center gap-2 text-[11px] font-normal text-muted-foreground">
            {meta}
            <ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} />
          </span>
        </button>
      </h3>
      <div id={contentId} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

function CampPatientClinicalChart({
  campId,
  registration,
  catalog,
  onBackMobile,
  onPreviewDocument,
  onPrescriptionSigned,
}: {
  campId: string;
  registration: AdminCampRegistrationDto;
  catalog: CampCatalogItemDto[];
  onBackMobile: () => void;
  onPreviewDocument: (doc: {
    title: string;
    subtitle: string;
    apiPath: string;
    mimeType: string;
    filename: string;
  }) => void;
  onPrescriptionSigned: () => void;
}) {
  const existingRx = useMemo(
    () => registration.prescriptions ?? [],
    [registration.prescriptions],
  );
  const nextVersion = existingRx.length + 1;
  const dueForRx2 = needsSecondPrescription(registration);
  const ccId = useId();
  const dxId = useId();

  // Show composer immediately if Rx #1 has not been written yet; otherwise let doctor click "+ Write Rx #2"
  const [composerOpen, setComposerOpen] = useState<boolean>(() => existingRx.length === 0);

  // Composer state
  const [rxStage, setRxStage] = useState<CampPrescriptionStage>(() =>
    existingRx.length === 0 ? "initial" : "post_test",
  );
  // Typed by camp staff at the desk's consult step (stored '' by default, never seeded).
  const [chiefComplaints, setChiefComplaints] = useState(
    () => registration.consultation?.chiefComplaints ?? "",
  );
  const [diagnosisText, setDiagnosisText] = useState("");
  const [medications, setMedications] = useState<MedDraft[]>(() => [emptyMed("med-0")]);
  const [recommendedTests, setRecommendedTests] = useState<string[]>([]);
  const [customTestInput, setCustomTestInput] = useState("");
  const [recommendedCatalogIds, setRecommendedCatalogIds] = useState<string[]>([]);
  const [addCatalogToPass, setAddCatalogToPass] = useState(false);
  const [advice, setAdvice] = useState<string[]>([]);
  const [customAdviceInput, setCustomAdviceInput] = useState("");
  const [followUpText, setFollowUpText] = useState("");
  const [followUpNeeded, setFollowUpNeeded] = useState(false);
  const [emergencyReferral, setEmergencyReferral] = useState(false);
  const [notesForPatient, setNotesForPatient] = useState("");
  const [signing, setSigning] = useState(false);

  const paidCatalog = useMemo(
    () => catalog.filter((c) => !c.isFree && c.isActive),
    [catalog],
  );

  const carryForwardFromLatestRx = () => {
    const prev = existingRx[existingRx.length - 1];
    if (!prev) return;
    setRxStage("post_test");
    if (prev.chiefComplaints) setChiefComplaints(prev.chiefComplaints);
    if (prev.diagnosisText) setDiagnosisText(prev.diagnosisText);
    if (prev.medications.length > 0) {
      // Older rows (OD / BD / "1-0-1", route PO) come across in today's dosing language.
      setMedications(prev.medications.map((m) => ({ ...normalizeDosing(m), key: nextMedKey() })));
    }
    if (prev.advice.length > 0) setAdvice([...prev.advice]);
    setComposerOpen(true);
    toast.info(`Carried forward diagnosis & meds from Rx #${prev.version}`);
  };

  const updateMed = (key: string, patch: Partial<PrescriptionItem>) =>
    setMedications((prev) => prev.map((m) => (m.key === key ? { ...m, ...patch } : m)));

  const activeMeds = medications.filter((m) => m.medicine.trim().length > 0);
  const blockedMeds = activeMeds
    .map((m) => ({ med: m.medicine, cls: classifyPrescriptionItem(m) }))
    .filter((x) => x.cls.blocked);
  const untimedMeds = activeMeds.filter((m) => hasNoDoseTime(m.frequency));

  const handleAddCustomTest = () => {
    const val = customTestInput.trim();
    if (!val) return;
    if (!recommendedTests.some((t) => t.toLowerCase() === val.toLowerCase())) {
      setRecommendedTests((prev) => [...prev, val]);
    }
    setCustomTestInput("");
  };

  const handleAddCustomAdvice = () => {
    const val = customAdviceInput.trim();
    if (!val) return;
    if (!advice.includes(val)) setAdvice((prev) => [...prev, val]);
    setCustomAdviceInput("");
  };

  const handleSignPrescription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (diagnosisText.trim().length < 2) {
      toast.error("Please enter a diagnosis before signing.");
      document.getElementById(dxId)?.focus();
      return;
    }
    if (blockedMeds.length > 0) {
      toast.error("Remove prohibited Schedule X / NDPS medications before signing.");
      return;
    }
    if (untimedMeds.length > 0) {
      toast.error(`Choose when to take ${untimedMeds[0].medicine.trim()}, or pick "Only when needed (SOS)".`);
      return;
    }

    setSigning(true);
    try {
      const res = await api.post<{
        prescription: CampPrescriptionDto;
        addedTestsCount: number;
      }>(`/admin/camps/${campId}/registrations/${registration.id}/prescriptions`, {
        rxStage,
        chiefComplaints: chiefComplaints.trim(),
        // The form asks for complaints and diagnosis only; the API still accepts findings.
        clinicalFindings: "",
        diagnosisText: diagnosisText.trim(),
        medications: activeMeds.map(toPrescriptionItem),
        recommendedTests,
        recommendedCatalogItemIds: recommendedCatalogIds,
        addCatalogItemIds: addCatalogToPass ? recommendedCatalogIds : [],
        advice,
        followUpText: followUpText.trim() || null,
        followUpNeeded: followUpNeeded || Boolean(followUpText.trim()),
        emergencyReferral,
        notesForPatient: notesForPatient.trim(),
      });

      const seal = formatSealId(res.prescription.contentSha256);
      toast.success(`Prescription #${res.prescription.version} signed & issued · Seal ${seal}`, {
        description:
          res.addedTestsCount > 0
            ? `${res.addedTestsCount} recommended camp test(s) were also added to the resident's pass.`
            : "Now visible and downloadable on the resident's Health Camp Pass.",
      });
      setComposerOpen(false);
      onPrescriptionSigned();
    } catch (err) {
      toast.error("Could not sign prescription", { description: errorMessage(err) });
    } finally {
      setSigning(false);
    }
  };

  const vitals = registration.vitals;
  const hasLaterHalfItems = registration.items.some((i) =>
    ["FREE_ECG", "CAMP_IV_THERAPY", "CAMP_WOUND_CARE"].includes(i.code),
  );

  return (
    <div className="space-y-4">
      {/* Patient Identity */}
      <div className="rounded-2xl border border-border bg-card p-3 shadow-soft sm:p-4">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="-mt-1 -ml-2 mb-1 h-11 gap-1.5 px-2 text-sm lg:hidden"
          onClick={onBackMobile}
        >
          <ArrowLeft className="size-4" />
          All patients
        </Button>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 font-display text-lg font-semibold break-words text-[#013A48]">
              {registration.patientName}
            </h2>
            <span className="rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium">
              {registration.patientAge}y · {registration.patientGender}
            </span>
            <span className="rounded-full bg-[#E4EFF2] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#014C5E]">
              {registration.bookingCode}
            </span>
            <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {CAMP_STATUS_LABELS[registration.status]}
            </span>
          </div>
          <p className="mt-1 text-xs break-words text-muted-foreground">
            +91 {registration.phone}
            {registration.towerBlock || registration.flatNumber
              ? ` · ${[registration.towerBlock, registration.flatNumber].filter(Boolean).join(" · ")}`
              : ""}
            {registration.bookedSlot ? ` · Slot: ${registration.bookedSlot.label}` : ""}
            {registration.assignedDoctorName ? ` · Assigned: ${registration.assignedDoctorName}` : ""}
          </p>
        </div>

        {/* Selected Camp Items Strip */}
        {registration.items.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3">
            <span className="text-[11px] font-semibold text-muted-foreground">Booked Services:</span>
            {registration.items.map((item) => (
              <span
                key={item.id}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[11px] font-medium break-words",
                  item.code === "FREE_ECG"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                    : item.code === "CAMP_IV_THERAPY" || item.code === "CAMP_WOUND_CARE"
                      ? "border-amber-300 bg-amber-50 text-amber-900"
                      : "border-border bg-muted/40 text-foreground",
                )}
              >
                {item.name}
              </span>
            ))}
            {hasLaterHalfItems && (
              <span className="text-[11px] text-amber-800">· Afternoon 3–6 PM care included</span>
            )}
          </div>
        )}
      </div>

      {/* Recorded Vitals + Uploaded ECG & Lab Report Grid */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Vitals Card */}
        <CollapsiblePanel
          className="xl:col-span-7"
          title="Recorded Camp Vitals"
          icon={<Activity className="size-4 shrink-0 text-[#0B6E75]" />}
          meta={
            vitals ? (
              <span>
                {new Date(vitals.recordedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
              </span>
            ) : null
          }
        >
          {vitals ? (
            <>
              {vitals.hasRedFlag && (
                <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-bg px-3 py-2 text-xs text-danger">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-bold">Critical Vitals Red Flag</p>
                    <p className="text-[11px] break-words">{vitals.redFlagCodes.join(" · ") || "Immediate physician review required"}</p>
                  </div>
                </div>
              )}

              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                <VitalTile
                  label="Blood Pressure"
                  value={vitals.bpSystolic && vitals.bpDiastolic ? `${vitals.bpSystolic}/${vitals.bpDiastolic}` : "—"}
                  unit="mmHg"
                  badge={vitals.bpRiskBucket}
                />
                <VitalTile
                  label="SpO2"
                  value={vitals.spo2 != null ? `${vitals.spo2}%` : "—"}
                  unit="O₂ Sat"
                  badge={vitals.spo2RiskBucket}
                />
                <VitalTile
                  label={`Sugar (${vitals.sugarType ?? "random"})`}
                  value={vitals.sugarMgDl != null ? `${vitals.sugarMgDl}` : "—"}
                  unit="mg/dL"
                  badge={vitals.sugarRiskBucket}
                />
                <VitalTile
                  label="Pulse"
                  value={vitals.heartRateBpm != null ? `${vitals.heartRateBpm}` : "—"}
                  unit="bpm"
                />
                <VitalTile
                  label="Temperature"
                  value={vitals.temperatureF != null ? `${vitals.temperatureF}` : "—"}
                  unit="°F"
                />
                <div className="min-w-0 rounded-xl border border-border bg-muted/20 p-2.5">
                  <div className="text-[10px] font-medium text-muted-foreground uppercase">Weight / BMI</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-foreground tabular-nums">
                    {vitals.bmi != null ? `BMI ${vitals.bmi}` : vitals.weightKg != null ? `${vitals.weightKg} kg` : "—"}
                  </div>
                  {vitals.bmiRiskBucket ? (
                    <span
                      className={cn(
                        "mt-1 inline-block rounded-full border px-1.5 py-0.5 text-[10px] font-semibold",
                        BMI_BADGE_CLASS[vitals.bmiRiskBucket],
                      )}
                    >
                      {CAMP_BMI_LABELS[vitals.bmiRiskBucket]}
                    </span>
                  ) : (
                    <div className="text-[10px] text-muted-foreground">
                      {vitals.weightKg ? `${vitals.weightKg} kg` : ""}
                      {vitals.heightCm ? ` · ${vitals.heightCm} cm` : ""}
                    </div>
                  )}
                </div>
              </div>

              {vitals.nurseNotes && (
                <p className="mt-2.5 rounded-lg bg-muted/40 px-3 py-2 text-xs break-words text-muted-foreground">
                  <strong className="text-foreground">Nurse note:</strong> {vitals.nurseNotes}
                </p>
              )}
            </>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground">
              Vitals have not been recorded at the canopy desk yet.
            </p>
          )}
        </CollapsiblePanel>

        {/* Uploaded ECG & Lab Report Attachments */}
        <CollapsiblePanel
          className="xl:col-span-5"
          title="ECG & Lab Reports"
          icon={<FlaskConical className="size-4 shrink-0 text-[#0B6E75]" />}
        >
          <div className="mt-3 space-y-3">
            {/* Separate 12-Lead ECG Card */}
            <div className="rounded-xl border border-border bg-[#F6FAFB] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <HeartPulse className="size-4 shrink-0 text-rose-600" />
                  <span className="text-xs font-semibold text-foreground">12-Lead Smart ECG</span>
                </div>
                {registration.latestEcg ? (
                  <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                    v{registration.latestEcg.version} Ready
                  </span>
                ) : (
                  <span className="shrink-0 text-[11px] text-muted-foreground">Not uploaded</span>
                )}
              </div>

              {registration.latestEcg && (
                <div className="mt-2 space-y-2">
                  <div className="text-[11px] break-words text-muted-foreground">
                    {registration.latestEcg.heartRateBpm ? `HR ${registration.latestEcg.heartRateBpm} bpm · ` : ""}
                    {registration.latestEcg.rhythmNote || registration.latestEcg.displayFilename}
                  </div>
                  {registration.latestEcg.adminNotes && (
                    <p className="text-[11px] break-words text-foreground">{registration.latestEcg.adminNotes}</p>
                  )}
                  <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-11 gap-1 bg-white text-sm md:h-7 md:text-[11px]"
                      onClick={() =>
                        onPreviewDocument({
                          title: `12-Lead ECG · ${registration.patientName}`,
                          subtitle: `${registration.bookingCode} · ${registration.latestEcg!.displayFilename}`,
                          apiPath: `/camp/registrations/${registration.id}/ecg`,
                          mimeType: registration.latestEcg!.mimeType,
                          filename: registration.latestEcg!.displayFilename,
                        })
                      }
                    >
                      <Eye className="size-3.5 md:size-3" />
                      Preview ECG
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-11 gap-1 text-sm md:h-7 md:text-[11px]"
                      onClick={() =>
                        void openAuthenticatedBlob(
                          `/camp/registrations/${registration.id}/ecg?download=1`,
                          registration.latestEcg!.displayFilename,
                        ).catch((err) => toast.error("ECG download failed", { description: errorMessage(err) }))
                      }
                    >
                      <Download className="size-3.5 md:size-3" />
                      Download
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Lab Report PDF Card */}
            <div className="rounded-xl border border-border bg-[#F6FAFB] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="size-4 shrink-0 text-[#014C5E]" />
                  <span className="text-xs font-semibold text-foreground">Diagnostic Lab Report</span>
                </div>
                {registration.latestReport ? (
                  <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-900">
                    v{registration.latestReport.version} Ready
                  </span>
                ) : (
                  <span className="shrink-0 text-[11px] text-muted-foreground">Pending upload</span>
                )}
              </div>

              {registration.latestReport && (
                <div className="mt-2 space-y-2">
                  <div className="text-[11px] break-all text-muted-foreground">
                    {registration.latestReport.displayFilename} · {(registration.latestReport.sizeBytes / 1024).toFixed(0)} KB
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-11 gap-1 bg-white text-sm md:h-7 md:text-[11px]"
                      onClick={() =>
                        onPreviewDocument({
                          title: `Lab Report PDF · ${registration.patientName}`,
                          subtitle: `${registration.bookingCode} · ${registration.latestReport!.displayFilename}`,
                          apiPath: `/camp/registrations/${registration.id}/report`,
                          mimeType: "application/pdf",
                          filename: registration.latestReport!.displayFilename,
                        })
                      }
                    >
                      <Eye className="size-3.5 md:size-3" />
                      Preview PDF
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-11 gap-1 text-sm md:h-7 md:text-[11px]"
                      onClick={() =>
                        void openAuthenticatedBlob(
                          `/camp/registrations/${registration.id}/report?download=1`,
                          registration.latestReport!.displayFilename,
                        ).catch((err) => toast.error("Report download failed", { description: errorMessage(err) }))
                      }
                    >
                      <Download className="size-3.5 md:size-3" />
                      Download
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </CollapsiblePanel>
      </div>

      {/* Signed Prescriptions History (Rx #1, Rx #2, ...) */}
      {existingRx.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#013A48]">
              <ShieldCheck className="size-4 text-[#1E9563]" />
              Signed Prescriptions ({existingRx.length})
            </h3>
            {!composerOpen && (
              <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-11 text-sm md:h-8 md:text-xs"
                  onClick={carryForwardFromLatestRx}
                >
                  <Sparkles className="mr-1.5 size-3.5 text-[#014C5E]" />
                  Carry Forward Rx #{existingRx.length}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-11 gap-1.5 bg-[#014C5E] text-sm text-white hover:bg-[#013A48] md:h-8 md:text-xs"
                  onClick={() => {
                    setRxStage("post_test");
                    setComposerOpen(true);
                  }}
                >
                  <ClipboardPlus className="size-3.5" />
                  Write Prescription #{nextVersion}
                </Button>
              </div>
            )}
          </div>

          {dueForRx2 && !composerOpen && (
            <div className="flex flex-col gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs text-indigo-950 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <span>
                <strong>Ready for Rx #{nextVersion}:</strong>{" "}
                {registration.latestReport || registration.latestEcg
                  ? "New diagnostic results are available — review and issue the post-test prescription."
                  : "Tests or follow-up were recommended in Rx #1 — issue Rx #2 once test results are reviewed."}
              </span>
              <Button
                type="button"
                size="sm"
                className="h-11 bg-indigo-700 text-sm text-white hover:bg-indigo-800 md:h-7 md:text-xs"
                onClick={() => {
                  setRxStage("post_test");
                  setComposerOpen(true);
                }}
              >
                Start Rx #{nextVersion}
              </Button>
            </div>
          )}

          {existingRx.map((rx) => (
            <div
              key={rx.id}
              className="min-w-0 rounded-2xl border border-border bg-card p-3 shadow-soft sm:p-4"
            >
              <div className="flex flex-col gap-2 border-b border-border/70 pb-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#014C5E] px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      Rx #{rx.version}
                    </span>
                    <span className="rounded-full bg-[#E4EFF2] px-2.5 py-0.5 text-[11px] font-semibold text-[#014C5E]">
                      {CAMP_PRESCRIPTION_STAGE_LABELS[rx.rxStage]}
                    </span>
                    <VerifiedRecordPill version={rx.version} doctorName={rx.doctorName} className="max-w-full" />
                  </div>
                  <p className="mt-1.5 text-sm font-semibold break-words text-foreground">
                    Diagnosis: {rx.diagnosisText}
                  </p>
                </div>

                {rx.pdfDownloadUrl && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-11 gap-1.5 text-sm md:h-8 md:text-xs"
                    onClick={() =>
                      void openAuthenticatedBlob(
                        `/camp/registrations/${registration.id}/prescriptions/${rx.id}/pdf?download=1`,
                        `Nivar-Prescription-${registration.bookingCode}-Rx${rx.version}.pdf`,
                      ).catch((err) => toast.error("Could not download Rx PDF", { description: errorMessage(err) }))
                    }
                  >
                    <Download className="size-3.5" />
                    Download Rx #{rx.version} PDF
                  </Button>
                )}
              </div>

              {(rx.chiefComplaints || rx.clinicalFindings) && (
                <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                  {rx.chiefComplaints && (
                    <div className="rounded-lg bg-muted/35 p-2.5 break-words">
                      <span className="font-semibold text-muted-foreground">Chief complaints: </span>
                      <span className="text-foreground">{rx.chiefComplaints}</span>
                    </div>
                  )}
                  {/* Older prescriptions may carry examination notes; new ones no longer ask for them. */}
                  {rx.clinicalFindings && (
                    <div className="rounded-lg bg-muted/35 p-2.5 break-words">
                      <span className="font-semibold text-muted-foreground">Findings: </span>
                      <span className="text-foreground">{rx.clinicalFindings}</span>
                    </div>
                  )}
                </div>
              )}

              {rx.medications.length > 0 && (
                <div className="mt-3">
                  <PrescribedMedicineList items={rx.medications} />
                </div>
              )}

              {rx.recommendedTests.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-indigo-900">Recommended Tests:</span>
                  {rx.recommendedTests.map((t) => (
                    <span
                      key={t}
                      className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium break-words text-indigo-900"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {rx.advice.length > 0 && (
                <ul className="mt-3 list-disc space-y-0.5 pl-4 text-xs break-words text-muted-foreground">
                  {rx.advice.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                <span className="break-words">
                  {rx.followUpText ? `Follow-up: ${rx.followUpText}` : "Signed & locked (immutable)"}
                </span>
                <span className="font-mono break-all">
                  Seal {formatSealId(rx.contentSha256)}
                  {rx.signedAt ? ` · ${new Date(rx.signedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* New Prescription Composer (Rx #1 or Rx #2+) */}
      {composerOpen && (
        <form
          onSubmit={(e) => void handleSignPrescription(e)}
          onKeyDown={(e) => {
            // Only the sign button submits: Enter in a single-line field must not issue the prescription.
            const t = e.target as HTMLElement;
            if (e.key === "Enter" && t instanceof HTMLInputElement && t.type !== "submit" && t.type !== "button") {
              e.preventDefault();
            }
          }}
          className="min-w-0 space-y-4 rounded-2xl border-2 border-[#014C5E]/30 bg-card p-3 shadow-soft sm:p-5"
        >
          <div className="flex flex-col gap-2 border-b border-border pb-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="flex items-center gap-2 font-display text-base font-semibold text-[#013A48]">
                <ClipboardPlus className="size-4 shrink-0 text-[#014C5E]" />
                {nextVersion === 1 ? "Write Prescription (Rx #1)" : `Write Prescription #${nextVersion}`}
              </h3>
              <p className="text-xs text-muted-foreground">
                TPG 2020 compliant · Previous signed prescriptions stay untouched and verifiable.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                aria-label="Prescription stage"
                value={rxStage}
                onChange={(e) => setRxStage(e.target.value as CampPrescriptionStage)}
                className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-base font-medium sm:flex-none md:h-8 md:text-xs"
              >
                <option value="initial">Initial Consultation Rx</option>
                <option value="post_test">Post-Test Review Rx</option>
                <option value="follow_up">Follow-Up Rx</option>
                <option value="addendum">Addendum Rx</option>
              </select>
              {existingRx.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-11 text-sm md:h-8 md:text-xs"
                  onClick={() => setComposerOpen(false)}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>

          {/* Chief complaints + Diagnosis: the only two clinical text fields */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="min-w-0">
              <Label htmlFor={ccId} className="text-sm md:text-xs">
                Chief complaints
              </Label>
              <Textarea
                id={ccId}
                rows={3}
                value={chiefComplaints}
                onChange={(e) => setChiefComplaints(e.target.value)}
                placeholder="Symptoms, duration, relevant history"
                className="mt-1 bg-white"
              />
            </div>
            <div className="min-w-0">
              <Label htmlFor={dxId} className="text-sm md:text-xs">
                Diagnosis <span className="text-danger">*</span>
              </Label>
              <Textarea
                id={dxId}
                rows={3}
                required
                aria-required
                value={diagnosisText}
                onChange={(e) => setDiagnosisText(e.target.value)}
                placeholder="Diagnosis"
                className="mt-1 bg-white"
              />
            </div>
          </div>

          {/* Medicines */}
          <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-2.5 sm:p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[#013A48]">Medicines</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-11 gap-1 bg-white text-sm md:h-8 md:text-xs"
                onClick={() => setMedications((prev) => [...prev, emptyMed(nextMedKey())])}
              >
                <Plus className="size-4" />
                Add medicine
              </Button>
            </div>

            {blockedMeds.length > 0 && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-bg px-3 py-2 text-xs text-danger">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 break-words">
                  <strong>TPG 2020 Block:</strong> Schedule X / NDPS substances cannot be prescribed over telemedicine (
                  {blockedMeds.map((b) => b.med).join(", ")}).
                </span>
              </div>
            )}

            <div className="space-y-3">
              {medications.map((med, idx) => {
                const cls = med.medicine.trim() ? classifyPrescriptionItem(med) : null;
                return (
                  <MedicineRowEditor
                    key={med.key}
                    index={idx}
                    value={med}
                    onChange={(patch) => updateMed(med.key, patch)}
                    onRemove={
                      medications.length > 1
                        ? () => setMedications((prev) => prev.filter((m) => m.key !== med.key))
                        : undefined
                    }
                    autoFocusName={idx > 0 && idx === medications.length - 1 && !med.medicine}
                    tone={cls?.blocked ? "blocked" : "default"}
                  >
                    {cls && (
                      <p
                        className={cn(
                          "mt-2 text-xs break-words md:text-[11px]",
                          cls.blocked ? "font-bold text-danger" : "text-muted-foreground",
                        )}
                      >
                        TPG 2020: {cls.reason}
                      </p>
                    )}
                  </MedicineRowEditor>
                );
              })}
            </div>
          </div>

          {/* Recommended Lab Tests (Enables Rx #2 Post-Test Workflow) */}
          <div className="space-y-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/35 p-3 sm:p-3.5">
            <Label className="text-sm font-semibold text-indigo-950 md:text-xs">
              Recommended tests{" "}
              <span className="font-normal text-indigo-900/80">(if ordered, patient appears in &quot;Needs Rx #2&quot;)</span>
            </Label>

            {/* Quick standard diagnostic chips */}
            <div className="flex flex-wrap gap-1.5">
              {DIAGNOSTIC_ORDER_CHIPS.map((testName) => {
                const picked = recommendedTests.includes(testName);
                return (
                  <button
                    key={testName}
                    type="button"
                    aria-pressed={picked}
                    onClick={() =>
                      setRecommendedTests((prev) =>
                        picked ? prev.filter((x) => x !== testName) : [...prev, testName],
                      )
                    }
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 font-medium transition-colors",
                      TAP_CHIP,
                      picked
                        ? "border-indigo-700 bg-indigo-700 text-white"
                        : "border-indigo-200 bg-white text-indigo-900 hover:bg-indigo-50",
                    )}
                  >
                    {picked ? "✓ " : "+ "}
                    {testName}
                  </button>
                );
              })}
            </div>

            {/* Custom test input */}
            <div className="flex gap-2">
              <Input
                value={customTestInput}
                onChange={(e) => setCustomTestInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomTest();
                  }
                }}
                aria-label="Add another test"
                placeholder="Add another test"
                className="h-11 min-w-0 bg-white md:h-8 md:text-xs"
              />
              <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 bg-white text-sm md:h-8 md:text-xs" onClick={handleAddCustomTest}>
                Add Test
              </Button>
            </div>

            {/* Subsidized Camp Catalog Tests */}
            {paidCatalog.length > 0 && (
              <div className="border-t border-indigo-200/70 pt-2.5">
                <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <span className="text-xs font-medium text-indigo-900 md:text-[11px]">
                    Or pick subsidized camp tests available on-site today:
                  </span>
                  <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-indigo-950 md:min-h-0 md:gap-1.5 md:text-[11px]">
                    <input
                      type="checkbox"
                      className="size-5 md:size-auto"
                      checked={addCatalogToPass}
                      onChange={(e) => setAddCatalogToPass(e.target.checked)}
                    />
                    Also add picked tests to resident&apos;s Camp Pass
                  </label>
                </div>
                <div className="mt-1.5 grid grid-cols-1 gap-1 sm:grid-cols-2 md:max-h-32 md:overflow-y-auto">
                  {paidCatalog.map((item) => {
                    const checked = recommendedCatalogIds.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className={cn(
                          "flex min-h-11 cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1 text-sm md:min-h-0 md:text-[11px]",
                          checked
                            ? "border-indigo-600 bg-indigo-100/70 font-semibold text-indigo-950"
                            : "border-indigo-200/70 bg-white",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2 md:gap-1.5">
                          <input
                            type="checkbox"
                            className="size-5 shrink-0 md:size-auto"
                            checked={checked}
                            onChange={() =>
                              setRecommendedCatalogIds((prev) =>
                                checked ? prev.filter((x) => x !== item.id) : [...prev, item.id],
                              )
                            }
                          />
                          <span className="truncate">{item.name}</span>
                        </span>
                        <span className="ml-2 shrink-0 font-mono text-[#014C5E]">₹{item.campPrice}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Advice & Follow-Up */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-3">
            <div className="min-w-0">
              <Label className="text-sm md:text-xs">Patient Advice &amp; Lifestyle</Label>
              <div className="mt-1.5 flex flex-wrap gap-1.5 md:gap-1">
                {ADVICE_TEMPLATES.slice(0, 6).map((tip) => {
                  const picked = advice.includes(tip);
                  return (
                    <button
                      key={tip}
                      type="button"
                      aria-pressed={picked}
                      onClick={() =>
                        setAdvice((prev) => (picked ? prev.filter((x) => x !== tip) : [...prev, tip]))
                      }
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-left transition-colors md:text-[10px]",
                        TAP_CHIP,
                        picked
                          ? "border-[#014C5E] bg-[#014C5E] text-white"
                          : "border-border bg-muted/30 text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {tip}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-1.5">
                <Input
                  value={customAdviceInput}
                  onChange={(e) => setCustomAdviceInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCustomAdvice();
                    }
                  }}
                  aria-label="Custom advice"
                  placeholder="Custom advice"
                  className="h-11 min-w-0 md:h-8 md:text-xs"
                />
                <Button type="button" size="sm" variant="outline" className="h-11 shrink-0 text-sm md:h-8 md:text-xs" onClick={handleAddCustomAdvice}>
                  Add
                </Button>
              </div>
              {advice.length > 0 && (
                <ul className="mt-2 space-y-1 text-sm md:text-[11px]">
                  {advice.map((a, i) => (
                    <li key={i} className="flex items-center justify-between gap-2 rounded bg-muted/40 py-0.5 pr-0.5 pl-2 md:py-1 md:pr-2">
                      <span className="min-w-0 break-words">{a}</span>
                      <button
                        type="button"
                        onClick={() => setAdvice((prev) => prev.filter((_, idx) => idx !== i))}
                        aria-label={`Remove advice: ${a}`}
                        className="flex size-11 shrink-0 items-center justify-center text-muted-foreground hover:text-danger md:size-auto"
                      >
                        <X className="size-4 md:size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="min-w-0 space-y-3 md:space-y-2.5">
              <div>
                <Label htmlFor={`${ccId}-follow-up`} className="text-sm md:text-xs">
                  Follow-Up Plan
                </Label>
                <Input
                  id={`${ccId}-follow-up`}
                  value={followUpText}
                  onChange={(e) => setFollowUpText(e.target.value)}
                  placeholder="Follow-up"
                  className="mt-1 h-11 md:h-8 md:text-xs"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5 md:gap-1">
                  {FOLLOW_UP_PICKS.slice(0, 4).map((fp) => (
                    <button
                      key={fp}
                      type="button"
                      onClick={() => {
                        setFollowUpText(fp);
                        setFollowUpNeeded(true);
                      }}
                      className={cn(
                        "rounded-full border border-border bg-muted/30 px-2 py-0.5 text-muted-foreground hover:bg-muted md:text-[10px]",
                        TAP_CHIP,
                      )}
                    >
                      {fp}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label htmlFor={`${ccId}-patient-notes`} className="text-sm md:text-xs">
                  Notes for Patient (shown on Camp Pass &amp; PDF)
                </Label>
                <Textarea
                  id={`${ccId}-patient-notes`}
                  rows={2}
                  value={notesForPatient}
                  onChange={(e) => setNotesForPatient(e.target.value)}
                  placeholder="Plain-language next steps for the patient"
                  className="mt-1"
                />
              </div>

              <div className="flex flex-col gap-1 pt-1 text-sm md:flex-row md:flex-wrap md:gap-4 md:text-xs">
                <label className="flex min-h-11 items-center gap-2 md:min-h-0 md:gap-1.5">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 md:size-auto"
                    checked={followUpNeeded}
                    onChange={(e) => setFollowUpNeeded(e.target.checked)}
                  />
                  <span>Follow-up consultation recommended</span>
                </label>
                <label className="flex min-h-11 items-center gap-2 text-danger md:min-h-0 md:gap-1.5">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 md:size-auto"
                    checked={emergencyReferral}
                    onChange={(e) => setEmergencyReferral(e.target.checked)}
                  />
                  <span className="font-semibold">Urgent hospital / ER referral</span>
                </label>
              </div>
            </div>
          </div>

          {/* Sign bar: sticks to the bottom of the screen on phones while the form is in view. */}
          <div className="sticky bottom-0 z-30 -mx-3 -mb-3 flex flex-col gap-1.5 rounded-b-2xl border-t border-border bg-card/95 px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md sm:-mx-5 sm:-mb-5 sm:px-5 md:static md:mx-0 md:mb-0 md:flex-row md:flex-wrap md:items-center md:justify-between md:rounded-none md:bg-transparent md:px-0 md:pt-3 md:pb-0 md:backdrop-blur-none">
            <span className="hidden text-[11px] text-muted-foreground md:inline">
              Generates a digitally sealed Nivar PDF prescription accessible immediately on the patient&apos;s pass.
            </span>
            {blockedMeds.length > 0 && (
              <span className="text-xs font-semibold text-danger md:hidden">Remove the blocked medicine to sign.</span>
            )}
            <Button
              type="submit"
              disabled={signing || blockedMeds.length > 0}
              className="h-12 w-full gap-1.5 bg-[#014C5E] text-base text-white hover:bg-[#013A48] md:h-9 md:w-auto md:text-sm"
            >
              {signing ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
              Sign &amp; issue prescription
              <span className="font-normal opacity-80">#{nextVersion}</span>
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function VitalTile({
  label,
  value,
  unit,
  badge,
}: {
  label: string;
  value: string;
  unit: string;
  badge?: string | null;
}) {
  const isCritical = badge === "crisis" || badge === "critical" || badge === "severe_low";
  const isWarning = badge === "stage1" || badge === "stage2" || badge === "borderline" || badge === "elevated" || badge === "high";
  return (
    <div
      className={cn(
        "rounded-xl border p-2.5",
        isCritical
          ? "border-danger/50 bg-danger-bg/60"
          : isWarning
            ? "border-amber-300 bg-amber-50/60"
            : "border-border bg-muted/20",
      )}
    >
      <div className="text-[10px] font-medium text-muted-foreground uppercase">{label}</div>
      <div className="mt-0.5 flex items-baseline gap-1 font-mono tabular-nums">
        <span className="text-sm font-bold text-foreground">{value}</span>
        <span className="text-[10px] text-muted-foreground">{unit}</span>
      </div>
      {badge && (
        <div
          className={cn(
            "mt-0.5 text-[10px] font-semibold capitalize",
            isCritical ? "text-danger" : isWarning ? "text-amber-800" : "text-emerald-700",
          )}
        >
          {badge.replace(/_/g, " ")}
        </div>
      )}
    </div>
  );
}
