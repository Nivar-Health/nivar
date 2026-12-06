"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  Droplets,
  FileText,
  HeartPulse,
  IndianRupee,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Tag,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Panel, TableSkeleton } from "@/app/(product)/admin/_components/admin-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { API_BASE, ApiError, api, errorMessage, qs, tokenStore } from "@/lib/api";
import { getSupabase } from "@/lib/supabase";
import {
  CAMP_BMI_LABELS,
  CAMP_PAYMENT_METHOD_LABELS,
  CAMP_STATUS_LABELS,
  computeBmiAndCategory,
  findOverlappingCatalogTestCodes,
  type AdminCampRegistrationDto,
  type CampBmiRiskBucket,
  type CampCatalogItemDto,
  type CampFastingPlan,
  type CampPaymentMethod,
  type CampPublicDto,
  type CampRegistrationStatus,
  type CampSlotDto,
} from "@/lib/camp-types";
import { useSocketEvent } from "@/lib/socket";
import { type CampDoctorOption, DoctorAssignPicker, DoctorChoiceList, type DoctorLoad, saveDoctorAssignment } from "./doctor-assign";
import type { Gender, SugarType } from "@/lib/types";
import { describeReportWhatsApp, type ReportWhatsAppDelivery } from "@/lib/report-whatsapp";
import { cn } from "@/lib/utils";
import { WhatsAppPdfToggle } from "./whatsapp-pdf-toggle";

interface CampDeskTabProps {
  campId: string;
  role: "admin" | "nurse" | "doctor";
  initialRegistrationId?: string | null;
  onStatsMutated?: () => void;
}

interface RegistrationsResponse {
  registrations: AdminCampRegistrationDto[];
  total: number;
  camp?: CampPublicDto;
  slots?: CampSlotDto[];
  catalog?: CampCatalogItemDto[];
  doctors?: CampDoctorOption[];
}

interface LookupResponse {
  query: string;
  qrVerified: boolean;
  qrMismatch: boolean;
  registrations: AdminCampRegistrationDto[];
}

const STATUS_BADGE_CLASS: Record<CampRegistrationStatus, string> = {
  confirmed: "border-primary/30 bg-aqua text-primary",
  checked_in: "border-warning/40 bg-warning-bg text-warning",
  vitals_done: "border-[#0B6E75]/35 bg-[#E4EFF2] text-[#014C5E]",
  doctor_consulted: "border-indigo-300 bg-indigo-50 text-indigo-800",
  blood_drawn: "border-emerald-300 bg-emerald-50 text-emerald-800",
  samples_in_lab: "border-sky-300 bg-sky-50 text-sky-800",
  report_ready: "border-success/40 bg-success-bg text-success",
  completed: "border-success/50 bg-success text-white",
  no_show: "border-border bg-muted text-muted-foreground",
  cancelled: "border-danger/30 bg-danger-bg text-danger",
};

const BMI_BADGE_CLASS: Record<CampBmiRiskBucket, string> = {
  underweight: "border-amber-300 bg-amber-50 text-amber-800",
  normal: "border-emerald-300 bg-emerald-50 text-emerald-800",
  overweight: "border-amber-300 bg-amber-50 text-amber-900",
  obese: "border-rose-300 bg-rose-50 text-rose-800",
};

const DESK_FILTERS: Array<{ key: string; label: string }> = [
  { key: "all", label: "All" },
  { key: "confirmed", label: "Confirmed" },
  { key: "checked_in", label: "Checked In" },
  { key: "vitals_done", label: "Vitals Done" },
  { key: "doctor_consulted", label: "Consulted" },
  { key: "blood_drawn", label: "Blood Drawn" },
  { key: "samples_in_lab", label: "In Lab" },
  { key: "report_ready,completed", label: "Report Ready" },
];

type BarcodeDetectorLike = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
};

export function CampDeskTab({ campId, role, initialRegistrationId, onStatsMutated }: CampDeskTabProps) {
  const [camp, setCamp] = useState<CampPublicDto | null>(null);
  const [slots, setSlots] = useState<CampSlotDto[]>([]);
  const [catalog, setCatalog] = useState<CampCatalogItemDto[]>([]);
  const [doctors, setDoctors] = useState<CampDoctorOption[]>([]);
  const [registrations, setRegistrations] = useState<AdminCampRegistrationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters & Omni-Lookup
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [slotFilter, setSlotFilter] = useState<string>("all");
  const [consultQueueOnly, setConsultQueueOnly] = useState(false);
  const [searchText, setSearchText] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Selected resident drawer + QR verification indicator
  const [selectedId, setSelectedId] = useState<string | null>(initialRegistrationId ?? null);
  const [qrVerifiedId, setQrVerifiedId] = useState<string | null>(null);

  // Modals
  const [qrOpen, setQrOpen] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);

  const loadDesk = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const query = qs({
        status: statusFilter !== "all" ? statusFilter : undefined,
        slotId: slotFilter !== "all" ? slotFilter : undefined,
        consultQueue: consultQueueOnly ? "true" : undefined,
        search: searchText.trim() || undefined,
        includeMeta: "true",
        limit: 150,
      });
      const res = await api.get<RegistrationsResponse>(`/admin/camps/${campId}/registrations${query}`);
      setRegistrations(res.registrations ?? []);
      if (res.camp) setCamp(res.camp);
      if (res.slots) setSlots(res.slots);
      if (res.catalog) setCatalog(res.catalog);
      if (res.doctors) setDoctors(res.doctors);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [campId, statusFilter, slotFilter, consultQueueOnly, searchText]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadDesk(false);
    }, 120);
    return () => clearTimeout(t);
  }, [loadDesk]);

  // Realtime sync across camp tablets
  useSocketEvent("camp:updated", () => {
    void loadDesk(true);
    onStatsMutated?.();
  });

  // Keyboard shortcut `/` focuses omni-lookup
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const selectedReg = useMemo(
    () => registrations.find((r) => r.id === selectedId) ?? null,
    [registrations, selectedId],
  );

  // Fast KPI counts from current camp slice
  const kpis = useMemo(() => {
    const active = registrations.filter((r) => r.status !== "cancelled");
    const checkedIn = active.filter((r) => Boolean(r.actualCheckinAt)).length;
    const waitingDoctor = active.filter(
      (r) => r.wantsPreTestDoctorConsult && (r.status === "checked_in" || r.status === "vitals_done"),
    ).length;
    const bloodDrawn = active.filter((r) =>
      ["blood_drawn", "samples_in_lab", "report_ready", "completed"].includes(r.status),
    ).length;
    const reportsReady = active.filter((r) => r.status === "report_ready" || r.status === "completed").length;
    return { total: active.length, checkedIn, waitingDoctor, bloodDrawn, reportsReady };
  }, [registrations]);

  // Each doctor's active patients, shown beside their name wherever a doctor is picked.
  const doctorLoad = useMemo<DoctorLoad>(() => {
    const load: DoctorLoad = {};
    for (const r of registrations) {
      if (r.status === "cancelled" || !r.assignedDoctorId) continue;
      load[r.assignedDoctorId] = (load[r.assignedDoctorId] ?? 0) + 1;
    }
    return load;
  }, [registrations]);
  const unassignedCount = useMemo(
    () => registrations.filter((r) => r.status !== "cancelled" && !r.assignedDoctorId).length,
    [registrations],
  );

  /** Optimistic doctor change on one queue row (the server refresh follows). */
  const setRowDoctor = (registrationId: string, doctorId: string | null, doctorName: string | null) => {
    setRegistrations((prev) =>
      prev.map((r) =>
        r.id === registrationId ? { ...r, assignedDoctorId: doctorId, assignedDoctorName: doctorName } : r,
      ),
    );
  };

  const handleOmniLookup = async (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    try {
      const res = await api.get<LookupResponse>(`/admin/camps/${campId}/registrations/lookup${qs({ q })}`);
      if (res.qrMismatch) {
        toast.error("QR verification code mismatch!", {
          description: "Booking ID matched, but the pass security code did not match. Verify mobile number manually.",
        });
      }
      if (res.registrations.length === 0) {
        toast.info("No matching camp registration found", {
          description: "Register this resident as a Walk-In if they haven't pre-registered yet.",
        });
        return;
      }
      const match = res.registrations[0];
      setRegistrations((prev) => {
        const exists = prev.some((r) => r.id === match.id);
        return exists ? prev.map((r) => (r.id === match.id ? match : r)) : [match, ...prev];
      });
      setSelectedId(match.id);
      if (res.qrVerified) {
        setQrVerifiedId(match.id);
        toast.success(`QR Pass Verified · ${match.bookingCode}`, {
          description: `${match.patientName} (${match.customerCode})`,
        });
      }
      setQrOpen(false);
    } catch (err) {
      toast.error("Lookup failed", { description: errorMessage(err) });
    }
  };

  const refreshAfterMutation = async (openId?: string) => {
    await loadDesk(true);
    onStatsMutated?.();
    if (openId) setSelectedId(openId);
  };

  return (
    <div className="space-y-4">
      {/* Live Camp Desk KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Free CBC Quota</div>
          <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
            <span className="font-display text-2xl font-semibold text-[#013A48]">
              {camp?.freeCbcClaimedCount ?? 0}
            </span>
            {camp?.freeCbcMode === "unlimited" ? (
              <span className="text-xs font-medium text-[#1E9563]">Unlimited</span>
            ) : (
              <span className="text-xs text-muted-foreground">/ {camp?.freeCbcQuota ?? 100}</span>
            )}
          </div>
          <div className="mt-1 text-[11px] font-medium text-[#1E9563]">
            {camp?.freeCbcMode === "unlimited"
              ? "Unlimited Free CBC mode"
              : `${camp?.freeCbcRemaining ?? 100} FCFS remaining`}
          </div>
        </div>

        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Checked In</div>
          <div className="mt-1 font-display text-2xl font-semibold text-foreground tabular-nums">{kpis.checkedIn}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">of {kpis.total} visible active</div>
        </div>

        <button
          type="button"
          onClick={() => setConsultQueueOnly((v) => !v)}
          className={cn(
            "rounded-[14px] border p-3.5 text-left shadow-soft transition-colors outline-none focus-ring",
            consultQueueOnly
              ? "border-indigo-400 bg-indigo-50"
              : "border-border bg-card hover:bg-muted/40",
          )}
        >
          <div className="flex items-center justify-between text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            <span>Doctor Queue</span>
            <Stethoscope className="size-3.5 text-indigo-600" />
          </div>
          <div className="mt-1 font-display text-2xl font-semibold text-indigo-900 tabular-nums">
            {kpis.waitingDoctor}
          </div>
          <div className="mt-1 text-[11px] font-medium text-indigo-700">
            {consultQueueOnly ? "Filter active (click to clear)" : "Click to filter consult queue"}
          </div>
        </button>

        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Blood Drawn</div>
          <div className="mt-1 font-display text-2xl font-semibold text-emerald-700 tabular-nums">{kpis.bloodDrawn}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">Samples collected</div>
        </div>

        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Reports Ready</div>
          <div className="mt-1 font-display text-2xl font-semibold text-[#016A80] tabular-nums">{kpis.reportsReady}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">Delivered digitally</div>
        </div>
      </div>

      {/* Omni-Lookup & Action Toolbar */}
      <Panel bodyClassName="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <form
            className="relative flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              void handleOmniLookup(searchText);
            }}
          >
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Scan/paste QR, Booking ID (NV-SS-0001), Customer ID (NV-C-1001), mobile, name, or flat — press /"
              className="h-10 bg-background pr-24 pl-9 text-sm"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText("")}
                aria-label="Clear search"
                className="absolute top-1/2 right-16 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-3.5" />
              </button>
            )}
            <Button type="submit" size="sm" variant="secondary" className="absolute top-1/2 right-1.5 h-7 -translate-y-1/2 px-2.5 text-xs">
              Verify
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="h-10 gap-1.5" onClick={() => setQrOpen(true)}>
              <QrCode className="size-4 text-[#014C5E]" />
              Scan / Verify QR
            </Button>

            {role === "admin" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 gap-1.5 border-indigo-200 text-indigo-900 hover:bg-indigo-50"
                onClick={() => setBulkAssignOpen(true)}
              >
                <Stethoscope className="size-4 text-indigo-700" />
                Assign doctor
                {unassignedCount > 0 && (
                  <span className="ml-0.5 rounded-full bg-indigo-700 px-1.5 py-0.5 text-[10px] leading-none font-bold text-white tabular-nums">
                    {unassignedCount}
                  </span>
                )}
              </Button>
            )}

            {(role === "admin" || role === "nurse") && (
              <Button
                type="button"
                size="sm"
                className="h-10 gap-1.5 bg-[#014C5E] text-white hover:bg-[#013A48]"
                onClick={() => setWalkInOpen(true)}
              >
                <UserPlus className="size-4" />
                Walk-In Registration
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-10 px-2.5"
              onClick={() => void loadDesk(false)}
              title="Refresh desk queue"
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Status Pills + 30-Min Slot Filter */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {DESK_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setStatusFilter(f.key);
                  setConsultQueueOnly(false);
                }}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  statusFilter === f.key && !consultQueueOnly
                    ? "border-[#014C5E] bg-[#014C5E] text-white"
                    : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Label htmlFor="desk-slot-filter" className="text-xs text-muted-foreground">
              30-min Slot:
            </Label>
            <select
              id="desk-slot-filter"
              value={slotFilter}
              onChange={(e) => setSlotFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-medium outline-none focus-ring"
            >
              <option value="all">All slots</option>
              {slots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.bookedCount}/{s.capacity})
                </option>
              ))}
            </select>
          </div>
        </div>
      </Panel>

      {error && <ErrorState message={error} onRetry={() => void loadDesk(false)} />}

      {/* Registrations Queue Table */}
      <Panel
        title="Camp Desk Queue"
        description={
          camp
            ? `${camp.society.name} · Slots are queue-managed (max ${camp.defaultSlotCapacity}/30 min); early arrivals can check in with 1 click.`
            : undefined
        }
      >
        {loading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : registrations.length === 0 ? (
          <EmptyState
            icon={<UserCheck />}
            title="No residents match this filter"
            body="Try clearing your search/status filter, scan a resident QR pass, or add a canopy walk-in."
            action={
              (role === "admin" || role === "nurse") && (
                <Button size="sm" onClick={() => setWalkInOpen(true)}>
                  <UserPlus className="size-4" />
                  New Walk-In
                </Button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-2.5">Pass ID</th>
                  <th className="px-4 py-2.5">Resident & Flat</th>
                  <th className="px-4 py-2.5">Slot / Arrival</th>
                  <th className="px-4 py-2.5">Consult & Tests</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {registrations.map((reg) => {
                  const regFastingMismatch =
                    reg.fastingPlan === "after_breakfast" &&
                    reg.items.some((item) => catalog.find((c) => c.id === item.catalogItemId)?.requiresFasting);
                  return (
                  <tr
                    key={reg.id}
                    onClick={() => setSelectedId(reg.id)}
                    className={cn(
                      "cursor-pointer transition-colors hover:bg-muted/35",
                      selectedId === reg.id && "bg-[#F6FAFB]",
                    )}
                  >
                    <td className="px-4 py-3 align-top">
                      <div className="font-mono text-xs font-bold text-[#013A48]">{reg.bookingCode}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{reg.customerCode}</div>
                      {reg.freeCbcGranted ? (
                        <span className="mt-1 inline-block rounded bg-[#E4EFF2] px-1.5 py-0.5 text-[10px] font-semibold text-[#014C5E]">
                          CBC #{reg.freeCbcQueueNumber ?? "Free"}
                        </span>
                      ) : reg.isVitalsOnly ? (
                        <span className="mt-1 inline-block rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0B6E75] ring-1 ring-[#0B6E75]/25">
                          Vitals Only
                        </span>
                      ) : null}
                    </td>

                    <td className="px-4 py-3 align-top">
                      <div className="font-medium text-foreground">
                        {reg.patientName}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          ({reg.patientAge}
                          {reg.patientGender[0]?.toUpperCase()})
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {[reg.towerBlock, reg.flatNumber].filter(Boolean).join(" · ") || "Flat not set"} · +91 {reg.phone}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {reg.vitals?.hasRedFlag && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-danger-bg px-2 py-0.5 text-[10px] font-bold text-danger">
                            <AlertTriangle className="size-3" />
                            Critical Vitals Red Flag
                          </span>
                        )}
                        {reg.vitals?.bmi != null && reg.vitals.bmiRiskBucket && (
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium",
                              BMI_BADGE_CLASS[reg.vitals.bmiRiskBucket],
                            )}
                          >
                            BMI {reg.vitals.bmi} ({CAMP_BMI_LABELS[reg.vitals.bmiRiskBucket]})
                          </span>
                        )}
                        {regFastingMismatch && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                            <AlertTriangle className="size-2.5" />
                            Fasting Mismatch
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3 align-top text-xs">
                      <div className="font-medium text-foreground">
                        {reg.bookedSlot ? reg.bookedSlot.label : "Walk-In Canopy"}
                      </div>
                      {reg.earlyArrivalOverride ? (
                        <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                          Early Override ({reg.arrivalVarianceMin}m)
                        </span>
                      ) : reg.arrivalVarianceMin !== null && reg.actualCheckinAt ? (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          Checked in ({reg.arrivalVarianceMin > 0 ? `+${reg.arrivalVarianceMin}m` : `${reg.arrivalVarianceMin}m`})
                        </div>
                      ) : (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {reg.fastingPlan === "fasting" ? "Fasting planned" : reg.fastingPlan === "after_breakfast" ? "Post-breakfast" : "Not checked in"}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 align-top text-xs">
                      <div className="flex flex-wrap items-center gap-1">
                        {reg.wantsPreTestDoctorConsult && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                            Pre-Test Doctor
                          </span>
                        )}
                        <span className="text-muted-foreground">
                          {reg.isVitalsOnly
                            ? "Free 5 Vitals Only"
                            : `${reg.items.filter((i) => i.itemType !== "free_vital").length} lab item(s)`}
                        </span>
                        {reg.items.some((i) => i.code === "FREE_ECG") && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                            Free ECG (3–6 PM)
                          </span>
                        )}
                        {reg.items.some((i) => i.code === "CAMP_IV_THERAPY") && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                            IV Care (3–6 PM)
                          </span>
                        )}
                        {reg.items.some((i) => i.code === "CAMP_WOUND_CARE") && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                            Wound Care (3–6 PM)
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {role === "admin" && reg.status !== "cancelled" ? (
                          <DoctorAssignPicker
                            campId={campId}
                            registrationId={reg.id}
                            patientName={reg.patientName}
                            assignedDoctorId={reg.assignedDoctorId ?? null}
                            assignedDoctorName={reg.assignedDoctorName ?? null}
                            doctors={doctors}
                            load={doctorLoad}
                            onChange={(id, name) => setRowDoctor(reg.id, id, name)}
                            onSaved={() => void refreshAfterMutation()}
                          />
                        ) : (
                          reg.assignedDoctorName && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-900 ring-1 ring-indigo-200">
                              {reg.assignedDoctorName}
                            </span>
                          )
                        )}
                        {(reg.prescriptions?.length ?? 0) > 0 && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                            Rx #{reg.prescriptions!.length}
                          </span>
                        )}
                        {reg.latestEcg && (
                          <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 ring-1 ring-rose-200">
                            ECG ✓
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-medium tabular-nums">
                        {reg.totalAmount > 0 || reg.priceOverrideAmount !== null ? (
                          <>
                            {reg.priceOverrideAmount !== null && reg.originalTotalAmount !== reg.totalAmount && (
                              <span className="text-muted-foreground line-through">₹{reg.originalTotalAmount}</span>
                            )}
                            <span className={reg.paymentStatus === "paid" || reg.paymentStatus === "waived" ? "text-success" : "text-amber-700"}>
                              ₹{reg.totalAmount} · {reg.paymentStatus.toUpperCase()}
                            </span>
                            {reg.priceOverrideAmount !== null && (
                              <span className="rounded bg-amber-100 px-1 py-0.5 text-[9px] font-semibold text-amber-900">
                                Custom
                              </span>
                            )}
                            {reg.bankReceivedVerified && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-800">
                                Bank ✓
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-[#1E9563]">₹0 (Free)</span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3 align-top">
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
                          STATUS_BADGE_CLASS[reg.status],
                        )}
                      >
                        {CAMP_STATUS_LABELS[reg.status]}
                      </span>
                    </td>

                    <td className="px-4 py-3 text-right align-top">
                      <Button
                        type="button"
                        size="sm"
                        variant={reg.status === "confirmed" ? "default" : "outline"}
                        className={cn(
                          "h-8 text-xs",
                          reg.status === "confirmed" && "bg-[#014C5E] text-white hover:bg-[#013A48]",
                        )}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(reg.id);
                        }}
                      >
                        {reg.status === "confirmed" ? "Verify & Check In" : "Open Station"}
                      </Button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* QR Camera / Code Verify Modal */}
      <QrVerifyDialog
        open={qrOpen}
        onOpenChange={setQrOpen}
        onDetected={(raw) => void handleOmniLookup(raw)}
      />

      {/* Walk-In Quick Registration Modal (shares same 30-min time-slot queue) */}
      {camp && (
        <WalkInModal
          key={walkInOpen ? "walkin-open" : "walkin-closed"}
          open={walkInOpen}
          onOpenChange={setWalkInOpen}
          role={role}
          camp={camp}
          slots={slots}
          catalog={catalog}
          onCreated={(regId) => void refreshAfterMutation(regId)}
        />
      )}

      {/* Bulk Doctor Assignment Modal (Admin Only) */}
      {role === "admin" && (
        <BulkAssignDoctorDialog
          key={bulkAssignOpen ? `bulk-open-${doctors.length}` : "bulk-closed"}
          open={bulkAssignOpen}
          onOpenChange={setBulkAssignOpen}
          campId={campId}
          camp={camp}
          doctors={doctors}
          load={doctorLoad}
          unassignedCount={unassignedCount}
          onAssigned={() => void refreshAfterMutation()}
        />
      )}

      {/* 4-Step Patient Canopy Station Drawer */}
      <PatientStationSheet
        key={selectedReg ? `${selectedReg.id}:${selectedReg.version}` : "empty"}
        campId={campId}
        camp={camp}
        role={role}
        doctors={doctors}
        doctorLoad={doctorLoad}
        registration={selectedReg}
        qrVerified={Boolean(selectedReg && qrVerifiedId === selectedReg.id)}
        catalog={catalog}
        onClose={() => setSelectedId(null)}
        onMutated={() => void refreshAfterMutation()}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// QR Verify Camera + Manual Paste Dialog
// ---------------------------------------------------------------------------
function QrVerifyDialog({
  open,
  onOpenChange,
  onDetected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDetected: (raw: string) => void;
}) {
  const [manualValue, setManualValue] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!open || !cameraActive) return;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;

    const start = async () => {
      setCameraError(null);
      const DetectorCtor = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
      if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera QR scanning is not supported in this browser. Paste or type the Booking ID below.");
        setCameraActive(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (cancelled) return;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
        }
        const detector = new DetectorCtor({ formats: ["qr_code"] });
        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const val = codes[0]?.rawValue?.trim();
            if (val) {
              setCameraActive(false);
              onDetected(val);
              return;
            }
          } catch {
            // Frame not ready
          }
          rafId = window.setTimeout(() => void tick(), 250);
        };
        void tick();
      } catch (err) {
        setCameraError(err instanceof Error ? err.message : "Could not access camera.");
        setCameraActive(false);
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (rafId) window.clearTimeout(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, cameraActive, onDetected]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setCameraActive(false);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="size-4 text-[#014C5E]" />
            Verify Digital Camp Pass
          </DialogTitle>
          <DialogDescription>
            Scan a resident&apos;s QR code (`NV-CAMP:NV-SS-0001:...`) or enter their Booking ID, Customer ID, or 10-digit mobile.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {cameraActive ? (
            <div className="relative overflow-hidden rounded-xl border border-border bg-black">
              <video ref={videoRef} playsInline muted className="h-56 w-full object-cover" />
              <div className="absolute right-2 bottom-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => setCameraActive(false)}>
                  Stop Camera
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="w-full gap-2"
              onClick={() => setCameraActive(true)}
            >
              <Camera className="size-4" />
              Open Camera QR Scanner
            </Button>
          )}

          {cameraError && (
            <p className="rounded-lg border border-warning/40 bg-warning-bg px-3 py-2 text-xs text-warning">
              {cameraError}
            </p>
          )}

          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualValue.trim()) return;
              onDetected(manualValue.trim());
              setManualValue("");
            }}
          >
            <Label htmlFor="qr-manual-input" className="text-xs">
              Manual / USB Barcode Scanner Input
            </Label>
            <Input
              id="qr-manual-input"
              value={manualValue}
              onChange={(e) => setManualValue(e.target.value)}
              placeholder="NV-CAMP:NV-SS-0001:K7M9P2 or NV-SS-0001 or 9845100101"
              autoFocus
            />
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" className="bg-[#014C5E] text-white hover:bg-[#013A48]">
                Verify & Open
              </Button>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Walk-In Quick Registration Modal (shares same 30-min time-slot queue)
// ---------------------------------------------------------------------------
function WalkInModal({
  open,
  onOpenChange,
  role,
  camp,
  slots,
  catalog,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: "admin" | "nurse" | "doctor";
  camp: CampPublicDto;
  slots: CampSlotDto[];
  catalog: CampCatalogItemDto[];
  onCreated: (regId: string) => void;
}) {
  const activeSlots = useMemo(() => slots.filter((s) => s.isActive), [slots]);
  const allSlotsFull = activeSlots.length > 0 && activeSlots.every((s) => s.isFull);
  const canOverflow = role === "admin" && allSlotsFull;
  const cbcAvailable = camp.freeCbcMode === "unlimited" || camp.freeCbcRemaining > 0;

  const [name, setName] = useState("");
  const [age, setAge] = useState("35");
  const [gender, setGender] = useState<Gender>("male");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [tower, setTower] = useState(camp.society.towers[0] ?? "");
  const [flat, setFlat] = useState("");
  const [selectedSlotId, setSelectedSlotId] = useState<string>(
    () => activeSlots.find((s) => !s.isFull)?.id ?? activeSlots[0]?.id ?? "",
  );
  const [allowSlotOverflow, setAllowSlotOverflow] = useState(false);
  const [visitMode, setVisitMode] = useState<"cbc" | "vitals_only">(() => (cbcAvailable ? "cbc" : "vitals_only"));
  const [wantsConsult, setWantsConsult] = useState(true);
  const [allowPaidFallback, setAllowPaidFallback] = useState(false);
  const [fastingPlan, setFastingPlan] = useState<"fasting" | "after_breakfast" | "not_sure">("after_breakfast");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const requestFreeCbc = visitMode === "cbc";

  const paidCatalog = useMemo(
    () => catalog.filter((c) => !c.isFree && c.isActive),
    [catalog],
  );
  const afternoonServiceItems = useMemo(
    () =>
      catalog.filter(
        (c) =>
          c.isActive &&
          (c.code === "FREE_ECG" || c.code === "CAMP_IV_THERAPY" || c.code === "CAMP_WOUND_CARE"),
      ),
    [catalog],
  );
  const [selectedAfternoonIds, setSelectedAfternoonIds] = useState<string[]>([]);

  const overlappingByCode = useMemo(
    () => findOverlappingCatalogTestCodes(selectedIds, paidCatalog),
    [selectedIds, paidCatalog],
  );

  const toggleItem = (item: CampCatalogItemDto) => {
    setSelectedIds((prev) => {
      if (prev.includes(item.id)) return prev.filter((x) => x !== item.id);
      const next = [...prev, item.id];
      if (item.itemType === "subsidized_package") {
        // Automatically uncheck any individual tests now covered by this package
        const overlaps = findOverlappingCatalogTestCodes(next, paidCatalog);
        return next.filter((id) => {
          const found = paidCatalog.find((c) => c.id === id);
          if (!found || found.itemType !== "subsidized_test") return true;
          return !overlaps[found.code];
        });
      }
      return next;
    });
  };

  const estimatedTotal = useMemo(
    () => paidCatalog.filter((c) => selectedIds.includes(c.id)).reduce((s, c) => s + c.campPrice, 0),
    [paidCatalog, selectedIds],
  );

  const walkInFastingMismatch = useMemo(
    () =>
      fastingPlan === "after_breakfast" &&
      paidCatalog.some((c) => selectedIds.includes(c.id) && c.requiresFasting),
    [fastingPlan, paidCatalog, selectedIds],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activeSlots.length > 0 && !selectedSlotId) {
      toast.error("Select a 30-minute time slot for this walk-in");
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<{ registration: AdminCampRegistrationDto }>(
        `/admin/camps/${camp.id}/registrations/walk-in`,
        {
          patientName: name,
          patientAge: Number(age),
          patientGender: gender,
          phone,
          email: email || null,
          towerBlock: tower,
          flatNumber: flat,
          slotId: selectedSlotId || null,
          allowSlotOverflow: canOverflow && allowSlotOverflow,
          requestFreeCbc,
          allowPaidFallback,
          wantsPreTestDoctorConsult: wantsConsult,
          fastingPlan,
          catalogItemIds: [...new Set([...selectedIds, ...selectedAfternoonIds])],
          checkInImmediately: true,
        },
      );
      toast.success(`Walk-in checked in · ${res.registration.bookingCode}`, {
        description: `${res.registration.patientName} (${res.registration.customerCode}) · Pay at Desk ₹${res.registration.totalAmount}`,
      });
      setName("");
      setPhone("");
      setFlat("");
      setEmail("");
      setSelectedIds([]);
      onOpenChange(false);
      onCreated(res.registration.id);
    } catch (err) {
      toast.error("Could not register walk-in", { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-4 text-[#014C5E]" />
            Canopy Walk-In Registration ({camp.society.name})
          </DialogTitle>
          <DialogDescription>
            Uses the same 30-minute time-slot queue (max {camp.defaultSlotCapacity}/slot) and{" "}
            {camp.freeCbcMode === "unlimited"
              ? "Unlimited Free CBC mode"
              : `${camp.freeCbcRemaining}/${camp.freeCbcQuota} FCFS Free CBC slots remaining`}
            . ₹0 Online · Pay at Camp Desk (UPI / Cash).
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="wi-name" className="text-xs">Resident Full Name *</Label>
              <Input id="wi-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className="mt-1" />
            </div>
            <div>
              <Label htmlFor="wi-phone" className="text-xs">10-Digit Mobile *</Label>
              <Input id="wi-phone" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile number" className="mt-1" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="wi-age" className="text-xs">Age *</Label>
                <Input id="wi-age" type="number" min={1} max={120} required value={age} onChange={(e) => setAge(e.target.value)} className="mt-1" />
              </div>
              <div>
                <Label htmlFor="wi-gender" className="text-xs">Gender *</Label>
                <select
                  id="wi-gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value as Gender)}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="wi-tower" className="text-xs">Tower / Block</Label>
                <Input
                  id="wi-tower"
                  list="wi-towers-list"
                  value={tower}
                  onChange={(e) => setTower(e.target.value)}
                  placeholder="Tower"
                  className="mt-1"
                />
                <datalist id="wi-towers-list">
                  {camp.society.towers.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
              <div>
                <Label htmlFor="wi-flat" className="text-xs">Flat No.</Label>
                <Input id="wi-flat" value={flat} onChange={(e) => setFlat(e.target.value)} placeholder="Flat no." className="mt-1" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="wi-email" className="text-xs">Email (optional, link-only report)</Label>
              <Input id="wi-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (optional)" className="mt-1" />
            </div>
            <div>
              <Label htmlFor="wi-fasting" className="text-xs">Fasting Status</Label>
              <select
                id="wi-fasting"
                value={fastingPlan}
                onChange={(e) => setFastingPlan(e.target.value as "fasting" | "after_breakfast" | "not_sure")}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="fasting">Fasting (10–12 hrs)</option>
                <option value="after_breakfast">Had breakfast</option>
                <option value="not_sure">Not sure</option>
              </select>
            </div>
          </div>

          {/* 30-Minute Time-Slot Queue Picker (Same slot flow as pre-registration) */}
          {activeSlots.length > 0 && (
            <div className="space-y-2 rounded-xl border border-border bg-[#F6FAFB] p-3">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold text-[#013A48]">
                  Assign 30-Minute Queue Slot *
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {activeSlots.filter((s) => !s.isFull).length} of {activeSlots.length} slots open
                </span>
              </div>
              <div className="grid max-h-36 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
                {activeSlots.map((slot) => {
                  const disabled = slot.isFull && !(canOverflow && allowSlotOverflow);
                  const chosen = selectedSlotId === slot.id;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => setSelectedSlotId(slot.id)}
                      className={cn(
                        "flex flex-col items-start rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors",
                        chosen
                          ? "border-[#014C5E] bg-[#014C5E] text-white"
                          : disabled
                            ? "cursor-not-allowed border-border/60 bg-muted/60 text-muted-foreground opacity-60"
                            : "border-border bg-white text-foreground hover:border-[#0B6E75]",
                      )}
                    >
                      <span className="font-medium leading-tight">{slot.label}</span>
                      <span className={cn("text-[10px] tabular-nums", chosen ? "text-[#AEE8DB]" : slot.isFull ? "text-danger" : "text-muted-foreground")}>
                        {slot.bookedCount}/{slot.capacity} {slot.isFull ? "· Full" : "booked"}
                      </span>
                    </button>
                  );
                })}
              </div>
              {allSlotsFull && (
                role === "admin" ? (
                  <label className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] font-medium text-amber-950">
                    <input
                      type="checkbox"
                      checked={allowSlotOverflow}
                      onChange={(e) => setAllowSlotOverflow(e.target.checked)}
                    />
                    All day slots are full — enable Admin Overflow Override (+1 capacity on selected slot)
                  </label>
                ) : (
                  <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] font-medium text-amber-950">
                    All 30-min slots are full today. Ask an Admin to enable a slot overflow override or raise slot capacity.
                  </p>
                )
              )}
            </div>
          )}

          {/* Visit Mode: Free CBC vs Vitals-Only */}
          <div className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-3 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setVisitMode("cbc")}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  visitMode === "cbc"
                    ? "border-[#014C5E] bg-[#E4EFF2] font-semibold text-[#013A48]"
                    : "border-border bg-white text-muted-foreground hover:bg-muted/40",
                )}
              >
                <div>Include Free CBC + 5 Free Vitals</div>
                <div className="mt-0.5 text-[10px] font-normal">
                  {camp.freeCbcMode === "unlimited"
                    ? "Unlimited Free CBC active"
                    : `${camp.freeCbcRemaining}/${camp.freeCbcQuota} FCFS spots left`}
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setVisitMode("vitals_only");
                  setSelectedIds([]);
                }}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  visitMode === "vitals_only"
                    ? "border-[#0B6E75] bg-teal-50 font-semibold text-[#013A48]"
                    : "border-border bg-white text-muted-foreground hover:bg-muted/40",
                )}
              >
                <div>Free Vitals &amp; Doctor Only (No Blood Test)</div>
                <div className="mt-0.5 text-[10px] font-normal">
                  Does not consume Free CBC quota · 5 Free Vitals included
                </div>
              </button>
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" checked={wantsConsult} onChange={(e) => setWantsConsult(e.target.checked)} />
                Pre-Test Free Doctor Consult
              </label>
              {afternoonServiceItems.map((svc) => {
                const checked = selectedAfternoonIds.includes(svc.id);
                return (
                  <label key={svc.id} className="flex items-center gap-2 font-medium text-[#014C5E]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedAfternoonIds((prev) =>
                          e.target.checked ? [...prev, svc.id] : prev.filter((id) => id !== svc.id),
                        )
                      }
                    />
                    {svc.name} (Afternoon · 3–6 PM)
                  </label>
                );
              })}
              {visitMode === "cbc" && (
                <label className="flex items-center gap-2 text-muted-foreground">
                  <input type="checkbox" checked={allowPaidFallback} onChange={(e) => setAllowPaidFallback(e.target.checked)} />
                  Allow vitals/paid-only if Free CBC already claimed on phone
                </label>
              )}
            </div>
          </div>

          {paidCatalog.length > 0 && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">
                  Optional Subsidized Packages / Tests
                </Label>
                <span className="rounded-full bg-[#E4EFF2] px-2 py-0.5 text-[11px] font-semibold text-[#013A48] tabular-nums">
                  ₹0 Online · Pay at Camp Desk: ₹{estimatedTotal}
                </span>
              </div>
              <div className="mt-1.5 grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border border-border p-2 sm:grid-cols-2">
                {paidCatalog.map((item) => {
                  const checked = selectedIds.includes(item.id);
                  const coveredBy = item.itemType === "subsidized_test" ? overlappingByCode[item.code] : undefined;
                  return (
                    <label
                      key={item.id}
                      className={cn(
                        "flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs transition-colors",
                        coveredBy
                          ? "cursor-not-allowed border-emerald-200 bg-emerald-50/60 text-emerald-800"
                          : checked
                            ? "cursor-pointer border-[#014C5E] bg-[#E4EFF2]/60 font-medium"
                            : "cursor-pointer border-border hover:bg-muted/40",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={Boolean(coveredBy)}
                          onChange={() => toggleItem(item)}
                        />
                        <span className="truncate">
                          {item.name}
                          {coveredBy && (
                            <span className="ml-1 text-[10px] font-normal text-emerald-700">
                              (In {coveredBy})
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="ml-2 shrink-0 font-mono text-[#014C5E]">
                        {coveredBy ? "Included" : `₹${item.campPrice}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {walkInFastingMismatch && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <span>
                <strong>Fasting Mismatch:</strong> Resident has already had breakfast, but one or more selected items recommend 10–12 hrs fasting. Confirm with Camp Doctor before draw.
              </span>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy} className="bg-[#014C5E] text-white hover:bg-[#013A48]">
              {busy && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Register &amp; Check In (Pay at Desk)
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Bulk Assign Doctor Modal (Admin Only)
// ---------------------------------------------------------------------------
function BulkAssignDoctorDialog({
  open,
  onOpenChange,
  campId,
  camp,
  doctors,
  load,
  unassignedCount,
  onAssigned,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campId: string;
  camp: CampPublicDto | null;
  doctors: CampDoctorOption[];
  load: DoctorLoad;
  unassignedCount: number;
  onAssigned: () => void;
}) {
  const [doctorId, setDoctorId] = useState<string | null>(
    () => camp?.defaultDoctorId ?? (doctors.length === 1 ? doctors[0]!.id : null),
  );
  const [busy, setBusy] = useState(false);
  const doctor = doctors.find((d) => d.id === doctorId) ?? null;

  const handleBulkAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doctorId) {
      toast.error("Pick a doctor first");
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<{ updatedCount: number; doctorName: string }>(
        `/admin/camps/${campId}/registrations/assign-doctor`,
        { doctorId, assignUnassigned: true },
      );
      toast.success(
        res.updatedCount > 0
          ? `${res.updatedCount} patient${res.updatedCount === 1 ? "" : "s"} assigned to ${res.doctorName}`
          : "Everyone already has a doctor",
      );
      onOpenChange(false);
      onAssigned();
    } catch (err) {
      toast.error("Could not assign doctor", { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Stethoscope className="size-4 text-indigo-700" />
            Assign a doctor
          </DialogTitle>
          <DialogDescription>
            {unassignedCount > 0
              ? `${unassignedCount} patient${unassignedCount === 1 ? " has" : "s have"} no doctor yet. Pick one doctor for all of them. To change one patient, tap their doctor in the queue.`
              : "Everyone in the queue has a doctor. To change one patient, tap their doctor in the queue."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleBulkAssign(e)} className="space-y-4">
          <DoctorChoiceList
            name="Doctor"
            doctors={doctors}
            load={load}
            selectedId={doctorId}
            onSelect={(d) => setDoctorId(d.id)}
          />

          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy || !doctorId || unassignedCount === 0}
              className="h-11 bg-[#014C5E] text-white hover:bg-[#013A48]"
            >
              {busy && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              {doctor && unassignedCount > 0
                ? `Assign ${unassignedCount} to ${doctor.name}`
                : "Assign unassigned patients"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// 4-Step Patient Station Sheet (Check-In -> 5-Param Vitals -> Consult -> Draw)
// ---------------------------------------------------------------------------
function PatientStationSheet({
  campId,
  camp,
  role,
  doctors,
  doctorLoad,
  registration,
  qrVerified,
  catalog,
  onClose,
  onMutated,
}: {
  campId: string;
  camp: CampPublicDto | null;
  role: "admin" | "nurse" | "doctor";
  doctors: CampDoctorOption[];
  doctorLoad: DoctorLoad;
  registration: AdminCampRegistrationDto | null;
  qrVerified: boolean;
  catalog: CampCatalogItemDto[];
  onClose: () => void;
  onMutated: () => void;
}) {
  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [openedAtMs] = useState(() => Date.now());

  const initV = registration?.vitals;
  const initC = registration?.consultation;

  // Step 2: 5-Parameter Free Vitals form (initialized cleanly via component key on registration change)
  const [spo2, setSpo2] = useState(() => (initV?.spo2 != null ? String(initV.spo2) : ""));
  const [weightKg, setWeightKg] = useState(() => (initV?.weightKg != null ? String(initV.weightKg) : ""));
  const [heightCm, setHeightCm] = useState(() => (initV?.heightCm != null ? String(initV.heightCm) : ""));
  const [bpSys, setBpSys] = useState(() => (initV?.bpSystolic != null ? String(initV.bpSystolic) : ""));
  const [bpDia, setBpDia] = useState(() => (initV?.bpDiastolic != null ? String(initV.bpDiastolic) : ""));
  const [bpSys2, setBpSys2] = useState("");
  const [bpDia2, setBpDia2] = useState("");
  const [sugar, setSugar] = useState(() => (initV?.sugarMgDl != null ? String(initV.sugarMgDl) : ""));
  const [sugarType, setSugarType] = useState<SugarType>(
    () => initV?.sugarType ?? (registration?.fastingPlan === "fasting" ? "fasting" : "random"),
  );
  const [pulse, setPulse] = useState(() => (initV?.heartRateBpm != null ? String(initV.heartRateBpm) : ""));
  const [tempF, setTempF] = useState(() => (initV?.temperatureF != null ? String(initV.temperatureF) : ""));
  const [nurseNotes, setNurseNotes] = useState(() => initV?.nurseNotes ?? "");

  // Direct Add/Remove Tests editor state
  const [showAddTests, setShowAddTests] = useState(false);
  const [quickAddIds, setQuickAddIds] = useState<string[]>([]);

  // Admin-Only resident detail corrections (name, age, gender, contact, flat, fasting)
  const [showDetailsEditor, setShowDetailsEditor] = useState(false);
  const [editName, setEditName] = useState(() => registration?.patientName ?? "");
  const [editAge, setEditAge] = useState(() => (registration?.patientAge != null ? String(registration.patientAge) : ""));
  const [editGender, setEditGender] = useState<Gender>(() => registration?.patientGender ?? "male");
  const [editPhone, setEditPhone] = useState(() => registration?.phone ?? "");
  const [editEmail, setEditEmail] = useState(() => registration?.email ?? "");
  const [editTower, setEditTower] = useState(() => registration?.towerBlock ?? "");
  const [editFlat, setEditFlat] = useState(() => registration?.flatNumber ?? "");
  const [editFasting, setEditFasting] = useState<CampFastingPlan>(() => registration?.fastingPlan ?? "not_sure");
  const [editReason, setEditReason] = useState("");

  // Admin-Only Per-User Price Override & Pay-at-Camp-Desk state
  const [showPriceEditor, setShowPriceEditor] = useState(false);
  const [overrideTotalInput, setOverrideTotalInput] = useState(() =>
    registration?.priceOverrideAmount != null ? String(registration.priceOverrideAmount) : "",
  );
  const [itemCustomPrices, setItemCustomPrices] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const item of registration?.items ?? []) {
      if (item.itemType === "subsidized_test" || item.itemType === "subsidized_package") {
        map[item.id] = item.customUnitPrice != null ? String(item.customUnitPrice) : String(item.unitPrice);
      }
    }
    return map;
  });
  const [overrideReason, setOverrideReason] = useState(() => registration?.priceOverrideReason ?? "");

  // Step 3: Consult form
  const [chiefComplaints, setChiefComplaints] = useState(() => initC?.chiefComplaints ?? "");
  const [clinicalSummary, setClinicalSummary] = useState(() => initC?.clinicalSummary ?? "");
  const [fastingGuidance, setFastingGuidance] = useState(() => initC?.fastingGuidanceNote ?? "");
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [payMethod, setPayMethod] = useState<CampPaymentMethod>(
    () => registration?.paymentMethod ?? "upi",
  );
  const [paidAmount, setPaidAmount] = useState(() =>
    registration ? String(registration.balanceDue > 0 ? registration.totalAmount : registration.paidAmount) : "0",
  );
  const [payRef, setPayRef] = useState(() => registration?.bankReferenceUtr ?? "");
  const [payerName, setPayerName] = useState(() => registration?.paymentPayerName ?? registration?.patientName ?? "");
  const [bankVerified, setBankVerified] = useState(() => Boolean(registration?.bankReceivedVerified));

  // Step 4: Blood draw
  const [tubeId, setTubeId] = useState(
    () => registration?.labSample?.tubeId ?? (registration ? `${registration.bookingCode.replace(/^NV-/, "")}-T1` : ""),
  );
  const [tubeTypes, setTubeTypes] = useState<string[]>(
    () => (registration?.labSample?.tubeTypes?.length ? registration.labSample.tubeTypes : ["EDTA"]),
  );

  // Admin: doctor assignment (saves on tap) + separate 12-lead ECG upload
  const [assignedDocId, setAssignedDocId] = useState<string | null>(() => registration?.assignedDoctorId ?? null);
  const [assigningDocId, setAssigningDocId] = useState<string | null>(null);
  const [ecgFile, setEcgFile] = useState<File | null>(null);
  const [ecgHr, setEcgHr] = useState(() =>
    registration?.latestEcg?.heartRateBpm != null ? String(registration.latestEcg.heartRateBpm) : "",
  );
  const [ecgRhythm, setEcgRhythm] = useState(() => registration?.latestEcg?.rhythmNote ?? "");
  const [ecgPdfToWhatsApp, setEcgPdfToWhatsApp] = useState(true);

  const existingCatalogIds = useMemo(
    () => new Set((registration?.items ?? []).map((i) => i.catalogItemId)),
    [registration],
  );

  const paidCatalog = useMemo(() => {
    if (!registration) return [];
    return catalog.filter((c) => !c.isFree && c.isActive && !existingCatalogIds.has(c.id));
  }, [catalog, registration, existingCatalogIds]);

  const freeEcgItem = useMemo(
    () => catalog.find((c) => c.code === "FREE_ECG" && c.isActive) ?? null,
    [catalog],
  );
  const hasFreeEcg = Boolean(freeEcgItem && existingCatalogIds.has(freeEcgItem.id));

  const quickAddCatalog = useMemo(
    () => (freeEcgItem && !hasFreeEcg ? [freeEcgItem, ...paidCatalog] : paidCatalog),
    [freeEcgItem, hasFreeEcg, paidCatalog],
  );

  const quickAddOverlaps = useMemo(
    () => findOverlappingCatalogTestCodes([...existingCatalogIds, ...quickAddIds], catalog),
    [existingCatalogIds, quickAddIds, catalog],
  );

  const doctorAddonOverlaps = useMemo(
    () => findOverlappingCatalogTestCodes([...existingCatalogIds, ...addonIds], catalog),
    [existingCatalogIds, addonIds, catalog],
  );

  const quickAddTotal = useMemo(
    () => paidCatalog.filter((c) => quickAddIds.includes(c.id)).reduce((s, c) => s + c.campPrice, 0),
    [paidCatalog, quickAddIds],
  );

  const addonTotal = useMemo(
    () => paidCatalog.filter((c) => addonIds.includes(c.id)).reduce((s, c) => s + c.campPrice, 0),
    [paidCatalog, addonIds],
  );

  // Live auto-computed BMI & South Asian category preview
  const liveBmi = useMemo(
    () => computeBmiAndCategory(weightKg ? Number(weightKg) : null, heightCm ? Number(heightCm) : null),
    [weightKg, heightCm],
  );

  // Fasting mismatch flag
  const hasFastingMismatch = useMemo(() => {
    if (!registration || registration.fastingPlan !== "after_breakfast") return false;
    return registration.items.some((item) => catalog.find((c) => c.id === item.catalogItemId)?.requiresFasting);
  }, [registration, catalog]);

  // Live red-flag preview on vitals inputs
  const liveRedFlagPreview = useMemo(() => {
    const flags: string[] = [];
    const s = Number(bpSys);
    const d = Number(bpDia);
    const sp = Number(spo2);
    const sg = Number(sugar);
    if ((s >= 180 || d >= 120) && bpSys) flags.push("Hypertensive Crisis (>=180/120)");
    if (s > 0 && s <= 90 && bpSys) flags.push("Severe Hypotension (<=90 mmHg)");
    if (sp > 0 && sp < 92 && spo2) flags.push("Hypoxia (SpO2 <92%)");
    if (sg > 0 && (sg < 60 || sg > 350) && sugar) flags.push("Critical Blood Sugar (<60 or >350)");
    return flags;
  }, [bpSys, bpDia, spo2, sugar]);

  const isEarlyNow = useMemo(() => {
    if (!registration?.bookedSlotStartAt || registration.actualCheckinAt) return false;
    const diffMin = Math.round((openedAtMs - Date.parse(registration.bookedSlotStartAt)) / 60_000);
    return diffMin < -15;
  }, [registration, openedAtMs]);

  if (!registration) return null;

  const canCheckIn = role === "admin" || role === "nurse";
  const canConsult = role === "admin" || role === "doctor";
  const canBloodDraw = role === "admin" || role === "nurse";
  const canModifyItems = !["blood_drawn", "samples_in_lab", "report_ready", "completed", "cancelled", "no_show"].includes(
    registration.status,
  );
  const canRemoveItems = canModifyItems && (role === "admin" || role === "doctor");
  const canClaimFreeCbc =
    canModifyItems &&
    !registration.freeCbcGranted &&
    (camp?.freeCbcMode === "unlimited" || (camp?.freeCbcRemaining ?? 0) > 0);
  const canOverridePrice = role === "admin" && !["cancelled", "no_show"].includes(registration.status);
  const canEditDetails = role === "admin" && registration.status !== "cancelled";
  const paidLineItems = registration.items.filter(
    (item) => item.itemType === "subsidized_test" || item.itemType === "subsidized_package",
  );

  const toggleWithOverlapGuard = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    item: CampCatalogItemDto,
  ) => {
    setter((prev) => {
      if (prev.includes(item.id)) return prev.filter((x) => x !== item.id);
      const next = [...prev, item.id];
      if (item.itemType === "subsidized_package") {
        const overlaps = findOverlappingCatalogTestCodes([...existingCatalogIds, ...next], catalog);
        return next.filter((id) => {
          const found = catalog.find((c) => c.id === id);
          if (!found || found.itemType !== "subsidized_test") return true;
          return !overlaps[found.code];
        });
      }
      return next;
    });
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyStep(key);
    try {
      await fn();
      onMutated();
    } catch (err) {
      toast.error("Action failed", { description: errorMessage(err) });
    } finally {
      setBusyStep(null);
    }
  };

  const buildVitalsPayload = (completeVitalsOnly: boolean) => {
    const bpReadings =
      bpSys && bpDia && bpSys2 && bpDia2
        ? [
            { systolic: Number(bpSys), diastolic: Number(bpDia) },
            { systolic: Number(bpSys2), diastolic: Number(bpDia2) },
          ]
        : undefined;
    return {
      spo2: spo2 ? Number(spo2) : null,
      weightKg: weightKg ? Number(weightKg) : null,
      heightCm: heightCm ? Number(heightCm) : null,
      bpSystolic: bpSys ? Number(bpSys) : null,
      bpDiastolic: bpDia ? Number(bpDia) : null,
      bpReadings,
      heartRateBpm: pulse ? Number(pulse) : null,
      temperatureF: tempF ? Number(tempF) : null,
      sugarMgDl: sugar ? Number(sugar) : null,
      sugarType: sugar ? sugarType : null,
      nurseNotes,
      completeVitalsOnly,
    };
  };

  return (
    <Sheet open={Boolean(registration)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border bg-[#F6FAFB] p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-[#013A48]">{registration.bookingCode}</span>
            <span className="rounded bg-white px-2 py-0.5 font-mono text-xs text-muted-foreground ring-1 ring-border">
              {registration.customerCode}
            </span>
            <span
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                STATUS_BADGE_CLASS[registration.status],
              )}
            >
              {CAMP_STATUS_LABELS[registration.status]}
            </span>
            {registration.isVitalsOnly && (
              <span className="rounded-full border border-[#0B6E75]/35 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-[#0B6E75]">
                Vitals-Only Visit
              </span>
            )}
            {qrVerified && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                <CheckCircle2 className="size-3" />
                QR Verified
              </span>
            )}
          </div>
          <SheetTitle className="mt-1 text-lg">
            {registration.patientName}{" "}
            <span className="text-sm font-normal text-muted-foreground">
              · {registration.patientAge}y · {registration.patientGender}
            </span>
          </SheetTitle>
          <SheetDescription className="text-xs">
            {[registration.towerBlock, registration.flatNumber].filter(Boolean).join(" · ") || "Flat not set"} · +91{" "}
            {registration.phone} · Slot: {registration.bookedSlot?.label ?? "Walk-In Canopy"}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 p-5">
          {/* Resident detail corrections. Identity and contact only — money, tests and
              clinical results each have their own audited control further down. */}
          {canEditDetails && (
            <div className="space-y-2.5">
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 text-[11px]"
                  onClick={() => setShowDetailsEditor((v) => !v)}
                >
                  <Pencil className="size-3" />
                  {showDetailsEditor ? "Hide Details Editor" : "Edit Resident Details"}
                </Button>
              </div>

              {showDetailsEditor && (
                <div className="space-y-3 rounded-xl border border-border bg-[#F6FAFB] p-3">
                  <p className="text-[11px] font-semibold text-[#013A48]">
                    Correct the resident&apos;s own details. Every change is written to the audit log.
                  </p>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="ed-name" className="text-xs">Full name</Label>
                      <Input
                        id="ed-name"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1 h-9 text-sm"
                      />
                    </div>
                    <div className="grid grid-cols-[5rem_1fr] gap-2">
                      <div>
                        <Label htmlFor="ed-age" className="text-xs">Age</Label>
                        <Input
                          id="ed-age"
                          value={editAge}
                          inputMode="numeric"
                          onChange={(e) => setEditAge(e.target.value.replace(/\D/g, "").slice(0, 3))}
                          className="mt-1 h-9 text-sm"
                        />
                      </div>
                      <div>
                        <Label htmlFor="ed-gender" className="text-xs">Gender</Label>
                        <select
                          id="ed-gender"
                          value={editGender}
                          onChange={(e) => setEditGender(e.target.value as Gender)}
                          className="mt-1 h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
                        >
                          <option value="male">Male</option>
                          <option value="female">Female</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="ed-phone" className="text-xs">Mobile (report delivery)</Label>
                      <Input
                        id="ed-phone"
                        value={editPhone}
                        inputMode="tel"
                        onChange={(e) => setEditPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                        className="mt-1 h-9 text-sm"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-email" className="text-xs">Email</Label>
                      <Input
                        id="ed-email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        placeholder="Optional"
                        className="mt-1 h-9 text-sm"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-tower" className="text-xs">Tower / Block</Label>
                      <Input
                        id="ed-tower"
                        value={editTower}
                        onChange={(e) => setEditTower(e.target.value)}
                        placeholder="Collected at the desk"
                        className="mt-1 h-9 text-sm"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-flat" className="text-xs">Flat number</Label>
                      <Input
                        id="ed-flat"
                        value={editFlat}
                        onChange={(e) => setEditFlat(e.target.value)}
                        placeholder="Collected at the desk"
                        className="mt-1 h-9 text-sm"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-fasting" className="text-xs">Fasting state</Label>
                      <select
                        id="ed-fasting"
                        value={editFasting}
                        onChange={(e) => setEditFasting(e.target.value as CampFastingPlan)}
                        className="mt-1 h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
                      >
                        <option value="fasting">Fasting (10-12 hrs)</option>
                        <option value="after_breakfast">Had breakfast</option>
                        <option value="not_sure">Not sure</option>
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="ed-reason" className="text-xs">Reason (for the audit log)</Label>
                      <Input
                        id="ed-reason"
                        value={editReason}
                        onChange={(e) => setEditReason(e.target.value)}
                        placeholder="Reason for the change"
                        className="mt-1 h-9 text-sm"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs"
                      onClick={() => setShowDetailsEditor(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyStep !== null}
                      className="h-8 bg-[#014C5E] text-xs text-white hover:bg-[#013A48]"
                      onClick={() =>
                        void runAction("details", async () => {
                          await api.patch(
                            `/admin/camps/${campId}/registrations/${registration.id}/details`,
                            {
                              patientName: editName.trim(),
                              patientAge: Number(editAge),
                              patientGender: editGender,
                              phone: editPhone,
                              email: editEmail.trim(),
                              towerBlock: editTower.trim(),
                              flatNumber: editFlat.trim(),
                              fastingPlan: editFasting,
                              reason: editReason.trim(),
                            },
                          );
                          toast.success("Resident details updated");
                          setShowDetailsEditor(false);
                          setEditReason("");
                        })
                      }
                    >
                      {busyStep === "details" && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                      Save details
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {hasFastingMismatch && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <div>
                <strong>Fasting Mismatch Flag:</strong> Resident marked <em>Had Breakfast</em>, while one or more selected tests recommend 10–12 hrs fasting. Verify with the Camp Doctor or adjust tests below before draw.
              </div>
            </div>
          )}

          {/* Selected Services, Direct +Add / Remove Tests & Pay-at-Desk Breakdown */}
          <div className="space-y-3 rounded-xl border border-border bg-card p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">Selected Services &amp; Tests</span>
              <div className="flex flex-wrap items-center gap-1.5 font-mono font-semibold text-[#014C5E]">
                {registration.priceOverrideAmount !== null &&
                  registration.originalTotalAmount !== registration.totalAmount && (
                    <span className="text-muted-foreground line-through">₹{registration.originalTotalAmount}</span>
                  )}
                <span>
                  Payable ₹{registration.totalAmount} · Paid ₹{registration.paidAmount} · Due ₹{registration.balanceDue}
                </span>
              </div>
            </div>

            {registration.priceOverrideReason && (
              <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-950">
                <Tag className="size-3.5 shrink-0 text-amber-700" />
                <span>
                  <strong>Custom Price Adjusted:</strong> {registration.priceOverrideReason}
                </span>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {registration.items.map((item) => {
                const isFreeEcg = item.code === "FREE_ECG";
                const isPaidItem =
                  item.itemType === "subsidized_test" || item.itemType === "subsidized_package";
                const canRemoveThis = canRemoveItems && (isPaidItem || isFreeEcg);
                const effectivePrice = item.customUnitPrice ?? item.unitPrice;
                return (
                  <span
                    key={item.id}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]",
                      isFreeEcg
                        ? "border-emerald-300 bg-emerald-50 font-medium text-emerald-900"
                        : item.addedVia === "doctor_consult"
                          ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                          : "border-border bg-muted/40 text-foreground",
                    )}
                  >
                    <span>{isFreeEcg ? "Free On-Site ECG" : item.name}</span>
                    {isFreeEcg ? (
                      <span className="font-mono text-[10px] text-emerald-800">
                        (<span className="line-through opacity-60">₹399</span> FREE)
                      </span>
                    ) : item.customUnitPrice !== null && item.customUnitPrice !== item.unitPrice ? (
                      <span className="font-mono">
                        (<span className="line-through opacity-60">₹{item.unitPrice}</span> ₹{effectivePrice})
                      </span>
                    ) : effectivePrice > 0 ? (
                      <span className="font-mono">(₹{effectivePrice})</span>
                    ) : (
                      <span>(Free)</span>
                    )}
                    {item.addedVia === "doctor_consult" && <span className="text-[10px] font-bold">· Dr</span>}
                    {canRemoveThis && (
                      <button
                        type="button"
                        disabled={busyStep !== null}
                        title={`Remove ${item.name}`}
                        onClick={() =>
                          void runAction(`rm-${item.id}`, async () => {
                            await api.del(
                              `/admin/camps/${campId}/registrations/${registration.id}/items?catalogItemId=${encodeURIComponent(item.catalogItemId)}`,
                            );
                            toast.success(`Removed ${item.name}`);
                          })
                        }
                        className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    )}
                  </span>
                );
              })}
            </div>

            {/* Post-Booking Add Tests / Claim Free CBC / Add Free On-Site ECG toolbar (before blood draw) */}
            {canModifyItems && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
                {quickAddCatalog.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-[11px]"
                    onClick={() => setShowAddTests((v) => !v)}
                  >
                    <Plus className="size-3.5" />
                    {showAddTests ? "Close Test Picker" : "Add Tests / Packages"}
                  </Button>
                )}
                {freeEcgItem && !hasFreeEcg && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyStep !== null}
                    className="h-7 gap-1 border-emerald-300 bg-emerald-50/70 text-[11px] text-emerald-900 hover:bg-emerald-100"
                    onClick={() =>
                      void runAction("add-ecg", async () => {
                        await api.post(`/admin/camps/${campId}/registrations/${registration.id}/items`, {
                          catalogItemIds: [freeEcgItem.id],
                          addedVia: "desk_upsell",
                        });
                        toast.success("Free On-Site ECG (worth ₹399) added to pass");
                      })
                    }
                  >
                    {busyStep === "add-ecg" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Activity className="size-3" />
                    )}
                    Add Free ECG (₹0)
                  </Button>
                )}
                {canClaimFreeCbc && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyStep !== null}
                    className="h-7 gap-1 border-[#0B6E75]/40 text-[11px] text-[#014C5E] hover:bg-[#E4EFF2]"
                    onClick={() =>
                      void runAction("claim-cbc", async () => {
                        await api.post(`/admin/camps/${campId}/registrations/${registration.id}/items`, {
                          claimFreeCbc: true,
                        });
                        toast.success("Complimentary CBC added to resident pass");
                      })
                    }
                  >
                    {busyStep === "claim-cbc" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Sparkles className="size-3" />
                    )}
                    Add Free CBC
                  </Button>
                )}
                {canOverridePrice && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-auto h-7 gap-1 border-amber-300 bg-amber-50/70 text-[11px] text-amber-950 hover:bg-amber-100"
                    onClick={() => setShowPriceEditor((v) => !v)}
                  >
                    <Tag className="size-3" />
                    {showPriceEditor ? "Hide Price Override" : "Custom Price / Desk Payment"}
                  </Button>
                )}
              </div>
            )}

            {/* If already post-blood-draw, Admin can STILL open per-user Price Override / Desk Payment! */}
            {!canModifyItems && canOverridePrice && (
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-2.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 border-amber-300 bg-amber-50/70 text-[11px] text-amber-950 hover:bg-amber-100"
                  onClick={() => setShowPriceEditor((v) => !v)}
                >
                  <Tag className="size-3" />
                  {showPriceEditor ? "Hide Price Override" : "Admin Price Override / Desk Payment"}
                </Button>
              </div>
            )}

            {/* Quick +Add Tests / Packages Picker (with duplicate package overlap guard + Free On-Site ECG) */}
            {showAddTests && canModifyItems && quickAddCatalog.length > 0 && (
              <div className="space-y-2 rounded-lg border border-border bg-[#F6FAFB] p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#013A48]">
                    Add Subsidized Tests / Packages or Free ECG (Pay at Camp Desk)
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#014C5E]">+₹{quickAddTotal}</span>
                </div>
                <div className="grid max-h-40 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                  {quickAddCatalog.map((item) => {
                    const isFreeEcg = item.code === "FREE_ECG";
                    const picked = quickAddIds.includes(item.id);
                    const coveredBy = item.itemType === "subsidized_test" ? quickAddOverlaps[item.code] : undefined;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={Boolean(coveredBy)}
                        onClick={() => toggleWithOverlapGuard(setQuickAddIds, item)}
                        className={cn(
                          "flex items-center justify-between rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors",
                          coveredBy
                            ? "cursor-not-allowed border-emerald-200 bg-emerald-50/70 text-emerald-800"
                            : picked
                              ? "border-[#014C5E] bg-[#E4EFF2] font-semibold text-[#013A48]"
                              : isFreeEcg
                                ? "border-emerald-300 bg-emerald-50/40 text-emerald-950 hover:bg-emerald-50"
                                : "border-border bg-white hover:bg-muted/40",
                        )}
                      >
                        <span className="truncate">
                          {isFreeEcg ? "Free On-Site ECG" : item.name}
                          {coveredBy && <span className="ml-1 text-[10px] font-normal">(In {coveredBy})</span>}
                        </span>
                        <span className="ml-1.5 shrink-0 font-mono">
                          {coveredBy ? "Included" : isFreeEcg ? "FREE" : `₹${item.campPrice}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyStep !== null || quickAddIds.length === 0}
                    className="h-7 bg-[#014C5E] text-[11px] text-white hover:bg-[#013A48]"
                    onClick={() =>
                      void runAction("quick-add", async () => {
                        await api.post(`/admin/camps/${campId}/registrations/${registration.id}/items`, {
                          catalogItemIds: quickAddIds,
                          addedVia: role === "doctor" ? "doctor_consult" : "desk_upsell",
                        });
                        setQuickAddIds([]);
                        setShowAddTests(false);
                        toast.success("Added selected tests to resident pass");
                      })
                    }
                  >
                    {busyStep === "quick-add" && <Loader2 className="mr-1 size-3 animate-spin" />}
                    Add {quickAddIds.length} Item(s) (+₹{quickAddTotal})
                  </Button>
                </div>
              </div>
            )}

            {/* Admin-Only Per-User Price Override & Pay-at-Camp-Desk Capture */}
            {showPriceEditor && canOverridePrice && (
              <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-amber-950">
                    Admin Custom Price Override (Per-Resident)
                  </span>
                  <span className="font-mono text-[11px] text-amber-900">
                    Original ₹{registration.originalTotalAmount} → Current ₹{registration.totalAmount} · Balance ₹
                    {registration.balanceDue}
                  </span>
                </div>

                {paidLineItems.length > 0 && (
                  <div className="space-y-1.5">
                    <Label className="text-[11px] text-amber-950">Optional Per-Item Custom Prices (₹)</Label>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {paidLineItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-white px-2 py-1"
                        >
                          <span className="truncate text-[11px] font-medium text-foreground">
                            {item.name} <span className="text-muted-foreground">(₹{item.unitPrice})</span>
                          </span>
                          <Input
                            type="number"
                            min={0}
                            value={itemCustomPrices[item.id] ?? String(item.unitPrice)}
                            onChange={(e) =>
                              setItemCustomPrices((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            className="h-7 w-20 text-right font-mono text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <Label className="text-[11px] text-amber-950">Custom Final Payable Total (₹, optional)</Label>
                    <Input
                      type="number"
                      min={0}
                      value={overrideTotalInput}
                      onChange={(e) => setOverrideTotalInput(e.target.value)}
                      placeholder={`Leave blank to sum items (₹${registration.originalTotalAmount})`}
                      className="mt-1 h-8 bg-white font-mono text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-[11px] text-amber-950">Override Reason * (audited)</Label>
                    <Input
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Reason for the waiver"
                      className="mt-1 h-8 bg-white text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyStep !== null}
                    className="h-7 bg-amber-700 text-[11px] text-white hover:bg-amber-800"
                    onClick={() =>
                      void runAction("price-override", async () => {
                        if (!overrideReason.trim()) {
                          toast.error("Enter a short reason for the custom price adjustment");
                          return;
                        }
                        const itemOverrides = paidLineItems
                          .map((item) => {
                            const raw = itemCustomPrices[item.id];
                            if (raw === undefined || raw === "") return null;
                            const num = Number(raw);
                            if (!Number.isFinite(num) || num < 0) return null;
                            const rounded = Math.round(num);
                            const currentEffective = item.customUnitPrice ?? item.unitPrice;
                            if (rounded === currentEffective) return null;
                            return {
                              itemId: item.id,
                              customUnitPrice: rounded === item.unitPrice ? null : rounded,
                            };
                          })
                          .filter((x): x is { itemId: string; customUnitPrice: number | null } => x !== null);

                        const hasTotalOverride = overrideTotalInput.trim() !== "";
                        if (!hasTotalOverride && itemOverrides.length === 0) {
                          toast.error("Enter a custom total or change at least one item price");
                          return;
                        }
                        await api.patch(`/admin/camps/${campId}/registrations/${registration.id}/pricing`, {
                          overrideTotalAmount: hasTotalOverride ? Number(overrideTotalInput) : null,
                          itemOverrides: itemOverrides.length > 0 ? itemOverrides : undefined,
                          reason: overrideReason.trim(),
                        });
                        toast.success("Custom resident pricing saved & audited");
                      })
                    }
                  >
                    {busyStep === "price-override" && <Loader2 className="mr-1 size-3 animate-spin" />}
                    Save Price Override
                  </Button>

                  {(registration.priceOverrideAmount !== null ||
                    paidLineItems.some((i) => i.customUnitPrice !== null)) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyStep !== null}
                      className="h-7 gap-1 bg-white text-[11px]"
                      onClick={() =>
                        void runAction("price-reset", async () => {
                          await api.patch(`/admin/camps/${campId}/registrations/${registration.id}/pricing`, {
                            clearOverride: true,
                          });
                          toast.success("Pricing reset to catalog rates");
                        })
                      }
                    >
                      <RotateCcw className="size-3" />
                      Reset to Catalog Price
                    </Button>
                  )}
                </div>

                {/* Direct Pay-at-Camp-Desk UPI / Bank Transfer / Cash Collection & Bank Verification */}
                <div className="space-y-2 border-t border-amber-200/80 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold text-amber-950">
                    <span>Record Pay-at-Camp-Desk Collection (Nivar Bank Account)</span>
                    {registration.bankReceivedVerified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                        <CheckCircle2 className="size-3" />
                        Confirmed in Bank ✓
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as CampPaymentMethod)}
                      className="h-8 rounded-md border border-input bg-white px-2 text-xs"
                    >
                      <option value="upi">UPI (Bank QR)</option>
                      <option value="bank_transfer">Bank Transfer (IMPS/NEFT)</option>
                      <option value="cash">Cash</option>
                      <option value="card">Card</option>
                      <option value="netbanking">Net Banking</option>
                    </select>
                    <Input
                      type="number"
                      min={0}
                      value={paidAmount}
                      onChange={(e) => setPaidAmount(e.target.value)}
                      placeholder={String(registration.totalAmount)}
                      className="h-8 bg-white font-mono text-xs"
                    />
                    <Input
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      placeholder="UTR / Bank Ref"
                      className="h-8 bg-white font-mono text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Input
                      value={payerName}
                      onChange={(e) => setPayerName(e.target.value)}
                      placeholder="Payer Name (as on bank/UPI alert)"
                      className="h-8 bg-white text-xs"
                    />
                    <label className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/80 px-2.5 py-1.5 text-[11px] font-medium text-emerald-950">
                      <input
                        type="checkbox"
                        checked={bankVerified}
                        onChange={(e) => setBankVerified(e.target.checked)}
                      />
                      Confirmed received in Nivar Bank ✓
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyStep !== null}
                      className="h-8 bg-[#014C5E] text-[11px] text-white hover:bg-[#013A48]"
                      onClick={() =>
                        void runAction("desk-pay", async () => {
                          await api.patch(`/admin/camps/${campId}/registrations/${registration.id}/pricing`, {
                            payment: {
                              method: payMethod,
                              paidAmount: Number(paidAmount) || 0,
                              bankReferenceUtr: payRef || undefined,
                              paymentPayerName: payerName || undefined,
                              bankReceivedVerified: bankVerified,
                            },
                          });
                          toast.success(
                            `Payment saved (₹${Number(paidAmount) || 0} via ${CAMP_PAYMENT_METHOD_LABELS[payMethod]}${bankVerified ? " · Bank Verified ✓" : ""})`,
                          );
                        })
                      }
                    >
                      Save Desk Payment &amp; Bank Status
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* STEP 1: Verify & Check-In */}
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[#013A48]">
                <UserCheck className="size-4 text-[#0B6E75]" />
                1. Verify & Check-In
              </h3>
              {registration.actualCheckinAt && (
                <span className="text-[11px] font-medium text-success">
                  Checked in {new Date(registration.actualCheckinAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
            </div>

            {isEarlyNow && (
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
                <Clock className="mt-0.5 size-4 shrink-0" />
                <div>
                  <span className="font-semibold">Early / Off-Slot Arrival:</span> Booked for{" "}
                  <strong>{registration.bookedSlot?.label}</strong>. Slots are for queue management — check them in now with 1 click!
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              {canCheckIn && (registration.status === "confirmed" || registration.status === "no_show") && (
                <Button
                  type="button"
                  size="sm"
                  disabled={busyStep !== null}
                  className="bg-[#014C5E] text-white hover:bg-[#013A48]"
                  onClick={() =>
                    void runAction("checkin", async () => {
                      await api.post(`/admin/camps/${campId}/registrations/${registration.id}/check-in`, {
                        earlyArrivalOverride: isEarlyNow,
                      });
                      toast.success(`Checked in ${registration.patientName}`);
                    })
                  }
                >
                  {busyStep === "checkin" && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                  {isEarlyNow ? "Check In Early (1-Click Override)" : "Verify & Check In"}
                </Button>
              )}

              {canCheckIn && registration.status === "confirmed" && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyStep !== null}
                    onClick={() =>
                      void runAction("rem", async () => {
                        await api.post(`/admin/camps/${campId}/registrations/${registration.id}/notify`, {
                          action: "slot_reminder",
                        });
                        toast.success("Slot reminder sent via WhatsApp & Email");
                      })
                    }
                  >
                    <Bell className="mr-1 size-3.5" />
                    Send Reminder
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyStep !== null}
                    onClick={() =>
                      void runAction("nudge", async () => {
                        await api.post(`/admin/camps/${campId}/registrations/${registration.id}/notify`, {
                          action: "noshow_nudge",
                        });
                        toast.success("Gentle no-show nudge sent on WhatsApp");
                      })
                    }
                  >
                    No-Show Nudge
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10"
                    disabled={busyStep !== null}
                    onClick={() =>
                      void runAction("noshow", async () => {
                        await api.post(`/admin/camps/${campId}/registrations/${registration.id}/notify`, {
                          action: "mark_no_show",
                        });
                        toast.info("Marked No-Show & released Free CBC + slot quota");
                      })
                    }
                  >
                    <XCircle className="mr-1 size-3.5" />
                    Mark No-Show
                  </Button>
                </>
              )}
            </div>
          </section>

          {/* STEP 2: 5-Parameter Free Basic Vitals (BP, SpO2, Instant Sugar, Weight, Height + BMI) */}
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[#013A48]">
                <Activity className="size-4 text-[#1E9563]" />
                2. Free 5-Parameter Vitals (All Residents)
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                <ShieldCheck className="size-3" />
                Single-Use Sterile Lancet
              </span>
            </div>

            {registration.isVitalsOnly && (
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-[#0B6E75]/35 bg-teal-50/70 p-2.5 text-xs text-[#013A48]">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#0B6E75]" />
                <div>
                  <strong>Vitals-Only Resident:</strong> No blood sample required. Record BP, SpO₂, Instant Sugar, Weight &amp; Height below and tap <strong>Save Vitals &amp; Complete Visit</strong> in 1 click.
                </div>
              </div>
            )}

            {liveRedFlagPreview.length > 0 && (
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-danger bg-danger-bg p-2.5 text-xs font-medium text-danger">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div>STAT Red Flag Detected: {liveRedFlagPreview.join(" · ")} — Escalate to Camp Doctor immediately!</div>
              </div>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              <div>
                <Label className="text-[11px]">SpO₂ (%)</Label>
                <Input type="number" min={50} max={100} value={spo2} onChange={(e) => setSpo2(e.target.value)} placeholder="%" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">Weight (kg)</Label>
                <Input type="number" step="0.1" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} placeholder="kg" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">Height (cm)</Label>
                <Input type="number" step="0.5" min={40} max={250} value={heightCm} onChange={(e) => setHeightCm(e.target.value)} placeholder="cm" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">BP Systolic</Label>
                <Input type="number" value={bpSys} onChange={(e) => setBpSys(e.target.value)} placeholder="mmHg" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">BP Diastolic</Label>
                <Input type="number" value={bpDia} onChange={(e) => setBpDia(e.target.value)} placeholder="mmHg" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">Instant Sugar (mg/dL)</Label>
                <Input type="number" value={sugar} onChange={(e) => setSugar(e.target.value)} placeholder="mg/dL" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">BP Reading #2 Sys (opt)</Label>
                <Input type="number" value={bpSys2} onChange={(e) => setBpSys2(e.target.value)} placeholder="Optional" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">BP Reading #2 Dia (opt)</Label>
                <Input type="number" value={bpDia2} onChange={(e) => setBpDia2(e.target.value)} placeholder="Optional" className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[11px]">Pulse (bpm, opt)</Label>
                <Input type="number" value={pulse} onChange={(e) => setPulse(e.target.value)} placeholder="bpm" className="mt-1 h-8 text-xs" />
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">Sugar Type:</span>
                {(["fasting", "random", "pp"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setSugarType(t)}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-medium uppercase",
                      sugarType === t ? "border-[#014C5E] bg-[#014C5E] text-white" : "border-border bg-background text-muted-foreground",
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {liveBmi ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums",
                    BMI_BADGE_CLASS[liveBmi.bucket],
                  )}
                >
                  BMI {liveBmi.bmi} · {liveBmi.label} (South Asian)
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground">Enter Weight &amp; Height for Auto BMI</span>
              )}
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <Label className="text-[11px]">Temp (°F, opt)</Label>
                <Input type="number" step="0.1" value={tempF} onChange={(e) => setTempF(e.target.value)} placeholder="°F" className="mt-1 h-8 text-xs" />
              </div>
              <div className="sm:col-span-2">
                <Label className="text-[11px]">Nurse Vitals Notes (optional)</Label>
                <Input value={nurseNotes} onChange={(e) => setNurseNotes(e.target.value)} placeholder="Optional" className="mt-1 h-8 text-xs" />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busyStep !== null}
                className="bg-[#0B6E75] text-white hover:bg-[#014C5E]"
                onClick={() =>
                  void runAction("vitals", async () => {
                    await api.put(`/admin/camps/${campId}/registrations/${registration.id}/vitals`, buildVitalsPayload(false));
                    toast.success("Free 5-parameter vitals saved to resident pass");
                  })
                }
              >
                {busyStep === "vitals" && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                Save Free Vitals
              </Button>

              {canModifyItems && (
                <Button
                  type="button"
                  size="sm"
                  variant={registration.isVitalsOnly ? "default" : "outline"}
                  disabled={busyStep !== null}
                  className={cn(
                    registration.isVitalsOnly
                      ? "bg-[#1E9563] text-white hover:bg-[#167a50]"
                      : "border-[#1E9563]/50 text-[#1E9563] hover:bg-emerald-50",
                  )}
                  onClick={() =>
                    void runAction("vitals-complete", async () => {
                      await api.put(
                        `/admin/camps/${campId}/registrations/${registration.id}/vitals`,
                        buildVitalsPayload(true),
                      );
                      toast.success("Vitals saved & vitals-only visit marked complete!");
                    })
                  }
                >
                  {busyStep === "vitals-complete" && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                  Save Vitals &amp; Complete Visit
                </Button>
              )}
            </div>
          </section>

          {/* STEP 3: Pre-Test Doctor Consult & Subsidized Add-Ons */}
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-[#013A48]">
                <Stethoscope className="size-4 text-indigo-600" />
                3. Pre-Test Doctor Consult & Add-On Tests
              </h3>
              {registration.wantsPreTestDoctorConsult && (
                <span className="rounded bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                  Requested by Resident
                </span>
              )}
            </div>

            {canConsult ? (
              <div className="mt-3 space-y-3">
                <div>
                  <Label className="text-[11px]">Chief Complaints / History</Label>
                  <Input
                    value={chiefComplaints}
                    onChange={(e) => setChiefComplaints(e.target.value)}
                    placeholder="Symptoms or history (optional)"
                    className="mt-1 h-8 text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Patient-Safe Doctor Advice Summary</Label>
                  <Textarea
                    rows={2}
                    value={clinicalSummary}
                    onChange={(e) => setClinicalSummary(e.target.value)}
                    placeholder="Guidance shown on resident pass (never include internal lab names)"
                    className="mt-1 text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Fasting / Prep Guidance</Label>
                  <Input
                    value={fastingGuidance}
                    onChange={(e) => setFastingGuidance(e.target.value)}
                    placeholder="Note for the lab (optional)"
                    className="mt-1 h-8 text-xs"
                  />
                </div>

                {paidCatalog.length > 0 && (
                  <div>
                    <Label className="text-[11px]">
                      1-Click Add Recommended Subsidized Tests before Blood Draw (+₹{addonTotal})
                    </Label>
                    <div className="mt-1 grid max-h-36 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-border p-2 sm:grid-cols-2">
                      {paidCatalog.map((item) => {
                        const picked = addonIds.includes(item.id);
                        const coveredBy = item.itemType === "subsidized_test" ? doctorAddonOverlaps[item.code] : undefined;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={Boolean(coveredBy)}
                            onClick={() => toggleWithOverlapGuard(setAddonIds, item)}
                            className={cn(
                              "flex items-center justify-between rounded-md border px-2 py-1 text-left text-[11px] transition-colors",
                              coveredBy
                                ? "cursor-not-allowed border-emerald-200 bg-emerald-50/70 text-emerald-800"
                                : picked
                                  ? "border-indigo-500 bg-indigo-50 font-semibold text-indigo-900"
                                  : "border-border hover:bg-muted/40",
                            )}
                          >
                            <span className="flex items-center gap-1 truncate">
                              <Plus className="size-3 shrink-0" />
                              <span className="truncate">
                                {item.name}
                                {coveredBy && <span className="ml-1 text-[10px] font-normal">(In {coveredBy})</span>}
                              </span>
                            </span>
                            <span className="ml-1 shrink-0 font-mono">{coveredBy ? "Included" : `₹${item.campPrice}`}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {registration.totalAmount + addonTotal > 0 && (
                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
                    <div>
                      <Label className="text-[10px]">Payment Method</Label>
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as CampPaymentMethod)}
                        className="mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="upi">UPI (Bank QR)</option>
                        <option value="bank_transfer">Bank Transfer (IMPS/NEFT)</option>
                        <option value="cash">Cash</option>
                        <option value="card">Card</option>
                        <option value="netbanking">Net Banking</option>
                      </select>
                    </div>
                    <div>
                      <Label className="text-[10px]">Collected (₹)</Label>
                      <Input
                        type="number"
                        value={paidAmount}
                        onChange={(e) => setPaidAmount(e.target.value)}
                        placeholder={String(registration.totalAmount + addonTotal)}
                        className="mt-1 h-8 text-xs"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px]">UPI Ref (opt)</Label>
                      <Input
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="UTR / Ref"
                        className="mt-1 h-8 text-xs"
                      />
                    </div>
                  </div>
                )}

                <Button
                  type="button"
                  size="sm"
                  disabled={busyStep !== null}
                  className="bg-indigo-700 text-white hover:bg-indigo-800"
                  onClick={() =>
                    void runAction("consult", async () => {
                      const expectedTotal = registration.totalAmount + addonTotal;
                      await api.put(`/admin/camps/${campId}/registrations/${registration.id}/consult`, {
                        chiefComplaints,
                        clinicalSummary,
                        fastingGuidanceNote: fastingGuidance,
                        addCatalogItemIds: addonIds,
                        ...(expectedTotal > 0 && Number(paidAmount) > 0
                          ? {
                              payment: {
                                method: payMethod,
                                paidAmount: Number(paidAmount),
                                paymentReference: payRef || undefined,
                              },
                            }
                          : {}),
                      });
                      toast.success("Doctor consultation saved & pass updated");
                    })
                  }
                >
                  {busyStep === "consult" && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                  Complete Doctor Consult
                </Button>
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                {registration.consultation
                  ? `Consulted by ${registration.consultation.doctorName}: ${registration.consultation.clinicalSummary || "Cleared for draw."}`
                  : "Doctor consultation notes are recorded by the camp doctor or admin."}
              </p>
            )}
          </section>

          {/* STEP 4: Blood Draw Successful */}
          {canBloodDraw && (
            <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
                <Droplets className="size-4 text-emerald-700" />
                4. Sample Collection & Blood Draw
              </h3>
              <p className="mt-1 text-xs text-emerald-800/80">
                Marks Blood Draw Successful, creates the sample barcode for 2-hour lab pickup, and notifies the resident via WhatsApp & Email.
              </p>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-[11px]">Tube Barcode / Vial ID *</Label>
                  <Input
                    value={tubeId}
                    onChange={(e) => setTubeId(e.target.value)}
                    placeholder="Tube ID"
                    className="mt-1 h-9 bg-white font-mono text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Vial Types Collected</Label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {["EDTA", "SST", "Fluoride"].map((t) => {
                      const active = tubeTypes.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() =>
                            setTubeTypes((prev) => (active ? prev.filter((x) => x !== t) : [...prev, t]))
                          }
                          className={cn(
                            "rounded-md border px-2 py-1 text-[11px] font-semibold",
                            active
                              ? "border-emerald-700 bg-emerald-700 text-white"
                              : "border-border bg-white text-muted-foreground",
                          )}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {registration.balanceDue > 0 && registration.paymentStatus !== "paid" && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <IndianRupee className="size-4 shrink-0" />
                  <span>
                    Pay at Camp Desk · Collect ₹{registration.balanceDue} ({payMethod.toUpperCase()}):
                  </span>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as CampPaymentMethod)}
                    className="ml-auto h-7 rounded border border-amber-400 bg-white px-2 text-xs"
                  >
                    <option value="upi">UPI (Bank QR)</option>
                    <option value="bank_transfer">Bank Transfer (IMPS/NEFT)</option>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                  </select>
                </div>
              )}

              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busyStep !== null}
                  className="bg-[#1E9563] text-white hover:bg-[#167a50]"
                  onClick={() =>
                    void runAction("draw", async () => {
                      await api.post(`/admin/camps/${campId}/registrations/${registration.id}/blood-draw`, {
                        mode: "blood_draw",
                        tubeId,
                        tubeTypes,
                        ...(registration.balanceDue > 0 && registration.paymentStatus !== "paid"
                          ? {
                              payment: {
                                method: payMethod,
                                paidAmount: registration.totalAmount,
                              },
                            }
                          : {}),
                      });
                      toast.success(`Blood draw recorded (${tubeId})`, {
                        description: "Resident notified on WhatsApp, Email & Nivar App!",
                      });
                    })
                  }
                >
                  {busyStep === "draw" && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                  Mark Blood Draw Successful
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyStep !== null}
                  onClick={() =>
                    void runAction("vitals_complete", async () => {
                      await api.post(`/admin/camps/${campId}/registrations/${registration.id}/blood-draw`, {
                        mode: "vitals_only_complete",
                      });
                      toast.success("Vitals-only screening marked complete");
                    })
                  }
                >
                  Complete Vitals-Only Visit
                </Button>
              </div>
            </section>
          )}

          {/* ADMIN: consulting doctor (tap a doctor to assign; saves at once) */}
          {role === "admin" && registration.status !== "cancelled" && (
            <section className="rounded-xl border border-indigo-200 bg-indigo-50/35 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-indigo-950">
                  <Stethoscope className="size-4 text-indigo-700" />
                  Consulting doctor
                </h3>
                {(registration.prescriptions?.length ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                    <FileText className="size-3" />
                    {registration.prescriptions!.length} Rx signed
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-indigo-950/70">Tap a doctor to assign. It saves straight away.</p>

              <div className="mt-3">
                <DoctorChoiceList
                  name="Consulting doctor"
                  doctors={doctors}
                  load={doctorLoad}
                  selectedId={assignedDocId}
                  busyId={assigningDocId}
                  onSelect={(d) => {
                    if (d.id === assignedDocId) return;
                    const prev = assignedDocId;
                    setAssignedDocId(d.id);
                    setAssigningDocId(d.id);
                    void saveDoctorAssignment(campId, registration.id, d.id)
                      .then(() => {
                        toast.success(`${registration.patientName} → ${d.name}`);
                        onMutated();
                      })
                      .catch((err) => {
                        setAssignedDocId(prev);
                        toast.error("Could not assign doctor", { description: errorMessage(err) });
                      })
                      .finally(() => setAssigningDocId(null));
                  }}
                />
              </div>

              {assignedDocId && (
                <button
                  type="button"
                  disabled={assigningDocId !== null}
                  onClick={() => {
                    const prev = assignedDocId;
                    setAssignedDocId(null);
                    setAssigningDocId("none");
                    void saveDoctorAssignment(campId, registration.id, null)
                      .then(() => {
                        toast.success("Doctor removed");
                        onMutated();
                      })
                      .catch((err) => {
                        setAssignedDocId(prev);
                        toast.error("Could not remove doctor", { description: errorMessage(err) });
                      })
                      .finally(() => setAssigningDocId(null));
                  }}
                  className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-white hover:text-foreground focus-ring"
                >
                  <X className="size-3.5" aria-hidden />
                  Remove doctor
                </button>
              )}
            </section>
          )}

          {/* ADMIN: Separate 12-Lead ECG Upload (for ALL camp users) */}
          {role === "admin" && registration.status !== "cancelled" && (
            <section className="rounded-xl border border-rose-200 bg-rose-50/35 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-rose-950">
                  <HeartPulse className="size-4 text-rose-600" />
                  12-Lead Smart ECG Upload (Separate from Lab PDF)
                </h3>
                {registration.latestEcg && (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                    v{registration.latestEcg.version} Uploaded
                  </span>
                )}
              </div>

              {registration.latestEcg && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200/70 bg-white px-3 py-2 text-xs">
                  <div>
                    <div className="font-semibold text-foreground">{registration.latestEcg.displayFilename}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {registration.latestEcg.heartRateBpm ? `HR ${registration.latestEcg.heartRateBpm} bpm · ` : ""}
                      {registration.latestEcg.rhythmNote || `${(registration.latestEcg.sizeBytes / 1024).toFixed(0)} KB`}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busyStep !== null}
                    className="h-7 text-xs text-danger hover:bg-danger-bg hover:text-danger"
                    onClick={() =>
                      void runAction("delete-ecg", async () => {
                        await api.del(`/admin/camps/${campId}/registrations/${registration.id}/ecg`);
                        toast.success("ECG upload removed");
                      })
                    }
                  >
                    <Trash2 className="mr-1 size-3" />
                    Remove
                  </Button>
                </div>
              )}

              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <Label className="text-[11px]">ECG File (PDF, PNG, JPG, or WebP)</Label>
                  <Input
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp"
                    onChange={(e) => setEcgFile(e.target.files?.[0] ?? null)}
                    className="mt-1 h-9 bg-white text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Heart Rate (bpm)</Label>
                  <Input
                    type="number"
                    min={25}
                    max={260}
                    value={ecgHr}
                    onChange={(e) => setEcgHr(e.target.value)}
                    placeholder="bpm"
                    className="mt-1 h-8 bg-white text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label className="text-[11px]">Rhythm Note (optional)</Label>
                  <Input
                    value={ecgRhythm}
                    onChange={(e) => setEcgRhythm(e.target.value)}
                    placeholder="ECG impression"
                    className="mt-1 h-8 bg-white text-xs"
                  />
                </div>
              </div>

              <WhatsAppPdfToggle
                checked={ecgPdfToWhatsApp}
                onChange={setEcgPdfToWhatsApp}
                phone={registration.phone}
                whatsappOptIn={registration.whatsappOptIn}
                what="ECG"
                className="mt-3"
              />

              <div className="mt-3 flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busyStep !== null || !ecgFile}
                  className="h-8 gap-1.5 bg-[#014C5E] text-xs text-white hover:bg-[#013A48]"
                  onClick={() =>
                    void runAction("upload-ecg", async () => {
                      if (!ecgFile) return;
                      const form = new FormData();
                      form.append("file", ecgFile);
                      if (ecgHr.trim()) form.append("heartRateBpm", ecgHr.trim());
                      if (ecgRhythm.trim()) form.append("rhythmNote", ecgRhythm.trim());
                      if (!ecgPdfToWhatsApp) form.append("sendWhatsAppPdf", "false");
                      let token: string | null = tokenStore.get();
                      try {
                        const { data } = await getSupabase().auth.getSession();
                        token = data.session?.access_token ?? token;
                      } catch {
                        // fallback to tokenStore
                      }
                      const res = await fetch(
                        `${API_BASE}/admin/camps/${campId}/registrations/${registration.id}/ecg`,
                        {
                          method: "POST",
                          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                          body: form,
                        },
                      );
                      const payload = (await res.json().catch(() => ({}))) as {
                        error?: { message?: string; code?: string };
                        whatsappDelivery?: ReportWhatsAppDelivery;
                      };
                      if (!res.ok) {
                        throw new ApiError(
                          res.status,
                          payload?.error?.message || `ECG upload failed (${res.status})`,
                          payload?.error?.code,
                        );
                      }
                      setEcgFile(null);
                      setEcgPdfToWhatsApp(true);
                      const ecgToast = payload.whatsappDelivery?.channel === "none" ? toast.warning : toast.success;
                      ecgToast("12-Lead ECG uploaded & shared with Doctor & Resident", {
                        description: describeReportWhatsApp(payload.whatsappDelivery, registration.phone) || undefined,
                      });
                    })
                  }
                >
                  {busyStep === "upload-ecg" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Upload className="size-3.5" />
                  )}
                  {registration.latestEcg ? "Upload Revised ECG" : "Upload ECG File"}
                </Button>
              </div>
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
