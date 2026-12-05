"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardPlus,
  Copy,
  Download,
  ExternalLink,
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
  Trash2,
  UserCheck,
  Users,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ADVICE_TEMPLATES,
  DIAGNOSIS_PICKS,
  DIAGNOSTIC_ORDER_CHIPS,
  FOLLOW_UP_PICKS,
  FREQUENCIES,
  MEDICINES,
  ROUTES,
  TIMINGS,
} from "@/app/(product)/doctor/_components/clinical";
import { PrescriptionTimetable, VerifiedRecordPill } from "@/components/doctor/prescription-blocks";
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

const DURATION_CHIPS = ["3 days", "5 days", "7 days", "14 days", "1 month", "3 months", "SOS"] as const;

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

function emptyMed(): PrescriptionItem {
  return {
    medicine: "",
    genericName: "",
    dosage: "",
    frequency: "OD",
    duration: "5 days",
    route: "PO",
    timing: "After food",
    notes: "",
  };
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

  const [camp, setCamp] = useState<CampPublicDto | null>(null);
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
        if (res.camp) setCamp(res.camp);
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
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-soft lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-[#014C5E] text-white">
            <Stethoscope className="size-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold text-[#013A48]">
              Health Camp Consultation &amp; e-Rx Funnel
            </h1>
            <p className="text-xs text-muted-foreground">
              Review nurse vitals, ECGs &amp; lab reports, join Google Meet consults, and sign Rx #1 &amp; follow-up Rx #2+.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {camps.length > 1 && (
            <select
              aria-label="Select health camp"
              value={selectedCampId}
              onChange={(e) => {
                setSelectedCampId(e.target.value);
                setSelectedId(null);
                setScopeInitialized(false);
              }}
              className="h-9 rounded-lg border border-border bg-background px-3 text-xs font-medium"
            >
              {camps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.society.name} · {c.title}
                </option>
              ))}
            </select>
          )}

          {camp?.defaultMeetUrl && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 gap-1.5 border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100"
              onClick={() => window.open(camp.defaultMeetUrl!, "_blank", "noopener,noreferrer")}
            >
              <Video className="size-3.5 text-emerald-700" />
              Camp Google Meet Room
              <ExternalLink className="size-3" />
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-9 px-2.5"
            onClick={() => void loadRegistrations(false)}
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
            "flex flex-col rounded-2xl border border-border bg-card shadow-soft lg:col-span-4 xl:col-span-4",
            mobileShowChart && "hidden lg:flex",
          )}
        >
          <div className="space-y-3 border-b border-border p-3.5">
            {/* Scope Toggle: Assigned to Me vs All Camp Users */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/60 p-1">
              <button
                type="button"
                onClick={() => setScopeFilter("assigned")}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
                  scopeFilter === "assigned"
                    ? "bg-[#014C5E] text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <UserCheck className="size-3.5" />
                Assigned to Me ({counts.assignedCount})
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter("all")}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors",
                  scopeFilter === "all"
                    ? "bg-[#014C5E] text-white shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Users className="size-3.5" />
                All Camp Users ({counts.allCount})
              </button>
            </div>

            {/* Instant Search */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search patient name, mobile, Booking ID, flat..."
                className="h-9 pl-8 pr-8 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:bg-muted"
                >
                  <X className="size-3.5" />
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
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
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
          <div className="max-h-[calc(100vh-280px)] divide-y divide-border/70 overflow-y-auto">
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
                    className="mt-3 text-xs"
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
                      "w-full px-3.5 py-3 text-left transition-colors hover:bg-muted/35",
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

        {/* RIGHT PANE: Patient Clinical Chart + Live Google Meet + Multi-Rx Funnel */}
        <section
          className={cn(
            "lg:col-span-8 xl:col-span-8",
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
                Inspect recorded vitals, review uploaded ECGs &amp; lab reports, launch Google Meet, and write Rx #1 or follow-up Rx #2.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Inline Authenticated Preview Modal (ECG image/PDF or Lab PDF) */}
      <Dialog open={Boolean(docPreview)} onOpenChange={(open) => !open && setDocPreview(null)}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileText className="size-4 text-[#014C5E]" />
              {docPreview?.title}
            </DialogTitle>
            <DialogDescription className="text-xs">{docPreview?.subtitle}</DialogDescription>
          </DialogHeader>

          {docPreview && (
            <div className="space-y-3">
              {!activePreviewState ? (
                <div className="flex h-[62vh] items-center justify-center rounded-xl border border-border bg-muted/20">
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
                  className="h-[65vh] w-full rounded-xl border border-border bg-white"
                />
              )}

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void openAuthenticatedBlob(`${docPreview.apiPath}?download=1`, docPreview.filename).catch((err) =>
                      toast.error("Download failed", { description: errorMessage(err) }),
                    )
                  }
                >
                  <Download className="mr-1.5 size-3.5" />
                  Download ({docPreview.filename})
                </Button>
                <Button type="button" size="sm" onClick={() => setDocPreview(null)}>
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
// Right-Pane Patient Clinical Chart + Google Meet + Multi-Rx Funnel
// ---------------------------------------------------------------------------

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

  // Show composer immediately if Rx #1 has not been written yet; otherwise let doctor click "+ Write Rx #2"
  const [composerOpen, setComposerOpen] = useState<boolean>(() => existingRx.length === 0);

  // Composer state
  const [rxStage, setRxStage] = useState<CampPrescriptionStage>(() =>
    existingRx.length === 0 ? "initial" : "post_test",
  );
  const [chiefComplaints, setChiefComplaints] = useState(
    () => registration.consultation?.chiefComplaints ?? "",
  );
  const [clinicalFindings, setClinicalFindings] = useState("");
  const [diagnosisText, setDiagnosisText] = useState("");
  const [medications, setMedications] = useState<PrescriptionItem[]>([emptyMed()]);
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

  const buildVitalsSnippet = () => {
    const v = registration.vitals;
    if (!v) return "Vitals not recorded yet.";
    const parts: string[] = [];
    if (v.bpSystolic && v.bpDiastolic) parts.push(`BP ${v.bpSystolic}/${v.bpDiastolic} mmHg`);
    if (v.heartRateBpm) parts.push(`PR ${v.heartRateBpm} bpm`);
    if (v.spo2) parts.push(`SpO2 ${v.spo2}%`);
    if (v.sugarMgDl) parts.push(`Glucose ${v.sugarMgDl} mg/dL (${v.sugarType ?? "random"})`);
    if (v.temperatureF) parts.push(`Temp ${v.temperatureF}°F`);
    if (v.bmi) parts.push(`BMI ${v.bmi} (${v.weightKg}kg / ${v.heightCm}cm)`);
    if (registration.latestEcg) {
      parts.push(
        `ECG: ${registration.latestEcg.rhythmNote || "On file"}${registration.latestEcg.heartRateBpm ? ` (${registration.latestEcg.heartRateBpm} bpm)` : ""}`,
      );
    }
    return parts.join(" · ");
  };

  const carryForwardFromLatestRx = () => {
    const prev = existingRx[existingRx.length - 1];
    if (!prev) return;
    setRxStage("post_test");
    if (prev.chiefComplaints) setChiefComplaints(prev.chiefComplaints);
    if (prev.diagnosisText) setDiagnosisText(prev.diagnosisText);
    if (prev.medications.length > 0) {
      setMedications(prev.medications.map((m) => ({ ...m })));
    }
    if (prev.advice.length > 0) setAdvice([...prev.advice]);
    setComposerOpen(true);
    toast.info(`Carried forward diagnosis & meds from Rx #${prev.version}`);
  };

  const activeMeds = medications.filter((m) => m.medicine.trim().length > 0);
  const blockedMeds = activeMeds
    .map((m) => ({ med: m.medicine, cls: classifyPrescriptionItem(m) }))
    .filter((x) => x.cls.blocked);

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
      toast.error("Please enter a clinical diagnosis before signing.");
      return;
    }
    if (blockedMeds.length > 0) {
      toast.error("Remove prohibited Schedule X / NDPS medications before signing.");
      return;
    }

    setSigning(true);
    try {
      const res = await api.post<{
        prescription: CampPrescriptionDto;
        addedTestsCount: number;
      }>(`/admin/camps/${campId}/registrations/${registration.id}/prescriptions`, {
        rxStage,
        meetUrl: registration.consultMeetUrl ?? null,
        chiefComplaints: chiefComplaints.trim(),
        clinicalFindings: clinicalFindings.trim(),
        diagnosisText: diagnosisText.trim(),
        medications: activeMeds,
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
      toast.success(`Prescription #${res.prescription.version} signed & published · Seal ${seal}`, {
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
      {/* Patient Identity + Google Meet Live Consult Banner */}
      <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 px-2 lg:hidden"
              onClick={onBackMobile}
            >
              <ArrowLeft className="size-4" />
            </Button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-semibold text-[#013A48]">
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
              <p className="mt-1 text-xs text-muted-foreground">
                +91 {registration.phone}
                {registration.towerBlock || registration.flatNumber
                  ? ` · ${[registration.towerBlock, registration.flatNumber].filter(Boolean).join(" · ")}`
                  : ""}
                {registration.bookedSlot ? ` · Slot: ${registration.bookedSlot.label}` : ""}
                {registration.assignedDoctorName ? ` · Assigned: ${registration.assignedDoctorName}` : ""}
              </p>
            </div>
          </div>

          {/* Google Meet Live Consultation Action */}
          <div className="flex flex-wrap items-center gap-2">
            {registration.consultMeetUrl ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  className="h-9 gap-1.5 bg-[#1E9563] text-white hover:bg-[#17784f]"
                  onClick={() => window.open(registration.consultMeetUrl!, "_blank", "noopener,noreferrer")}
                >
                  <Video className="size-4" />
                  Join Google Meet
                  <ExternalLink className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 px-2.5 text-xs"
                  onClick={() => {
                    void navigator.clipboard.writeText(registration.consultMeetUrl!);
                    toast.success("Google Meet link copied");
                  }}
                >
                  <Copy className="size-3.5" />
                </Button>
              </>
            ) : (
              <span className="rounded-lg border border-dashed border-border bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
                No Google Meet link set yet (Admin can configure in Camp Settings)
              </span>
            )}
          </div>
        </div>

        {/* Selected Camp Items Strip */}
        {registration.items.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3">
            <span className="text-[11px] font-semibold text-muted-foreground">Booked Services:</span>
            {registration.items.map((item) => (
              <span
                key={item.id}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[11px] font-medium",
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
        <div className="rounded-2xl border border-border bg-card p-4 shadow-soft xl:col-span-7">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#013A48]">
              <Activity className="size-4 text-[#0B6E75]" />
              Recorded Camp Vitals
            </h3>
            {vitals && (
              <span className="text-[11px] text-muted-foreground">
                {new Date(vitals.recordedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
              </span>
            )}
          </div>

          {vitals ? (
            <>
              {vitals.hasRedFlag && (
                <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-bg px-3 py-2 text-xs text-danger">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-bold">Critical Vitals Red Flag</p>
                    <p className="text-[11px]">{vitals.redFlagCodes.join(" · ") || "Immediate physician review required"}</p>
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
                <div className="rounded-xl border border-border bg-muted/20 p-2.5">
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
                <p className="mt-2.5 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <strong className="text-foreground">Nurse note:</strong> {vitals.nurseNotes}
                </p>
              )}
            </>
          ) : (
            <p className="mt-3 rounded-xl border border-dashed border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground">
              Vitals have not been recorded at the canopy desk yet.
            </p>
          )}
        </div>

        {/* Uploaded ECG & Lab Report Attachments */}
        <div className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft xl:col-span-5">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#013A48]">
            <FlaskConical className="size-4 text-[#0B6E75]" />
            ECG &amp; Lab Reports
          </h3>

          {/* Separate 12-Lead ECG Card */}
          <div className="rounded-xl border border-border bg-[#F6FAFB] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HeartPulse className="size-4 text-rose-600" />
                <span className="text-xs font-semibold text-foreground">12-Lead Smart ECG</span>
              </div>
              {registration.latestEcg ? (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                  v{registration.latestEcg.version} Ready
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground">Not uploaded</span>
              )}
            </div>

            {registration.latestEcg && (
              <div className="mt-2 space-y-2">
                <div className="text-[11px] text-muted-foreground">
                  {registration.latestEcg.heartRateBpm ? `HR ${registration.latestEcg.heartRateBpm} bpm · ` : ""}
                  {registration.latestEcg.rhythmNote || registration.latestEcg.displayFilename}
                </div>
                {registration.latestEcg.adminNotes && (
                  <p className="text-[11px] text-foreground">{registration.latestEcg.adminNotes}</p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 bg-white text-[11px]"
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
                    <Eye className="size-3" />
                    Preview ECG
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 text-[11px]"
                    onClick={() =>
                      void openAuthenticatedBlob(
                        `/camp/registrations/${registration.id}/ecg?download=1`,
                        registration.latestEcg!.displayFilename,
                      ).catch((err) => toast.error("ECG download failed", { description: errorMessage(err) }))
                    }
                  >
                    <Download className="size-3" />
                    Download
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Lab Report PDF Card */}
          <div className="rounded-xl border border-border bg-[#F6FAFB] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="size-4 text-[#014C5E]" />
                <span className="text-xs font-semibold text-foreground">Diagnostic Lab Report</span>
              </div>
              {registration.latestReport ? (
                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-900">
                  v{registration.latestReport.version} Ready
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground">Pending upload</span>
              )}
            </div>

            {registration.latestReport && (
              <div className="mt-2 space-y-2">
                <div className="text-[11px] text-muted-foreground">
                  {registration.latestReport.displayFilename} · {(registration.latestReport.sizeBytes / 1024).toFixed(0)} KB
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 bg-white text-[11px]"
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
                    <Eye className="size-3" />
                    Preview Lab PDF
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 text-[11px]"
                    onClick={() =>
                      void openAuthenticatedBlob(
                        `/camp/registrations/${registration.id}/report?download=1`,
                        registration.latestReport!.displayFilename,
                      ).catch((err) => toast.error("Report download failed", { description: errorMessage(err) }))
                    }
                  >
                    <Download className="size-3" />
                    Download
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Signed Prescriptions History (Rx #1, Rx #2, ...) */}
      {existingRx.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#013A48]">
              <ShieldCheck className="size-4 text-[#1E9563]" />
              Signed Prescriptions ({existingRx.length})
            </h3>
            {!composerOpen && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={carryForwardFromLatestRx}
                >
                  <Sparkles className="mr-1.5 size-3.5 text-[#014C5E]" />
                  Carry Forward Rx #{existingRx.length}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1.5 bg-[#014C5E] text-xs text-white hover:bg-[#013A48]"
                  onClick={() => {
                    setRxStage("post_test");
                    setComposerOpen(true);
                  }}
                >
                  <ClipboardPlus className="size-3.5" />
                  Write Prescription #{nextVersion} (Post-Test / Follow-Up)
                </Button>
              </div>
            )}
          </div>

          {dueForRx2 && !composerOpen && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs text-indigo-950">
              <span>
                <strong>Ready for Rx #{nextVersion}:</strong>{" "}
                {registration.latestReport || registration.latestEcg
                  ? "New diagnostic results are available — review and issue the post-test prescription."
                  : "Tests or follow-up were recommended in Rx #1 — issue Rx #2 once test results are reviewed."}
              </span>
              <Button
                type="button"
                size="sm"
                className="h-7 bg-indigo-700 text-xs text-white hover:bg-indigo-800"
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
              className="rounded-2xl border border-border bg-card p-4 shadow-soft"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/70 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#014C5E] px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      Rx #{rx.version}
                    </span>
                    <span className="rounded-full bg-[#E4EFF2] px-2.5 py-0.5 text-[11px] font-semibold text-[#014C5E]">
                      {CAMP_PRESCRIPTION_STAGE_LABELS[rx.rxStage]}
                    </span>
                    <VerifiedRecordPill version={rx.version} doctorName={rx.doctorName} />
                  </div>
                  <p className="mt-1.5 text-sm font-semibold text-foreground">
                    Diagnosis: {rx.diagnosisText}
                  </p>
                </div>

                {rx.pdfDownloadUrl && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs"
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
                    <div className="rounded-lg bg-muted/35 p-2.5">
                      <span className="font-semibold text-muted-foreground">Chief Complaints: </span>
                      <span className="text-foreground">{rx.chiefComplaints}</span>
                    </div>
                  )}
                  {rx.clinicalFindings && (
                    <div className="rounded-lg bg-muted/35 p-2.5">
                      <span className="font-semibold text-muted-foreground">Clinical Findings: </span>
                      <span className="text-foreground">{rx.clinicalFindings}</span>
                    </div>
                  )}
                </div>
              )}

              {rx.medications.length > 0 && (
                <div className="mt-3">
                  <PrescriptionTimetable items={rx.medications} compact />
                </div>
              )}

              {rx.recommendedTests.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-indigo-900">Recommended Tests:</span>
                  {rx.recommendedTests.map((t) => (
                    <span
                      key={t}
                      className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-900"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {rx.advice.length > 0 && (
                <ul className="mt-3 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                  {rx.advice.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                <span>
                  {rx.followUpText ? `Follow-up: ${rx.followUpText}` : "Signed & locked (immutable)"}
                </span>
                <span className="font-mono">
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
          className="space-y-4 rounded-2xl border-2 border-[#014C5E]/30 bg-card p-5 shadow-soft"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h3 className="flex items-center gap-2 font-display text-base font-semibold text-[#013A48]">
                <ClipboardPlus className="size-4 text-[#014C5E]" />
                {nextVersion === 1
                  ? "Write Digital Prescription (Rx #1)"
                  : `Write Prescription #${nextVersion} (Immutable Follow-Up / Post-Test Rx)`}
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
                className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-medium"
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
                  className="h-8 text-xs"
                  onClick={() => setComposerOpen(false)}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>

          {/* Complaints & Clinical Findings */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs">Chief Complaints / History</Label>
              <Textarea
                rows={2}
                value={chiefComplaints}
                onChange={(e) => setChiefComplaints(e.target.value)}
                placeholder="e.g. Routine camp check-up, mild fatigue for 2 weeks, family history of diabetes"
                className="mt-1 text-xs"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <Label className="text-xs">Clinical Findings / Vitals Summary</Label>
                {vitals && (
                  <button
                    type="button"
                    onClick={() =>
                      setClinicalFindings((prev) =>
                        prev.trim() ? `${prev.trim()}\n${buildVitalsSnippet()}` : buildVitalsSnippet(),
                      )
                    }
                    className="text-[11px] font-semibold text-[#014C5E] hover:underline"
                  >
                    + Insert Recorded Vitals
                  </button>
                )}
              </div>
              <Textarea
                rows={2}
                value={clinicalFindings}
                onChange={(e) => setClinicalFindings(e.target.value)}
                placeholder="e.g. Alert, oriented, BP 136/86 mmHg, SpO2 98%, chest clear"
                className="mt-1 text-xs"
              />
            </div>
          </div>

          {/* Diagnosis + Quick Picks */}
          <div>
            <Label className="text-xs">Clinical Diagnosis *</Label>
            <Input
              required
              value={diagnosisText}
              onChange={(e) => setDiagnosisText(e.target.value)}
              placeholder="Enter primary clinical impression / diagnosis..."
              className="mt-1 h-9 text-xs"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DIAGNOSIS_PICKS.slice(0, 8).map((pick) => (
                <button
                  key={pick}
                  type="button"
                  onClick={() => setDiagnosisText(pick)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                    diagnosisText === pick
                      ? "border-[#014C5E] bg-[#014C5E] text-white"
                      : "border-border bg-muted/30 text-muted-foreground hover:bg-muted",
                  )}
                >
                  {pick}
                </button>
              ))}
            </div>
          </div>

          {/* Medications Builder */}
          <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-semibold text-[#013A48]">
                Medications (Rx) · Morning-Afternoon-Night Timetable
              </Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 bg-white text-xs"
                onClick={() => setMedications((prev) => [...prev, emptyMed()])}
              >
                <Plus className="size-3.5" />
                Add Medicine
              </Button>
            </div>

            {blockedMeds.length > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-bg px-3 py-2 text-xs text-danger">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <span>
                  <strong>TPG 2020 Block:</strong> Schedule X / NDPS substances cannot be prescribed over telemedicine (
                  {blockedMeds.map((b) => b.med).join(", ")}).
                </span>
              </div>
            )}

            <datalist id="nivar-camp-medicines-list">
              {MEDICINES.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>

            <div className="space-y-2.5">
              {medications.map((med, idx) => {
                const cls = med.medicine.trim() ? classifyPrescriptionItem(med) : null;
                return (
                  <div
                    key={idx}
                    className={cn(
                      "rounded-xl border bg-white p-3",
                      cls?.blocked ? "border-danger bg-danger-bg/40" : "border-border",
                    )}
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <div className="sm:col-span-5">
                        <Label className="text-[10px] text-muted-foreground">Medicine Name (Generic / Brand)</Label>
                        <Input
                          list="nivar-camp-medicines-list"
                          value={med.medicine}
                          onChange={(e) =>
                            setMedications((prev) =>
                              prev.map((m, i) => (i === idx ? { ...m, medicine: e.target.value } : m)),
                            )
                          }
                          placeholder="e.g. Paracetamol 650 mg (Dolo 650)"
                          className="mt-0.5 h-8 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Label className="text-[10px] text-muted-foreground">Dose</Label>
                        <Input
                          value={med.dosage}
                          onChange={(e) =>
                            setMedications((prev) =>
                              prev.map((m, i) => (i === idx ? { ...m, dosage: e.target.value } : m)),
                            )
                          }
                          placeholder="1 tab"
                          className="mt-0.5 h-8 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Label className="text-[10px] text-muted-foreground">Frequency</Label>
                        <select
                          value={med.frequency}
                          onChange={(e) =>
                            setMedications((prev) =>
                              prev.map((m, i) => (i === idx ? { ...m, frequency: e.target.value } : m)),
                            )
                          }
                          className="mt-0.5 h-8 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                        >
                          {FREQUENCIES.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.value}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <Label className="text-[10px] text-muted-foreground">Duration</Label>
                        <Input
                          value={med.duration}
                          onChange={(e) =>
                            setMedications((prev) =>
                              prev.map((m, i) => (i === idx ? { ...m, duration: e.target.value } : m)),
                            )
                          }
                          placeholder="5 days"
                          className="mt-0.5 h-8 text-xs"
                        />
                      </div>
                      <div className="flex items-end justify-end sm:col-span-1">
                        {medications.length > 1 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-muted-foreground hover:text-danger"
                            onClick={() => setMedications((prev) => prev.filter((_, i) => i !== idx))}
                            aria-label="Remove medicine"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Route"
                        value={med.route || "PO"}
                        onChange={(e) =>
                          setMedications((prev) =>
                            prev.map((m, i) => (i === idx ? { ...m, route: e.target.value } : m)),
                          )
                        }
                        className="h-7 rounded border border-border bg-muted/30 px-2 text-[11px]"
                      >
                        {ROUTES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Timing"
                        value={med.timing || "After food"}
                        onChange={(e) =>
                          setMedications((prev) =>
                            prev.map((m, i) => (i === idx ? { ...m, timing: e.target.value } : m)),
                          )
                        }
                        className="h-7 rounded border border-border bg-muted/30 px-2 text-[11px]"
                      >
                        {TIMINGS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <div className="flex flex-wrap gap-1">
                        {DURATION_CHIPS.slice(0, 5).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() =>
                              setMedications((prev) =>
                                prev.map((m, i) => (i === idx ? { ...m, duration: d } : m)),
                              )
                            }
                            className="rounded bg-muted/50 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                      <Input
                        value={med.notes || ""}
                        onChange={(e) =>
                          setMedications((prev) =>
                            prev.map((m, i) => (i === idx ? { ...m, notes: e.target.value } : m)),
                          )
                        }
                        placeholder="Special instruction (opt)"
                        className="h-7 flex-1 min-w-[140px] text-[11px]"
                      />
                    </div>

                    {cls && (
                      <div
                        className={cn(
                          "mt-1.5 text-[10px]",
                          cls.blocked ? "font-bold text-danger" : "text-muted-foreground",
                        )}
                      >
                        TPG 2020: {cls.reason}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Recommended Lab Tests (Enables Rx #2 Post-Test Workflow) */}
          <div className="space-y-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/35 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-semibold text-indigo-950">
                Recommended Diagnostic Tests (if ordered, patient appears in &quot;Needs Rx #2&quot; queue)
              </Label>
            </div>

            {/* Quick standard diagnostic chips */}
            <div className="flex flex-wrap gap-1.5">
              {DIAGNOSTIC_ORDER_CHIPS.map((testName) => {
                const picked = recommendedTests.includes(testName);
                return (
                  <button
                    key={testName}
                    type="button"
                    onClick={() =>
                      setRecommendedTests((prev) =>
                        picked ? prev.filter((x) => x !== testName) : [...prev, testName],
                      )
                    }
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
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
                placeholder="Add another recommended test (e.g. Vitamin B12, Chest X-Ray)..."
                className="h-8 bg-white text-xs"
              />
              <Button type="button" size="sm" variant="outline" className="h-8 bg-white text-xs" onClick={handleAddCustomTest}>
                Add Test
              </Button>
            </div>

            {/* Subsidized Camp Catalog Tests */}
            {paidCatalog.length > 0 && (
              <div className="border-t border-indigo-200/70 pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-indigo-900">
                    Or pick subsidized camp tests available on-site today:
                  </span>
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-950">
                    <input
                      type="checkbox"
                      checked={addCatalogToPass}
                      onChange={(e) => setAddCatalogToPass(e.target.checked)}
                    />
                    Also add picked tests to resident&apos;s Camp Pass
                  </label>
                </div>
                <div className="mt-1.5 grid max-h-32 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                  {paidCatalog.map((item) => {
                    const checked = recommendedCatalogIds.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className={cn(
                          "flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1 text-[11px]",
                          checked
                            ? "border-indigo-600 bg-indigo-100/70 font-semibold text-indigo-950"
                            : "border-indigo-200/70 bg-white",
                        )}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <input
                            type="checkbox"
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs">Patient Advice &amp; Lifestyle</Label>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {ADVICE_TEMPLATES.slice(0, 6).map((tip) => {
                  const picked = advice.includes(tip);
                  return (
                    <button
                      key={tip}
                      type="button"
                      onClick={() =>
                        setAdvice((prev) => (picked ? prev.filter((x) => x !== tip) : [...prev, tip]))
                      }
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10px] transition-colors",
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
                  placeholder="Custom advice..."
                  className="h-8 text-xs"
                />
                <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={handleAddCustomAdvice}>
                  Add
                </Button>
              </div>
              {advice.length > 0 && (
                <ul className="mt-2 space-y-1 text-[11px]">
                  {advice.map((a, i) => (
                    <li key={i} className="flex items-center justify-between gap-2 rounded bg-muted/40 px-2 py-1">
                      <span>{a}</span>
                      <button
                        type="button"
                        onClick={() => setAdvice((prev) => prev.filter((_, idx) => idx !== i))}
                        className="text-muted-foreground hover:text-danger"
                      >
                        <X className="size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2.5">
              <div>
                <Label className="text-xs">Follow-Up Plan</Label>
                <Input
                  value={followUpText}
                  onChange={(e) => setFollowUpText(e.target.value)}
                  placeholder="e.g. Review after lab report / in 1 week"
                  className="mt-1 h-8 text-xs"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {FOLLOW_UP_PICKS.slice(0, 4).map((fp) => (
                    <button
                      key={fp}
                      type="button"
                      onClick={() => {
                        setFollowUpText(fp);
                        setFollowUpNeeded(true);
                      }}
                      className="rounded-full border border-border bg-muted/30 px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-muted"
                    >
                      {fp}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <Label className="text-xs">Notes for Patient (shown on Camp Pass &amp; PDF)</Label>
                <Textarea
                  rows={2}
                  value={notesForPatient}
                  onChange={(e) => setNotesForPatient(e.target.value)}
                  placeholder="Plain-language reassurance or next steps..."
                  className="mt-1 text-xs"
                />
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={followUpNeeded}
                    onChange={(e) => setFollowUpNeeded(e.target.checked)}
                  />
                  <span>Follow-up consultation recommended</span>
                </label>
                <label className="flex items-center gap-1.5 text-danger">
                  <input
                    type="checkbox"
                    checked={emergencyReferral}
                    onChange={(e) => setEmergencyReferral(e.target.checked)}
                  />
                  <span className="font-semibold">Urgent hospital / ER referral</span>
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <span className="text-[11px] text-muted-foreground">
              Generates a digitally sealed Nivar PDF prescription accessible immediately on the patient&apos;s pass.
            </span>
            <Button
              type="submit"
              disabled={signing || blockedMeds.length > 0}
              className="gap-1.5 bg-[#014C5E] text-white hover:bg-[#013A48]"
            >
              {signing ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
              Sign &amp; Publish Prescription #{nextVersion}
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
