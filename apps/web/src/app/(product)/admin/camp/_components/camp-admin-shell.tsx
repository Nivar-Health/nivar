"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  BarChart3,
  Building2,
  FileText,
  FlaskConical,
  MessageCircle,
  Plus,
  QrCode,
  Settings2,
  Tent,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from "@/app/(product)/admin/_components/admin-ui";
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
import { api, errorMessage } from "@/lib/api";
import type { CampPublicDto } from "@/lib/camp-types";
import { cn } from "@/lib/utils";
import { CampAnalyticsTab } from "./camp-analytics-tab";
import { CampConfigTab } from "./camp-config-tab";
import { CampDeskTab } from "./camp-desk-tab";
import { CampLabBatchesTab } from "./camp-lab-batches-tab";
import { CampPaymentsTab } from "./camp-payments-tab";
import { CampReportsTab } from "./camp-reports-tab";

interface CampListItem extends CampPublicDto {
  stats: {
    totalRegistered: number;
    checkedIn: number;
    bloodDrawn: number;
    samplesInLab: number;
    reportReady: number;
    completed: number;
  };
}

type AdminCampTab = "desk" | "payments" | "lab" | "reports" | "config" | "analytics";

const TABS: Array<{ key: AdminCampTab; label: string; icon: React.ReactNode }> = [
  { key: "desk", label: "Canopy Check-In Desk", icon: <UserCheck className="size-4" /> },
  { key: "payments", label: "Payments & Bank", icon: <Building2 className="size-4" /> },
  { key: "lab", label: "Lab Pickup Batches (QXL)", icon: <FlaskConical className="size-4" /> },
  { key: "reports", label: "Report Upload & Delivery", icon: <FileText className="size-4" /> },
  { key: "config", label: "Pricing & Slots Config", icon: <Settings2 className="size-4" /> },
  { key: "analytics", label: "Camp Analytics", icon: <BarChart3 className="size-4" /> },
];

export function CampAdminShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = (searchParams.get("tab") || "desk") as AdminCampTab;
  const activeTab: AdminCampTab = TABS.some((t) => t.key === rawTab) ? rawTab : "desk";
  const initialRegId = searchParams.get("registrationId");

  const [camps, setCamps] = useState<CampListItem[]>([]);
  const [selectedCampId, setSelectedCampId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newCampOpen, setNewCampOpen] = useState(false);

  const loadCamps = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ camps: CampListItem[] }>("/admin/camps");
      const list = res.camps ?? [];
      setCamps(list);
      setSelectedCampId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id ?? "";
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void loadCamps(false), 0);
    return () => window.clearTimeout(t);
  }, [loadCamps]);

  const activeCamp = camps.find((c) => c.id === selectedCampId) ?? null;

  const setTab = (next: AdminCampTab) => {
    const sp = new URLSearchParams(searchParams.toString());
    sp.set("tab", next);
    router.replace(`/admin/camp?${sp.toString()}`, { scroll: false });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B6E75]">
            <Tent className="size-3.5" />
            Society Health Camp Operations
          </span>
        }
        title={activeCamp ? activeCamp.title : "Society Health Camps"}
        description={
          activeCamp
            ? `${activeCamp.society.name} · ${activeCamp.venue} · ${activeCamp.freeCbcClaimedCount}/${activeCamp.freeCbcQuota} Free CBC claimed`
            : "Manage society health camp check-ins, internal QXL 2-hour lab batches, PDF report uploads, pricing & analytics."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {camps.length > 1 && (
              <select
                aria-label="Select society camp"
                value={selectedCampId}
                onChange={(e) => setSelectedCampId(e.target.value)}
                className="h-9 rounded-lg border border-border bg-card px-3 text-xs font-semibold outline-none focus-ring"
              >
                {camps.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.society.name} ({c.campDate})
                  </option>
                ))}
              </select>
            )}
            <Link
              href="/admin/qr"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <QrCode className="size-3.5 text-[#014C5E]" />
              Banner QRs
            </Link>
            <Link
              href="/admin/whatsapp"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <MessageCircle className="size-3.5 text-[#1E9563]" />
              WhatsApp Inbox
            </Link>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 text-xs"
              onClick={() => setNewCampOpen(true)}
            >
              <Plus className="mr-1 size-3.5" />
              New Society Camp
            </Button>
          </div>
        }
      />

      {/* URL-Synced Primary Operations Tab Bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-3">
        {TABS.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors outline-none focus-ring",
                active
                  ? "border-[#014C5E] bg-[#014C5E] text-white shadow-sm"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.key === "lab" && activeCamp && activeCamp.stats.bloodDrawn > 0 && (
                <span className="rounded-full bg-[#F2A541] px-1.5 py-px text-[10px] font-bold text-[#012B36]">
                  {activeCamp.stats.bloodDrawn}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadCamps(false)} />
      ) : !activeCamp ? (
        <EmptyState
          icon={<Tent />}
          title="No society health camps found"
          body="Apply migration 20261205000000_society_health_camps.sql or create a new society camp."
          action={
            <Button size="sm" onClick={() => setNewCampOpen(true)}>
              <Plus className="mr-1 size-4" />
              Create Society Camp
            </Button>
          }
        />
      ) : (
        <>
          {activeTab === "desk" && (
            <CampDeskTab
              campId={activeCamp.id}
              role="admin"
              initialRegistrationId={initialRegId}
              onStatsMutated={() => void loadCamps(true)}
            />
          )}
          {activeTab === "payments" && (
            <CampPaymentsTab campId={activeCamp.id} onStatsMutated={() => void loadCamps(true)} />
          )}
          {activeTab === "lab" && (
            <CampLabBatchesTab campId={activeCamp.id} onStatsMutated={() => void loadCamps(true)} />
          )}
          {activeTab === "reports" && (
            <CampReportsTab campId={activeCamp.id} onStatsMutated={() => void loadCamps(true)} />
          )}
          {activeTab === "config" && (
            <CampConfigTab campId={activeCamp.id} onConfigSaved={() => void loadCamps(true)} />
          )}
          {activeTab === "analytics" && (
            <CampAnalyticsTab campId={activeCamp.id} campName={activeCamp.society.name} />
          )}
        </>
      )}

      <CreateSocietyCampDialog
        open={newCampOpen}
        onOpenChange={setNewCampOpen}
        onCreated={(campId) => {
          setSelectedCampId(campId);
          void loadCamps(false);
        }}
      />
    </div>
  );
}

function CreateSocietyCampDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (campId: string) => void;
}) {
  const [societyName, setSocietyName] = useState("");
  const [societyCode, setSocietyCode] = useState("");
  const [locality, setLocality] = useState("");
  const [campDate, setCampDate] = useState("2026-12-27");
  const [venue, setVenue] = useState("");
  const [quota, setQuota] = useState("100");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = societyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const code = (societyCode || slug.slice(0, 2)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
    setBusy(true);
    try {
      const res = await api.post<{ camp: CampPublicDto }>("/admin/camps", {
        society: {
          slug,
          code,
          name: societyName.trim(),
          locality: locality.trim(),
          city: "Bengaluru",
        },
        slug,
        bookingCodePrefix: `NV-${code}`,
        title: `${societyName.trim()} Health Camp`,
        venue: venue.trim() || `Clubhouse Courtyard · ${societyName.trim()}`,
        campDate,
        freeCbcQuota: Number(quota) || 100,
      });
      toast.success(`Created ${res.camp.title}`);
      onOpenChange(false);
      setSocietyName("");
      setSocietyCode("");
      onCreated(res.camp.id);
    } catch (err) {
      toast.error("Could not create camp", { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Launch New Society Health Camp</DialogTitle>
          <DialogDescription>
            Creates the society profile, camp record, and default 30-min slots (`07:00–17:00`, 5 cap each).
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <Label className="text-xs">Society Name *</Label>
            <Input required value={societyName} onChange={(e) => setSocietyName(e.target.value)} placeholder="e.g. Sobha Classic" className="mt-1" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">2-4 Letter Code *</Label>
              <Input required maxLength={4} value={societyCode} onChange={(e) => setSocietyCode(e.target.value)} placeholder="SC" className="mt-1 font-mono uppercase" />
            </div>
            <div>
              <Label className="text-xs">Camp Date *</Label>
              <Input type="date" required value={campDate} onChange={(e) => setCampDate(e.target.value)} className="mt-1" />
            </div>
          </div>
          <div>
            <Label className="text-xs">Locality</Label>
            <Input value={locality} onChange={(e) => setLocality(e.target.value)} placeholder="HSR Layout / Sarjapur Road" className="mt-1" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">Venue</Label>
              <Input value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Clubhouse Lawn" className="mt-1" />
            </div>
            <div>
              <Label className="text-xs">Free CBC Cap</Label>
              <Input type="number" min={0} value={quota} onChange={(e) => setQuota(e.target.value)} className="mt-1" />
            </div>
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy} className="bg-[#014C5E] text-white hover:bg-[#013A48]">
              Create Camp
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
