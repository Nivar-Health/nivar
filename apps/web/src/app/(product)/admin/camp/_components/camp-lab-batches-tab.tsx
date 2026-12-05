"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Clock,
  Copy,
  Download,
  FlaskConical,
  Loader2,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  Truck,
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
import { API_BASE, ApiError, api, errorMessage, tokenStore } from "@/lib/api";
import type { AdminCampLabBatchDto, AdminCampLabSampleDto } from "@/lib/camp-types";
import { getSupabase } from "@/lib/supabase";

async function freshAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}
import { useSocketEvent } from "@/lib/socket";
import { cn } from "@/lib/utils";

interface EnrichedLabSample extends AdminCampLabSampleDto {
  bookingCode: string;
  customerCode: string;
  patientName: string;
  patientAge: number | null;
  patientGender: string;
  phone: string;
  towerBlock: string;
  flatNumber: string;
  registrationStatus: string;
  selectedTestNames: string[];
  qxlTests: Array<{ code: string; name: string }>;
}

interface LabBatchesResponse {
  pendingSamples: EnrichedLabSample[];
  allSamples: EnrichedLabSample[];
  batches: AdminCampLabBatchDto[];
}

function nextTwoHourPickupLabel(now = new Date()): { label: string; minsRemaining: number } {
  const istMs = now.getTime() + 330 * 60_000;
  const ist = new Date(istMs);
  const h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const totalMin = h * 60 + m;
  // Standard 2-hour pickup slots: 09:00, 11:00, 13:00, 15:00, 17:00, 19:00 IST
  const windows = [9, 11, 13, 15, 17, 19];
  const nextH = windows.find((wh) => wh * 60 > totalMin) ?? 19;
  const minsRemaining = Math.max(nextH * 60 - totalMin, 0);
  const fmtHour = (hr: number) => `${hr > 12 ? hr - 12 : hr}:00 ${hr >= 12 ? "PM" : "AM"}`;
  return { label: `${fmtHour(nextH)} IST Pickup`, minsRemaining };
}

export function CampLabBatchesTab({
  campId,
  onStatsMutated,
}: {
  campId: string;
  onStatsMutated?: () => void;
}) {
  const [data, setData] = useState<LabBatchesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [orderRefDrafts, setOrderRefDrafts] = useState<Record<string, string>>({});
  const [savingSampleId, setSavingSampleId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Dispatch batch modal
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [pickupLabel, setPickupLabel] = useState("");
  const [courierName, setCourierName] = useState("");
  const [courierPhone, setCourierPhone] = useState("");
  const [manifestRef, setManifestRef] = useState("");
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [dispatching, setDispatching] = useState(false);

  const pickupCountdown = useMemo(() => nextTwoHourPickupLabel(), []);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await api.get<LabBatchesResponse>(`/admin/camps/${campId}/lab-batches`);
      setData(res);
      setSelectedIds(res.pendingSamples.map((s) => s.id));
      const drafts: Record<string, string> = {};
      for (const s of res.allSamples) {
        drafts[s.id] = s.qxlOrderRef ?? "";
      }
      setOrderRefDrafts(drafts);
      setPickupLabel(`${nextTwoHourPickupLabel().label} (Batch ${(res.batches.length ?? 0) + 1})`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [campId]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(false), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  useSocketEvent("camp:updated", () => void load(true));

  const saveOrderRef = async (sample: EnrichedLabSample) => {
    const nextVal = (orderRefDrafts[sample.id] ?? "").trim();
    if (nextVal === (sample.qxlOrderRef ?? "")) return;
    setSavingSampleId(sample.id);
    try {
      await api.patch(`/admin/camps/${campId}/lab-samples/${sample.id}`, {
        qxlOrderRef: nextVal || null,
      });
      toast.success(`Saved QXL Order Ref for ${sample.bookingCode}`);
      void load(true);
    } catch (err) {
      toast.error("Could not save QXL Order Ref", { description: errorMessage(err) });
    } finally {
      setSavingSampleId(null);
    }
  };

  const pendingSamples = data?.pendingSamples ?? [];
  const batches = data?.batches ?? [];

  const toggleAll = () => {
    if (selectedIds.length === pendingSamples.length) setSelectedIds([]);
    else setSelectedIds(pendingSamples.map((s) => s.id));
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCopyForQxlPortal = async () => {
    const rows = pendingSamples.filter((s) => selectedIds.includes(s.id));
    if (rows.length === 0) {
      toast.info("Select at least one pending sample to copy");
      return;
    }
    const header = ["Booking ID", "Patient Name", "Age/Gender", "Mobile", "Tube Barcode", "QXL Test Codes", "Tests", "QXL Order Ref"].join("\t");
    const body = rows
      .map((r) =>
        [
          r.bookingCode,
          r.patientName,
          `${r.patientAge ?? ""}/${r.patientGender}`,
          r.phone,
          r.tubeId,
          r.qxlTests.map((t) => t.code).join(", ") || r.qxlTestCodes.join(", "),
          r.selectedTestNames.join(" + "),
          orderRefDrafts[r.id] || r.qxlOrderRef || "",
        ].join("\t"),
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(`${header}\n${body}`);
      setCopied(true);
      toast.success(`Copied ${rows.length} sample(s) in TSV format for QXL portal paste`);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error("Clipboard copy blocked by browser");
    }
  };

  const handleExportCsv = async (batchId?: string) => {
    try {
      const token = await freshAccessToken();
      const url = `${API_BASE}/admin/camps/${campId}/lab-batches?format=csv${batchId ? `&batchId=${encodeURIComponent(batchId)}` : ""}`;
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) throw new ApiError(res.status, `Export failed (${res.status})`);
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const match = /filename="?([^"]+)"?/i.exec(disp);
      const filename = match?.[1] || `qxl-manifest.csv`;
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 5_000);
    } catch (err) {
      toast.error("Could not export QXL CSV", { description: errorMessage(err) });
    }
  };

  const handleDispatchBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    setDispatching(true);
    try {
      const res = await api.post<{ batch: { batchCode: string; sampleCount: number } }>(
        `/admin/camps/${campId}/lab-batches`,
        {
          sampleIds: selectedIds,
          pickupWindowLabel: pickupLabel,
          courierName: courierName || undefined,
          courierPhone: courierPhone || undefined,
          partnerManifestRef: manifestRef || undefined,
          sendPatientWhatsApp: sendWhatsApp,
        },
      );
      toast.success(`Dispatched ${res.batch.batchCode} (${res.batch.sampleCount} samples)`, {
        description: "Included patients updated to 'Samples Taken to Lab' (strictly zero QXL exposure).",
      });
      setDispatchOpen(false);
      setCourierName("");
      setCourierPhone("");
      setManifestRef("");
      await load(true);
      onStatsMutated?.();
    } catch (err) {
      toast.error("Batch dispatch failed", { description: errorMessage(err) });
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Strict Internal Boundary Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-amber-300 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
        <div className="flex items-center gap-2">
          <ShieldAlert className="size-4 shrink-0 text-amber-700" />
          <span>
            <strong>Internal Lab Operations Only (QXL Partner Handoff):</strong> Completely hidden from patients, nurses, and doctors. Patients only see{" "}
            <em>&ldquo;Your samples have been taken to our NABL-accredited partner lab for processing.&rdquo;</em>
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 font-semibold text-[#014C5E] ring-1 ring-amber-300">
          <Clock className="size-3.5" />
          Next 2-Hr Pickup: {pickupCountdown.label} ({pickupCountdown.minsRemaining}m)
        </span>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium text-muted-foreground uppercase">Waiting for Pickup</div>
          <div className="mt-1 font-display text-2xl font-semibold text-amber-700 tabular-nums">
            {pendingSamples.length}
          </div>
          <div className="text-[11px] text-muted-foreground">Blood drawn & unbatched</div>
        </div>
        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium text-muted-foreground uppercase">Dispatched Batches</div>
          <div className="mt-1 font-display text-2xl font-semibold text-[#014C5E] tabular-nums">{batches.length}</div>
          <div className="text-[11px] text-muted-foreground">2-hour courier pickups</div>
        </div>
        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium text-muted-foreground uppercase">Total Samples Logged</div>
          <div className="mt-1 font-display text-2xl font-semibold text-foreground tabular-nums">
            {data?.allSamples.length ?? 0}
          </div>
          <div className="text-[11px] text-muted-foreground">Across camp</div>
        </div>
        <div className="rounded-[14px] border border-border bg-card p-3.5 shadow-soft">
          <div className="text-[11px] font-medium text-muted-foreground uppercase">Awaiting QXL Report</div>
          <div className="mt-1 font-display text-2xl font-semibold text-sky-700 tabular-nums">
            {(data?.allSamples ?? []).filter((s) => s.sampleStatus === "dispatched" || s.sampleStatus === "received_at_lab").length}
          </div>
          <div className="text-[11px] text-muted-foreground">In partner lab processing</div>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => void load(false)} />}

      {/* Pending Samples Waiting for Next 2-Hour QXL Pickup */}
      <Panel
        title={`Pending QXL Pickup Queue (${pendingSamples.length})`}
        description="Enter QXL Portal Order Ref inline as you book samples on QXL's external portal, then dispatch the 2-hour batch."
        icon={<FlaskConical />}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void handleCopyForQxlPortal()} disabled={selectedIds.length === 0}>
              {copied ? <Check className="mr-1 size-3.5 text-success" /> : <Copy className="mr-1 size-3.5" />}
              Copy for QXL Portal
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void handleExportCsv()} disabled={pendingSamples.length === 0}>
              <Download className="mr-1 size-3.5" />
              Export QXL CSV
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-[#014C5E] text-white hover:bg-[#013A48]"
              disabled={selectedIds.length === 0}
              onClick={() => setDispatchOpen(true)}
            >
              <Truck className="mr-1.5 size-3.5" />
              Dispatch 2-Hour Batch ({selectedIds.length})
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => void load(false)}>
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
            </Button>
          </div>
        }
      >
        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : pendingSamples.length === 0 ? (
          <EmptyState
            icon={<PackageCheck />}
            title="All collected blood samples have been dispatched"
            body="As soon as nurses mark a resident 'Blood Draw Successful', their tube barcode appears here for the next 2-hour QXL courier batch."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground uppercase">
                <tr>
                  <th className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === pendingSamples.length && pendingSamples.length > 0}
                      onChange={toggleAll}
                      aria-label="Select all pending samples"
                    />
                  </th>
                  <th className="px-3 py-2.5">Booking & Patient</th>
                  <th className="px-3 py-2.5">Tube Barcode</th>
                  <th className="px-3 py-2.5">QXL Test Codes & Panels</th>
                  <th className="px-3 py-2.5">QXL Portal Order Ref</th>
                  <th className="px-3 py-2.5">Drawn At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {pendingSamples.map((s) => (
                  <tr key={s.id} className="hover:bg-muted/25">
                    <td className="px-4 py-3 align-top">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(s.id)}
                        onChange={() => toggleOne(s.id)}
                        aria-label={`Select ${s.bookingCode}`}
                      />
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="font-mono font-bold text-[#013A48]">{s.bookingCode}</div>
                      <div className="font-medium text-foreground">
                        {s.patientName} ({s.patientAge ?? "-"}
                        {s.patientGender ? `/${s.patientGender[0].toUpperCase()}` : ""})
                      </div>
                      <div className="text-[11px] text-muted-foreground">+91 {s.phone}</div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="font-mono font-semibold text-foreground">{s.tubeId}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.tubeTypes.map((t) => (
                          <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">
                            {t}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-wrap gap-1">
                        {(s.qxlTests.length > 0 ? s.qxlTests.map((t) => t.code) : s.qxlTestCodes).map((code) => (
                          <span key={code} className="rounded bg-[#E4EFF2] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#014C5E]">
                            {code}
                          </span>
                        ))}
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">{s.selectedTestNames.join(" · ")}</div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex items-center gap-1.5">
                        <Input
                          value={orderRefDrafts[s.id] ?? ""}
                          onChange={(e) => setOrderRefDrafts((prev) => ({ ...prev, [s.id]: e.target.value }))}
                          onBlur={() => void saveOrderRef(s)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void saveOrderRef(s);
                            }
                          }}
                          placeholder="Enter QXL Ref..."
                          className="h-8 w-40 font-mono text-xs"
                        />
                        {savingSampleId === s.id && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top text-[11px] text-muted-foreground tabular-nums">
                      {new Date(s.drawnAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Dispatched 2-Hour Pickup Batches History */}
      <Panel
        title={`Dispatched Lab Batches (${batches.length})`}
        description="Audit trail of every 2-hour courier handoff to QXL with downloadable batch manifests."
        icon={<Truck />}
      >
        {batches.length === 0 ? (
          <EmptyState title="No lab batches dispatched yet" body="Dispatched 2-hour pickup batches will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-2.5">Batch Code</th>
                  <th className="px-3 py-2.5">Pickup Window</th>
                  <th className="px-3 py-2.5">Samples</th>
                  <th className="px-3 py-2.5">Courier & Manifest</th>
                  <th className="px-3 py-2.5">Dispatched At</th>
                  <th className="px-4 py-2.5 text-right">CSV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-3 font-mono font-bold text-[#013A48]">{b.batchCode}</td>
                    <td className="px-3 py-3 font-medium">{b.pickupWindowLabel}</td>
                    <td className="px-3 py-3 font-semibold tabular-nums">{b.sampleCount} tubes</td>
                    <td className="px-3 py-3 text-muted-foreground">
                      {[b.courierName, b.courierPhone].filter(Boolean).join(" · ") || "Courier not logged"}
                      {b.partnerManifestRef && (
                        <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                          Ref: {b.partnerManifestRef}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-muted-foreground tabular-nums">
                      {b.dispatchedAt
                        ? new Date(b.dispatchedAt).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => void handleExportCsv(b.id)}>
                        <Download className="mr-1 size-3" />
                        CSV
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Dispatch 2-Hour Batch Modal */}
      <Dialog open={dispatchOpen} onOpenChange={setDispatchOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="size-4 text-[#014C5E]" />
              Dispatch 2-Hour QXL Pickup Batch
            </DialogTitle>
            <DialogDescription>
              Assigns {selectedIds.length} sample(s) to the next internal QXL batch and updates patient passes to &ldquo;Samples Taken to Lab&rdquo; (zero QXL exposure).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleDispatchBatch(e)} className="space-y-3">
            <div>
              <Label htmlFor="batch-window" className="text-xs">Pickup Window Label *</Label>
              <Input
                id="batch-window"
                required
                value={pickupLabel}
                onChange={(e) => setPickupLabel(e.target.value)}
                placeholder="11:00 AM IST Pickup (Batch 2)"
                className="mt-1"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="batch-courier" className="text-xs">Courier Name</Label>
                <Input id="batch-courier" value={courierName} onChange={(e) => setCourierName(e.target.value)} placeholder="Runner name" className="mt-1" />
              </div>
              <div>
                <Label htmlFor="batch-phone" className="text-xs">Courier Mobile</Label>
                <Input id="batch-phone" value={courierPhone} onChange={(e) => setCourierPhone(e.target.value)} placeholder="10-digit mobile number" className="mt-1" />
              </div>
            </div>
            <div>
              <Label htmlFor="batch-manifest" className="text-xs">QXL Portal Manifest / Batch Ref (optional)</Label>
              <Input id="batch-manifest" value={manifestRef} onChange={(e) => setManifestRef(e.target.value)} placeholder="QXL-MAN-..." className="mt-1 font-mono text-xs" />
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
              <input type="checkbox" checked={sendWhatsApp} onChange={(e) => setSendWhatsApp(e.target.checked)} />
              Send patient-safe WhatsApp update (&ldquo;Samples taken to NABL-accredited partner lab&rdquo;)
            </label>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setDispatchOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={dispatching} className="bg-[#014C5E] text-white hover:bg-[#013A48]">
                {dispatching && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                Confirm & Dispatch Batch
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
