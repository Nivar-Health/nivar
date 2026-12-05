"use client";

import { useCallback, useEffect, useState } from "react";
import { Calendar, Clock, IndianRupee, Loader2, Pencil, Plus, RefreshCw, Save, Settings2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ErrorState, Panel, TableSkeleton } from "@/app/(product)/admin/_components/admin-ui";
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
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import type {
  AdminCampCatalogItemDto,
  CampCatalogItemType,
  CampFreeCbcMode,
  CampPricingStatus,
  CampPublicDto,
  CampSlotDto,
  CampStatus,
} from "@/lib/camp-types";
import { cn } from "@/lib/utils";

interface ConfigResponse {
  camp: CampPublicDto;
  societyMeta: {
    totalUnits: number | null;
    rwaContactName: string | null;
    rwaContactPhone: string | null;
    internalNotes: string;
  };
  catalog: AdminCampCatalogItemDto[];
  slots: CampSlotDto[];
}

interface CatalogDraft {
  id?: string;
  code: string;
  itemType: CampCatalogItemType;
  name: string;
  subtitle: string;
  description: string;
  includedTests: string[];
  campPrice: number;
  mrpPrice: number;
  requiresFasting: boolean;
  fastingHours: number | null;
  isFree: boolean;
  isFeatured: boolean;
  badgeText: string | null;
  isActive: boolean;
  sortOrder: number;
  qxlTestCode: string;
  qxlTestName: string;
  partnerCostPrice: number;
  sampleTubeTypes: string;
  internalNotes: string;
}

export function CampConfigTab({
  campId,
  onConfigSaved,
}: {
  campId: string;
  onConfigSaved?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingCamp, setSavingCamp] = useState(false);
  const [savingCatalog, setSavingCatalog] = useState(false);
  const [generatingSlots, setGeneratingSlots] = useState(false);

  // Camp & Society state
  const [title, setTitle] = useState("");
  const [venue, setVenue] = useState("");
  const [campDate, setCampDate] = useState("");
  const [dateTbd, setDateTbd] = useState(false);
  const [startTime, setStartTime] = useState("07:00");
  const [endTime, setEndTime] = useState("17:00");
  const [freeCbcQuota, setFreeCbcQuota] = useState("100");
  const [freeCbcMode, setFreeCbcMode] = useState<CampFreeCbcMode>("capped_fcfs");
  const [defaultSlotCapacity, setDefaultSlotCapacity] = useState("5");
  const [pricingStatus, setPricingStatus] = useState<CampPricingStatus>("provisional");
  const [pricingBannerNote, setPricingBannerNote] = useState("");
  const [status, setStatus] = useState<CampStatus>("open");
  const [towersCsv, setTowersCsv] = useState("");
  const [totalUnits, setTotalUnits] = useState("");
  const [rwaContactName, setRwaContactName] = useState("");
  const [rwaContactPhone, setRwaContactPhone] = useState("");
  const [defaultMeetUrl, setDefaultMeetUrl] = useState("");
  const [defaultDoctorId, setDefaultDoctorId] = useState("");
  const [doctors, setDoctors] = useState<Array<{ id: string; name: string; specialization?: string | null; isActive?: boolean }>>([]);

  // Catalog & Slots state
  const [catalogDrafts, setCatalogDrafts] = useState<CatalogDraft[]>([]);
  const [slots, setSlots] = useState<CampSlotDto[]>([]);
  const [editorMode, setEditorMode] = useState<"closed" | "add" | "edit">("closed");
  const [editingItem, setEditingItem] = useState<CatalogDraft | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogDraft | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  const hydrate = useCallback((res: ConfigResponse) => {
    setTitle(res.camp.title);
    setVenue(res.camp.venue);
    setCampDate(res.camp.campDate);
    setDateTbd(res.camp.dateTbd);
    setStartTime(res.camp.startTime.slice(0, 5));
    setEndTime(res.camp.endTime.slice(0, 5));
    setFreeCbcQuota(String(res.camp.freeCbcQuota));
    setFreeCbcMode(res.camp.freeCbcMode ?? "capped_fcfs");
    setDefaultSlotCapacity(String(res.camp.defaultSlotCapacity));
    setPricingStatus(res.camp.pricingStatus);
    setPricingBannerNote(res.camp.pricingBannerNote);
    setStatus(res.camp.status);
    setTowersCsv(res.camp.society.towers.join(", "));
    setTotalUnits(res.societyMeta.totalUnits != null ? String(res.societyMeta.totalUnits) : "");
    setRwaContactName(res.societyMeta.rwaContactName ?? "");
    setRwaContactPhone(res.societyMeta.rwaContactPhone ?? "");
    setDefaultMeetUrl(res.camp.defaultMeetUrl ?? "");
    setDefaultDoctorId(res.camp.defaultDoctorId ?? "");

    setCatalogDrafts(
      res.catalog.map((c) => ({
        id: c.id,
        code: c.code,
        itemType: c.itemType,
        name: c.name,
        subtitle: c.subtitle,
        description: c.description,
        includedTests: c.includedTests,
        campPrice: c.campPrice,
        mrpPrice: c.mrpPrice,
        requiresFasting: c.requiresFasting,
        fastingHours: c.fastingHours,
        isFree: c.isFree,
        isFeatured: c.isFeatured,
        badgeText: c.badgeText,
        isActive: c.isActive,
        sortOrder: c.sortOrder,
        qxlTestCode: c.labMapping?.qxlTestCode ?? "",
        qxlTestName: c.labMapping?.qxlTestName ?? c.name,
        partnerCostPrice: c.labMapping?.partnerCostPrice ?? 0,
        sampleTubeTypes: (c.labMapping?.sampleTubeTypes ?? []).join(", "),
        internalNotes: c.labMapping?.internalNotes ?? "",
      })),
    );
    setSlots(res.slots);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<ConfigResponse>(`/admin/camps/${campId}/config`);
      hydrate(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [campId, hydrate]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  useEffect(() => {
    api
      .get<{ staff: Array<{ id: string; name: string; specialization?: string | null; isActive?: boolean }> }>(
        "/admin/staff?role=doctor",
      )
      .then((res) => setDoctors((res.staff ?? []).filter((d) => d.isActive !== false)))
      .catch(() => {});
  }, []);

  const handleSaveCampMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCamp(true);
    try {
      const res = await api.patch<ConfigResponse>(`/admin/camps/${campId}/config`, {
        camp: {
          title,
          venue,
          campDate,
          dateTbd,
          startTime,
          endTime,
          freeCbcQuota: Number(freeCbcQuota),
          freeCbcMode,
          defaultSlotCapacity: Number(defaultSlotCapacity),
          pricingStatus,
          pricingBannerNote,
          status,
          defaultMeetUrl: defaultMeetUrl.trim() || null,
          defaultDoctorId: defaultDoctorId || null,
        },
        society: {
          towers: towersCsv
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          totalUnits: totalUnits ? Number(totalUnits) : null,
          rwaContactName: rwaContactName || null,
          rwaContactPhone: rwaContactPhone || null,
        },
      });
      hydrate(res);
      toast.success("Camp & society settings updated");
      onConfigSaved?.();
    } catch (err) {
      toast.error("Could not save camp settings", { description: errorMessage(err) });
    } finally {
      setSavingCamp(false);
    }
  };

  const handleSaveCatalog = async () => {
    setSavingCatalog(true);
    try {
      const res = await api.patch<ConfigResponse>(`/admin/camps/${campId}/config`, {
        upsertCatalogItems: catalogDrafts.map((d) => ({
          id: d.id,
          code: d.code,
          itemType: d.itemType,
          name: d.name,
          subtitle: d.subtitle,
          description: d.description,
          includedTests: d.includedTests,
          campPrice: d.isFree ? 0 : d.campPrice,
          mrpPrice: d.mrpPrice,
          requiresFasting: d.requiresFasting,
          fastingHours: d.fastingHours,
          isFree: d.isFree,
          isFeatured: d.isFeatured,
          badgeText: d.badgeText,
          isActive: d.isActive,
          sortOrder: d.sortOrder,
          labMapping:
            d.itemType !== "free_vital"
              ? {
                  qxlTestCode: d.qxlTestCode,
                  qxlTestName: d.qxlTestName || d.name,
                  partnerCostPrice: d.partnerCostPrice,
                  sampleTubeTypes: d.sampleTubeTypes
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                  internalNotes: d.internalNotes,
                }
              : undefined,
        })),
      });
      hydrate(res);
      toast.success("Pricing card & QXL lab mappings saved!");
      onConfigSaved?.();
    } catch (err) {
      toast.error("Could not save pricing card", { description: errorMessage(err) });
    } finally {
      setSavingCatalog(false);
    }
  };

  const handleSaveSingleCatalogItem = async (draft: CatalogDraft) => {
    setSavingCatalog(true);
    try {
      const isFree = draft.isFree || draft.itemType === "free_vital" || draft.itemType === "free_lab";
      const res = await api.patch<ConfigResponse>(`/admin/camps/${campId}/config`, {
        upsertCatalogItems: [
          {
            ...(draft.id ? { id: draft.id } : {}),
            ...(draft.code.trim() ? { code: draft.code.trim().toUpperCase() } : {}),
            itemType: draft.itemType,
            name: draft.name.trim(),
            subtitle: draft.subtitle.trim(),
            description: draft.description.trim(),
            includedTests: draft.includedTests,
            campPrice: isFree ? 0 : draft.campPrice,
            mrpPrice: draft.mrpPrice,
            requiresFasting: draft.requiresFasting,
            fastingHours: draft.requiresFasting ? (draft.fastingHours ?? 10) : null,
            isFree,
            isFeatured: draft.isFeatured,
            badgeText: draft.badgeText?.trim() || null,
            isActive: draft.isActive,
            sortOrder: draft.sortOrder,
            labMapping:
              draft.itemType !== "free_vital"
                ? {
                    qxlTestCode: draft.qxlTestCode.trim(),
                    qxlTestName: draft.qxlTestName.trim() || draft.name.trim(),
                    partnerCostPrice: draft.partnerCostPrice,
                    sampleTubeTypes: draft.sampleTubeTypes
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                    internalNotes: draft.internalNotes.trim(),
                  }
                : undefined,
          },
        ],
      });
      hydrate(res);
      setEditorMode("closed");
      setEditingItem(null);
      toast.success(draft.id ? `Updated "${draft.name}"` : `Added "${draft.name}" to pricing card`);
      onConfigSaved?.();
    } catch (err) {
      toast.error("Could not save catalog item", { description: errorMessage(err) });
    } finally {
      setSavingCatalog(false);
    }
  };

  const handleConfirmDeleteCatalogItem = async () => {
    if (!deleteTarget?.id) return;
    setDeletingItem(true);
    try {
      const res = await api.del<ConfigResponse & { deleted?: boolean; archived?: boolean; reason?: string }>(
        `/admin/camps/${campId}/config?catalogItemId=${encodeURIComponent(deleteTarget.id)}`,
      );
      hydrate(res);
      if (res.archived) {
        toast.info(`Archived "${deleteTarget.name}"`, {
          description: res.reason || "Referenced by existing bookings — hidden from new bookings.",
        });
      } else {
        toast.success(`Deleted "${deleteTarget.name}"`);
      }
      setDeleteTarget(null);
      onConfigSaved?.();
    } catch (err) {
      toast.error("Could not delete catalog item", { description: errorMessage(err) });
    } finally {
      setDeletingItem(false);
    }
  };

  const handleDeleteSlot = async (slot: CampSlotDto) => {
    try {
      const res = await api.del<ConfigResponse>(
        `/admin/camps/${campId}/config?slotId=${encodeURIComponent(slot.id)}`,
      );
      hydrate(res);
      toast.success(`Deleted empty slot ${slot.label}`);
      onConfigSaved?.();
    } catch (err) {
      toast.error("Could not delete slot", { description: errorMessage(err) });
    }
  };

  const handleUpdateSlot = async (slot: CampSlotDto, patch: { capacity?: number; isActive?: boolean }) => {
    try {
      const res = await api.patch<ConfigResponse>(`/admin/camps/${campId}/config`, {
        updateSlots: [{ id: slot.id, ...patch }],
      });
      hydrate(res);
      toast.success(`Updated slot ${slot.label}`);
    } catch (err) {
      toast.error("Could not update slot", { description: errorMessage(err) });
    }
  };

  const handleGenerateSlots = async () => {
    setGeneratingSlots(true);
    try {
      const res = await api.patch<ConfigResponse & { generatedSlotsCount?: number }>(
        `/admin/camps/${campId}/config`,
        {
          generateSlots: {
            slotDate: campDate,
            startTime,
            endTime,
            intervalMinutes: 30,
            capacity: Number(defaultSlotCapacity) || 5,
          },
        },
      );
      hydrate(res);
      toast.success(`Generated ${res.generatedSlotsCount ?? 0} new 30-min slot(s)`);
    } catch (err) {
      toast.error("Slot generation failed", { description: errorMessage(err) });
    } finally {
      setGeneratingSlots(false);
    }
  };

  if (loading) return <TableSkeleton rows={6} cols={4} />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;

  return (
    <div className="space-y-5">
      {/* Section 1: Camp Details, Schedule, Quota & Society RWA Info */}
      <Panel
        title="Camp Settings, Schedule & Quota"
        description="DB-driven configuration for Salarpuria Sanctity (or any society camp). Changes take effect immediately on the patient pre-registration page."
        icon={<Settings2 />}
        action={
          <Button type="button" size="sm" variant="ghost" onClick={() => void load()}>
            <RefreshCw className="size-3.5" />
          </Button>
        }
        bodyClassName="p-5"
      >
        <form onSubmit={(e) => void handleSaveCampMeta(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label className="text-xs">Camp Title</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 h-9 text-xs" />
            </div>
            <div>
              <Label className="text-xs">Venue</Label>
              <Input value={venue} onChange={(e) => setVenue(e.target.value)} className="mt-1 h-9 text-xs" />
            </div>
            <div>
              <Label className="text-xs">Camp Status</Label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as CampStatus)}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="draft">Draft (Hidden)</option>
                <option value="open">Open for Pre-Registration</option>
                <option value="live">Live (Camp Day)</option>
                <option value="paused">Paused</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div>
              <Label className="text-xs">Camp Date</Label>
              <div className="mt-1 flex items-center gap-2">
                <Input type="date" value={campDate} onChange={(e) => setCampDate(e.target.value)} className="h-9 text-xs" />
                <label className="flex shrink-0 items-center gap-1 text-xs">
                  <input type="checkbox" checked={dateTbd} onChange={(e) => setDateTbd(e.target.checked)} />
                  Date TBD
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Start (IST)</Label>
                <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="mt-1 h-9 text-xs" />
              </div>
              <div>
                <Label className="text-xs">End (IST)</Label>
                <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="mt-1 h-9 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Free CBC Mode</Label>
                <select
                  value={freeCbcMode}
                  onChange={(e) => setFreeCbcMode(e.target.value as CampFreeCbcMode)}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="capped_fcfs">Capped FCFS (First N)</option>
                  <option value="unlimited">Unlimited Free CBC</option>
                </select>
              </div>
              <div>
                <Label className="text-xs">Free CBC Cap</Label>
                <Input
                  type="number"
                  min={0}
                  value={freeCbcQuota}
                  disabled={freeCbcMode === "unlimited"}
                  onChange={(e) => setFreeCbcQuota(e.target.value)}
                  className="mt-1 h-9 text-xs"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Slot Cap (per 30 min)</Label>
              <Input type="number" min={1} max={50} value={defaultSlotCapacity} onChange={(e) => setDefaultSlotCapacity(e.target.value)} className="mt-1 h-9 text-xs" />
            </div>
            <div>
              <Label className="text-xs">Pricing Card Status</Label>
              <select
                value={pricingStatus}
                onChange={(e) => setPricingStatus(e.target.value as CampPricingStatus)}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="provisional">Provisional (Indicative Card)</option>
                <option value="finalized">Finalized Camp Pricing</option>
                <option value="coming_soon">Coming Soon</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <Label className="text-xs">Pricing Banner Note (shown to residents)</Label>
              <Input value={pricingBannerNote} onChange={(e) => setPricingBannerNote(e.target.value)} className="mt-1 h-9 text-xs" />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-border/70 pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <Label className="text-xs">Society Towers / Blocks (comma separated)</Label>
              <Input value={towersCsv} onChange={(e) => setTowersCsv(e.target.value)} placeholder="Tower A, Tower B, Tower C" className="mt-1 h-9 text-xs" />
            </div>
            <div>
              <Label className="text-xs">Total Flats (for Penetration %)</Label>
              <Input type="number" min={1} value={totalUnits} onChange={(e) => setTotalUnits(e.target.value)} placeholder="420" className="mt-1 h-9 text-xs" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">RWA Contact (Internal)</Label>
                <Input value={rwaContactName} onChange={(e) => setRwaContactName(e.target.value)} placeholder="Name" className="mt-1 h-9 text-xs" />
              </div>
              <div>
                <Label className="text-xs">RWA Phone</Label>
                <Input value={rwaContactPhone} onChange={(e) => setRwaContactPhone(e.target.value)} placeholder="Phone" className="mt-1 h-9 text-xs" />
              </div>
            </div>
          </div>

          {/* Live Google Meet Consultation & Default Doctor Assignment */}
          <div className="grid grid-cols-1 gap-3 border-t border-border/70 pt-4 sm:grid-cols-2">
            <div>
              <Label className="text-xs">Default Live Consult Google Meet URL</Label>
              <Input
                type="url"
                value={defaultMeetUrl}
                onChange={(e) => setDefaultMeetUrl(e.target.value)}
                placeholder="https://meet.google.com/abc-defg-hij"
                className="mt-1 h-9 text-xs"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Shown to assigned doctors and camp residents for live consultation unless overridden per patient.
              </p>
            </div>
            <div>
              <Label className="text-xs">Default Assigned Camp Doctor (Auto-Assign)</Label>
              <select
                value={defaultDoctorId}
                onChange={(e) => setDefaultDoctorId(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">None (Assign manually in Camp Desk)</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.specialization ? ` · ${d.specialization}` : ""}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-muted-foreground">
                New camp registrations automatically assign to this doctor for e-Rx &amp; vitals review.
              </p>
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={savingCamp} className="bg-[#014C5E] text-white hover:bg-[#013A48]">
              {savingCamp ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Save className="mr-1.5 size-3.5" />}
              Save Camp & Society Settings
            </Button>
          </div>
        </form>
      </Panel>

      {/* Section 2: Pricing Card & Internal QXL Mapping Full CRUD Editor */}
      <Panel
        title="Subsidized Pricing Card & Internal QXL Codes (Full CRUD)"
        description="Add, modify any field (price, MRP, included tests, fasting, badge, featured, QXL code/COGS), or delete/archive packages and individual tests. QXL columns are strictly hidden from patients."
        icon={<IndianRupee />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingItem(null);
                setEditorMode("add");
              }}
            >
              <Plus className="mr-1 size-3.5" />
              Add Package / Test
            </Button>
            <Button type="button" size="sm" disabled={savingCatalog} className="bg-[#014C5E] text-white hover:bg-[#013A48]" onClick={() => void handleSaveCatalog()}>
              {savingCatalog ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Save className="mr-1.5 size-3.5" />}
              Save Table Changes
            </Button>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground uppercase">
              <tr>
                <th className="px-3 py-2.5">Active</th>
                <th className="px-3 py-2.5">Code &amp; Type</th>
                <th className="px-3 py-2.5">Test / Package Name</th>
                <th className="px-3 py-2.5">Camp ₹</th>
                <th className="px-3 py-2.5">MRP ₹</th>
                <th className="px-3 py-2.5">Fasting</th>
                <th className="bg-amber-50/60 px-3 py-2.5">QXL Code (Internal)</th>
                <th className="bg-amber-50/60 px-3 py-2.5">QXL COGS ₹</th>
                <th className="px-3 py-2.5 text-right">Edit / Delete</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {catalogDrafts.map((item, idx) => {
                const isProtected = item.code === "FREE_VITALS" || item.code === "FREE_CBC";
                return (
                <tr key={item.id ?? item.code} className={cn(!item.isActive && "opacity-50")}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={item.isActive}
                      onChange={(e) =>
                        setCatalogDrafts((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, isActive: e.target.checked } : x)),
                        )
                      }
                    />
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-mono text-[11px] font-semibold">{item.code}</div>
                    <div className="text-[10px] text-muted-foreground">{item.itemType.replace("_", " ")}</div>
                    {item.badgeText && (
                      <div className="mt-0.5 inline-block rounded bg-[#E4EFF2] px-1.5 py-0.5 text-[9px] font-semibold text-[#014C5E]">
                        {item.badgeText}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      value={item.name}
                      onChange={(e) =>
                        setCatalogDrafts((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)),
                        )
                      }
                      className="h-8 min-w-44 text-xs"
                    />
                    {item.includedTests.length > 0 && (
                      <div className="mt-0.5 max-w-56 truncate text-[10px] text-muted-foreground">
                        {item.includedTests.join(" · ")}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      type="number"
                      min={0}
                      disabled={item.isFree}
                      value={item.campPrice}
                      onChange={(e) =>
                        setCatalogDrafts((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, campPrice: Number(e.target.value) } : x)),
                        )
                      }
                      className="h-8 w-20 font-mono text-xs"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      type="number"
                      min={0}
                      value={item.mrpPrice}
                      onChange={(e) =>
                        setCatalogDrafts((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, mrpPrice: Number(e.target.value) } : x)),
                        )
                      }
                      className="h-8 w-20 font-mono text-xs"
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={item.requiresFasting}
                      onChange={(e) =>
                        setCatalogDrafts((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, requiresFasting: e.target.checked } : x)),
                        )
                      }
                    />
                  </td>
                  <td className="bg-amber-50/40 px-3 py-2">
                    {item.itemType !== "free_vital" ? (
                      <Input
                        value={item.qxlTestCode}
                        onChange={(e) =>
                          setCatalogDrafts((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, qxlTestCode: e.target.value } : x)),
                          )
                        }
                        className="h-8 w-32 font-mono text-xs"
                      />
                    ) : (
                      <span className="text-[11px] text-muted-foreground">On-site</span>
                    )}
                  </td>
                  <td className="bg-amber-50/40 px-3 py-2">
                    {item.itemType !== "free_vital" ? (
                      <Input
                        type="number"
                        min={0}
                        value={item.partnerCostPrice}
                        onChange={(e) =>
                          setCatalogDrafts((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, partnerCostPrice: Number(e.target.value) } : x)),
                          )
                        }
                        className="h-8 w-20 font-mono text-xs"
                      />
                    ) : (
                      <span className="text-[11px] text-muted-foreground">₹0</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2 text-[11px]"
                        onClick={() => {
                          setEditingItem(item);
                          setEditorMode("edit");
                        }}
                      >
                        <Pencil className="size-3" />
                        Edit
                      </Button>
                      {isProtected ? (
                        <span className="px-1.5 text-[10px] text-muted-foreground">Core</span>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10"
                          title={`Delete or archive ${item.name}`}
                          onClick={() => setDeleteTarget(item)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Section 3: 30-Minute Slots Manager */}
      <Panel
        title={`30-Minute Queue Slots (${slots.length})`}
        description="Control slot capacity (default 5 per 30-min interval) or generate additional slots for new dates/hours."
        icon={<Clock />}
        action={
          <Button type="button" size="sm" variant="outline" disabled={generatingSlots} onClick={() => void handleGenerateSlots()}>
            {generatingSlots ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Calendar className="mr-1.5 size-3.5" />}
            Generate 30-Min Slots ({campDate})
          </Button>
        }
        bodyClassName="p-4"
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {slots.map((s) => (
            <div
              key={s.id}
              className={cn(
                "flex items-center justify-between rounded-xl border p-3 text-xs",
                !s.isActive ? "border-border bg-muted/40 opacity-60" : s.isFull ? "border-amber-300 bg-amber-50/50" : "border-border bg-card",
              )}
            >
              <div>
                <div className="font-semibold text-foreground">{s.label}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {s.slotDate} · <strong className="tabular-nums">{s.bookedCount}/{s.capacity}</strong> booked
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 p-0"
                  disabled={s.capacity <= s.bookedCount}
                  onClick={() => void handleUpdateSlot(s, { capacity: Math.max(s.bookedCount, s.capacity - 1) })}
                  title="Decrease capacity"
                >
                  -
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 p-0"
                  onClick={() => void handleUpdateSlot(s, { capacity: s.capacity + 1 })}
                  title="Increase capacity"
                >
                  +
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => void handleUpdateSlot(s, { isActive: !s.isActive })}
                >
                  {s.isActive ? "Pause" : "Open"}
                </Button>
                {s.bookedCount === 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10"
                    title="Delete empty slot"
                    onClick={() => void handleDeleteSlot(s)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* Add / Full-Edit Catalog Item Modal */}
      {editorMode !== "closed" && (
        <CatalogItemEditorDialog
          key={editingItem?.id ?? "new-catalog-item"}
          initial={editingItem}
          defaultSortOrder={catalogDrafts.length * 10 + 10}
          saving={savingCatalog}
          onClose={() => {
            setEditorMode("closed");
            setEditingItem(null);
          }}
          onSave={(draft) => void handleSaveSingleCatalogItem(draft)}
        />
      )}

      {/* Delete / Archive Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">
              Delete or Archive &ldquo;{deleteTarget?.name}&rdquo;?
            </DialogTitle>
            <DialogDescription className="text-xs">
              If no residents have booked this item yet, it will be permanently deleted. If existing camp bookings reference it, it will be safely archived (hidden from new registrations) so booking history stays intact.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletingItem}
              onClick={() => void handleConfirmDeleteCatalogItem()}
            >
              {deletingItem && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Confirm Delete / Archive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CatalogItemEditorDialog({
  initial,
  defaultSortOrder,
  saving,
  onClose,
  onSave,
}: {
  initial: CatalogDraft | null;
  defaultSortOrder: number;
  saving: boolean;
  onClose: () => void;
  onSave: (draft: CatalogDraft) => void;
}) {
  const [itemType, setItemType] = useState<CampCatalogItemType>(() => initial?.itemType ?? "subsidized_test");
  const [code, setCode] = useState(() => initial?.code ?? "");
  const [name, setName] = useState(() => initial?.name ?? "");
  const [subtitle, setSubtitle] = useState(() => initial?.subtitle ?? "");
  const [description, setDescription] = useState(() => initial?.description ?? "");
  const [includedCsv, setIncludedCsv] = useState(() => (initial?.includedTests ?? []).join(", "));
  const [campPrice, setCampPrice] = useState(() => String(initial?.campPrice ?? 299));
  const [mrpPrice, setMrpPrice] = useState(() => String(initial?.mrpPrice ?? 499));
  const [requiresFasting, setRequiresFasting] = useState(() => initial?.requiresFasting ?? false);
  const [fastingHours, setFastingHours] = useState(() => String(initial?.fastingHours ?? 10));
  const [badgeText, setBadgeText] = useState(() => initial?.badgeText ?? "");
  const [isFeatured, setIsFeatured] = useState(() => initial?.isFeatured ?? false);
  const [isActive, setIsActive] = useState(() => initial?.isActive ?? true);
  const [sortOrder, setSortOrder] = useState(() => String(initial?.sortOrder ?? defaultSortOrder));
  const [qxlTestCode, setQxlTestCode] = useState(() => initial?.qxlTestCode ?? "");
  const [qxlTestName, setQxlTestName] = useState(() => initial?.qxlTestName ?? "");
  const [sampleTubeTypes, setSampleTubeTypes] = useState(() => initial?.sampleTubeTypes ?? "SST");
  const [partnerCostPrice, setPartnerCostPrice] = useState(() => String(initial?.partnerCostPrice ?? 0));
  const [internalNotes, setInternalNotes] = useState(() => initial?.internalNotes ?? "");

  const isFree = itemType === "free_vital" || itemType === "free_lab";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({
      id: initial?.id,
      code: code.trim().toUpperCase(),
      itemType,
      name: name.trim(),
      subtitle: subtitle.trim(),
      description: description.trim(),
      includedTests: includedCsv
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      campPrice: isFree ? 0 : Math.max(0, Number(campPrice) || 0),
      mrpPrice: Math.max(0, Number(mrpPrice) || 0),
      requiresFasting,
      fastingHours: requiresFasting ? Math.max(1, Number(fastingHours) || 10) : null,
      isFree,
      isFeatured,
      badgeText: badgeText.trim() || null,
      isActive,
      sortOrder: Math.max(0, Number(sortOrder) || 50),
      qxlTestCode: qxlTestCode.trim(),
      qxlTestName: qxlTestName.trim() || name.trim(),
      sampleTubeTypes,
      partnerCostPrice: Math.max(0, Number(partnerCostPrice) || 0),
      internalNotes: internalNotes.trim(),
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">
            {initial ? `Edit "${initial.name}"` : "Add New Camp Package / Test"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Changes sync immediately to the live patient camp registration page &amp; Digital Camp Pass add-ons.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs">Category / Type *</Label>
              <select
                value={itemType}
                onChange={(e) => setItemType(e.target.value as CampCatalogItemType)}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="subsidized_package">Health Package</option>
                <option value="subsidized_test">Subsidized Individual Test</option>
                <option value="free_vital">Free On-Site Service (Vitals / ECG)</option>
                <option value="free_lab">Free Lab Test</option>
              </select>
            </div>
            <div>
              <Label className="text-xs">Catalog Code (optional — auto-generated)</Label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={Boolean(initial?.id)}
                placeholder="e.g. PKG_SENIOR_CARE or TEST_CRP"
                className="mt-1 h-9 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label className="text-xs">Display Name *</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Complete Package" className="mt-1 h-9 text-xs" />
            </div>
            <div>
              <Label className="text-xs">Subtitle</Label>
              <Input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="e.g. Lipid Profile · HbA1c" className="mt-1 h-9 text-xs" />
            </div>
          </div>

          <div>
            <Label className="text-xs">Patient-Facing Description</Label>
            <Textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Clear resident-facing summary (never mention partner lab names)"
              className="mt-1 text-xs"
            />
          </div>

          <div>
            <Label className="text-xs">Included Tests / Parameters (comma-separated)</Label>
            <Input
              value={includedCsv}
              onChange={(e) => setIncludedCsv(e.target.value)}
              placeholder="e.g. CBC (Free), HbA1c, Lipid Profile, LFT, KFT"
              className="mt-1 h-9 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <Label className="text-xs">Camp Price (₹) *</Label>
              <Input
                type="number"
                min={0}
                disabled={isFree}
                value={isFree ? "0" : campPrice}
                onChange={(e) => setCampPrice(e.target.value)}
                className="mt-1 h-9 font-mono text-xs"
              />
            </div>
            <div>
              <Label className="text-xs">MRP / Retail (₹)</Label>
              <Input
                type="number"
                min={0}
                value={mrpPrice}
                onChange={(e) => setMrpPrice(e.target.value)}
                className="mt-1 h-9 font-mono text-xs"
              />
            </div>
            <div>
              <Label className="text-xs">Badge Text</Label>
              <Input value={badgeText} onChange={(e) => setBadgeText(e.target.value)} placeholder="Save ₹247" className="mt-1 h-9 text-xs" />
            </div>
            <div>
              <Label className="text-xs">Sort Order</Label>
              <Input type="number" min={0} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} className="mt-1 h-9 font-mono text-xs" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-muted/30 px-3 py-2">
            <label className="flex items-center gap-1.5 font-medium">
              <input type="checkbox" checked={requiresFasting} onChange={(e) => setRequiresFasting(e.target.checked)} />
              Requires Fasting
            </label>
            {requiresFasting && (
              <label className="flex items-center gap-1.5">
                Hours:
                <Input
                  type="number"
                  min={1}
                  max={24}
                  value={fastingHours}
                  onChange={(e) => setFastingHours(e.target.value)}
                  className="h-7 w-16 font-mono text-xs"
                />
              </label>
            )}
            <label className="flex items-center gap-1.5 font-medium">
              <input type="checkbox" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} />
              Featured / Best Value
            </label>
            <label className="flex items-center gap-1.5 font-medium">
              <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
              Active (Visible to Residents)
            </label>
          </div>

          {itemType !== "free_vital" && (
            <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/50 p-3">
              <div className="text-[11px] font-semibold text-amber-950">
                Internal QXL Lab Mapping (Admin-Only · Hidden from Residents)
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <Label className="text-[11px]">QXL Test Code</Label>
                  <Input value={qxlTestCode} onChange={(e) => setQxlTestCode(e.target.value)} placeholder="QXL-CRP" className="mt-1 h-8 bg-white font-mono text-xs" />
                </div>
                <div>
                  <Label className="text-[11px]">Partner COGS (₹)</Label>
                  <Input type="number" min={0} value={partnerCostPrice} onChange={(e) => setPartnerCostPrice(e.target.value)} className="mt-1 h-8 bg-white font-mono text-xs" />
                </div>
                <div>
                  <Label className="text-[11px]">Tube Types (CSV)</Label>
                  <Input value={sampleTubeTypes} onChange={(e) => setSampleTubeTypes(e.target.value)} placeholder="EDTA, SST" className="mt-1 h-8 bg-white text-xs" />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <Label className="text-[11px]">QXL Test Name</Label>
                  <Input value={qxlTestName} onChange={(e) => setQxlTestName(e.target.value)} placeholder="Defaults to display name" className="mt-1 h-8 bg-white text-xs" />
                </div>
                <div>
                  <Label className="text-[11px]">Internal Notes</Label>
                  <Input value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} placeholder="Internal lab notes" className="mt-1 h-8 bg-white text-xs" />
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="bg-[#014C5E] text-white hover:bg-[#013A48]">
              {saving && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {initial ? "Save Item Changes" : "Create Item"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
