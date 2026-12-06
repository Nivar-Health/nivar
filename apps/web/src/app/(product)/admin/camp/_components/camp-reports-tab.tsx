"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  HeartPulse,
  Loader2,
  Mail,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Panel, SearchInput, TableSkeleton } from "@/app/(product)/admin/_components/admin-ui";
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
import { API_BASE, ApiError, api, errorMessage, qs, tokenStore } from "@/lib/api";
import { CAMP_STATUS_LABELS, type AdminCampRegistrationDto } from "@/lib/camp-types";
import { useSocketEvent } from "@/lib/socket";
import { getSupabase } from "@/lib/supabase";
import { describeReportWhatsApp, type ReportWhatsAppDelivery } from "@/lib/report-whatsapp";
import { cn } from "@/lib/utils";
import { WhatsAppPdfToggle } from "./whatsapp-pdf-toggle";

async function freshAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}

type ReportFilter = "awaiting" | "ready" | "unviewed" | "all" | "all_active";

interface PreviewItem {
  key: string;
  title: string;
  filename: string;
  apiPath: string;
  mimeType: string;
}

export function CampReportsTab({
  campId,
  onStatsMutated,
}: {
  campId: string;
  onStatsMutated?: () => void;
}) {
  const [filter, setFilter] = useState<ReportFilter>("all_active");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<AdminCampRegistrationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Lab PDF Upload dialog state
  const [uploadTarget, setUploadTarget] = useState<AdminCampRegistrationDto | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [reviewStatus, setReviewStatus] = useState<"pending" | "reviewed" | "follow_up_needed">("pending");
  const [reviewNote, setReviewNote] = useState("");
  const [labPdfToWhatsApp, setLabPdfToWhatsApp] = useState(true);
  const [uploading, setUploading] = useState(false);

  // Separate ECG Upload dialog state (available for ALL camp users)
  const [ecgTarget, setEcgTarget] = useState<AdminCampRegistrationDto | null>(null);
  const [ecgFile, setEcgFile] = useState<File | null>(null);
  const [ecgDragOver, setEcgDragOver] = useState(false);
  const [ecgHr, setEcgHr] = useState("");
  const [ecgRhythm, setEcgRhythm] = useState("");
  const [ecgNotes, setEcgNotes] = useState("");
  const [ecgPdfToWhatsApp, setEcgPdfToWhatsApp] = useState(true);
  const [uploadingEcg, setUploadingEcg] = useState(false);
  const [deletingEcg, setDeletingEcg] = useState(false);

  // Authenticated Document Preview modal (Lab PDF or ECG PDF/Image)
  const [previewItem, setPreviewItem] = useState<PreviewItem | null>(null);
  const [previewState, setPreviewState] = useState<{
    key: string | null;
    url: string | null;
    error: string | null;
  }>({ key: null, url: null, error: null });

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const query = qs({
        reportFilter: filter !== "all" ? filter : undefined,
        status: filter === "all" ? "blood_drawn,samples_in_lab,report_ready,completed" : undefined,
        search: search.trim() || undefined,
        includeMeta: "false",
        limit: 200,
      });
      const res = await api.get<{ registrations: AdminCampRegistrationDto[] }>(
        `/admin/camps/${campId}/registrations${query}`,
      );
      setRows(res.registrations ?? []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [campId, filter, search]);

  useEffect(() => {
    const t = setTimeout(() => void load(false), 120);
    return () => clearTimeout(t);
  }, [load]);

  useSocketEvent("camp:updated", () => void load(true));

  // Load authenticated PDF/Image stream into object URL when preview opens
  useEffect(() => {
    if (!previewItem) return;
    const key = previewItem.key;
    const controller = new AbortController();
    let createdUrl: string | null = null;

    void freshAccessToken()
      .then((token) =>
        fetch(`${API_BASE}${previewItem.apiPath}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          signal: controller.signal,
          cache: "no-store",
        }),
      )
      .then(async (res) => {
        if (!res.ok) throw new Error(`Could not load document (${res.status})`);
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        setPreviewState({ key, url: createdUrl, error: null });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setPreviewState({
            key,
            url: null,
            error: err instanceof Error ? err.message : "Failed to load preview",
          });
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [previewItem]);

  const activePreview = previewItem && previewState.key === previewItem.key ? previewState : null;
  const previewLoading = Boolean(previewItem && !activePreview);
  const previewUrl = activePreview?.url ?? null;
  const previewError = activePreview?.error ?? null;

  const handleUploadEcg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ecgTarget || !ecgFile) return;
    setUploadingEcg(true);
    try {
      const form = new FormData();
      form.append("file", ecgFile);
      if (ecgHr.trim()) form.append("heartRateBpm", ecgHr.trim());
      if (ecgRhythm.trim()) form.append("rhythmNote", ecgRhythm.trim());
      if (ecgNotes.trim()) form.append("adminNotes", ecgNotes.trim());
      if (!ecgPdfToWhatsApp) form.append("sendWhatsAppPdf", "false");

      const token = await freshAccessToken();
      const res = await fetch(`${API_BASE}/admin/camps/${campId}/registrations/${ecgTarget.id}/ecg`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; code?: string };
        ecg?: { displayFilename: string; version: number };
        whatsappDelivery?: ReportWhatsAppDelivery;
      };
      if (!res.ok) {
        throw new ApiError(res.status, json?.error?.message || `ECG upload failed (${res.status})`, json?.error?.code);
      }

      const ecgWhatsApp = describeReportWhatsApp(json.whatsappDelivery, ecgTarget.phone);
      const ecgToast = json.whatsappDelivery?.channel === "none" ? toast.warning : toast.success;
      ecgToast(`ECG uploaded · ${json.ecg?.displayFilename ?? ecgTarget.bookingCode}`, {
        description: `Visible to the resident and assigned doctor. ${ecgWhatsApp}`.trim(),
      });
      setEcgTarget(null);
      setEcgPdfToWhatsApp(true);
      setEcgFile(null);
      setEcgHr("");
      setEcgRhythm("");
      setEcgNotes("");
      await load(true);
      onStatsMutated?.();
    } catch (err) {
      toast.error("ECG upload failed", { description: errorMessage(err) });
    } finally {
      setUploadingEcg(false);
    }
  };

  const handleDeleteEcg = async (reg: AdminCampRegistrationDto) => {
    setDeletingEcg(true);
    try {
      await api.del(`/admin/camps/${campId}/registrations/${reg.id}/ecg`);
      toast.success(`Removed ECG upload for ${reg.bookingCode}`);
      setEcgTarget(null);
      await load(true);
      onStatsMutated?.();
    } catch (err) {
      toast.error("Could not remove ECG", { description: errorMessage(err) });
    } finally {
      setDeletingEcg(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadTarget || !selectedFile) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", selectedFile);
      form.append("doctorReviewStatus", reviewStatus);
      if (reviewNote.trim()) form.append("doctorReviewNote", reviewNote.trim());
      if (!labPdfToWhatsApp) form.append("sendWhatsAppPdf", "false");

      const token = await freshAccessToken();
      const res = await fetch(`${API_BASE}/admin/camps/${campId}/registrations/${uploadTarget.id}/report`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; code?: string };
        report?: { displayFilename: string; version: number };
        whatsappDelivery?: ReportWhatsAppDelivery;
      };
      if (!res.ok) {
        throw new ApiError(res.status, json?.error?.message || `Upload failed (${res.status})`, json?.error?.code);
      }

      const labWhatsApp = describeReportWhatsApp(json.whatsappDelivery, uploadTarget.phone);
      const labToast = json.whatsappDelivery?.channel === "none" ? toast.warning : toast.success;
      labToast(`Report published · ${json.report?.displayFilename ?? uploadTarget.bookingCode}`, {
        description: `Email: secure link only. In the Nivar app now. ${labWhatsApp}`.trim(),
      });
      setUploadTarget(null);
      setLabPdfToWhatsApp(true);
      setSelectedFile(null);
      setReviewNote("");
      await load(true);
      onStatsMutated?.();
    } catch (err) {
      toast.error("Report upload failed", { description: errorMessage(err) });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#0B6E75]/30 bg-[#F6FAFB] px-4 py-3 text-xs text-[#013A48]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 shrink-0 text-[#1E9563]" />
          <span>
            <strong>DPDP & Zero-Partner Privacy Guarantee:</strong> Uploaded PDFs are automatically renamed to{" "}
            <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] ring-1 ring-border">
              Nivar-Health-Report-&lt;BOOKING_ID&gt;.pdf
            </code>
            . Email sends a <strong>secure link only (no PDF attachment)</strong>; WhatsApp gets the PDF itself
            on the patient&apos;s registered number (untick it in the upload box to send a link instead).
          </span>
        </div>
      </div>

      {/* Filters & Search */}
      <Panel bodyClassName="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "all_active", label: "All Users (ECG & Reports)" },
                { key: "awaiting", label: "Awaiting Lab Report" },
                { key: "ready", label: "Lab Report Ready" },
                { key: "unviewed", label: "Not Yet Viewed" },
                { key: "all", label: "All Lab Samples" },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  filter === f.key
                    ? "border-[#014C5E] bg-[#014C5E] text-white"
                    : "border-border bg-background text-muted-foreground hover:bg-muted",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search Booking ID, Tube ID, QXL Ref, name, phone..."
              className="w-full sm:w-80"
            />
            <Button type="button" size="sm" variant="ghost" onClick={() => void load(false)}>
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </Button>
          </div>
        </div>
      </Panel>

      {error && <ErrorState message={error} onRetry={() => void load(false)} />}

      <Panel
        title={`Camp Lab Reports & Separate ECG Uploads (${rows.length})`}
        description="Upload partner Lab PDFs and separate 12-Lead ECG strips/PDFs for any camp resident (including vitals-only users)."
        icon={<FileText />}
      >
        {loading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<FileUp />}
            title="No registrations in this queue"
            body="Switch filter tabs above to view all camp users, residents awaiting lab PDFs, or delivered reports."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-2.5">Resident & Booking ID</th>
                  <th className="px-3 py-2.5">Internal Tube / QXL Ref</th>
                  <th className="px-3 py-2.5">Stage</th>
                  <th className="px-3 py-2.5">12-Lead ECG (All Users)</th>
                  <th className="px-3 py-2.5">Lab Report & Views</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {rows.map((reg) => {
                  const rep = reg.latestReport;
                  const ecg = reg.latestEcg;
                  return (
                    <tr key={reg.id} className="hover:bg-muted/25">
                      <td className="px-4 py-3 align-top">
                        <div className="font-mono font-bold text-[#013A48]">{reg.bookingCode}</div>
                        <div className="font-medium text-foreground">{reg.patientName}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {[reg.towerBlock, reg.flatNumber].filter(Boolean).join(" · ")} · +91 {reg.phone}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        {reg.labSample ? (
                          <>
                            <div className="font-mono font-semibold text-foreground">{reg.labSample.tubeId}</div>
                            <div className="text-[11px] text-muted-foreground">
                              QXL Ref: <span className="font-mono">{reg.labSample.qxlOrderRef || "—"}</span>
                              {reg.labSample.batchCode && (
                                <span className="ml-1.5 rounded bg-muted px-1 py-0.5 font-mono text-[10px]">
                                  {reg.labSample.batchCode}
                                </span>
                              )}
                            </div>
                          </>
                        ) : (
                          <span className="text-muted-foreground">No blood sample</span>
                        )}
                      </td>

                      <td className="px-3 py-3 align-top">
                        <span className="inline-flex rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium">
                          {CAMP_STATUS_LABELS[reg.status]}
                        </span>
                      </td>

                      <td className="px-3 py-3 align-top">
                        {ecg ? (
                          <div>
                            <div className="flex items-center gap-1 font-medium text-emerald-700">
                              <HeartPulse className="size-3.5 text-rose-600" />
                              v{ecg.version} · {ecg.displayFilename}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {ecg.heartRateBpm ? `HR ${ecg.heartRateBpm} bpm · ` : ""}
                              {ecg.rhythmNote || `${(ecg.sizeBytes / 1024).toFixed(0)} KB`}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Not uploaded</span>
                        )}
                      </td>

                      <td className="px-3 py-3 align-top">
                        {rep ? (
                          <div>
                            <div className="flex items-center gap-1.5 font-medium text-success">
                              <CheckCircle2 className="size-3.5" />
                              v{rep.version} · {rep.displayFilename}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {(rep.sizeBytes / 1024).toFixed(0)} KB ·{" "}
                              {rep.viewCount > 0 ? (
                                <span className="font-medium text-[#014C5E]">Viewed {rep.viewCount}× by patient</span>
                              ) : (
                                <span className="text-amber-700">Not viewed yet</span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-amber-700 font-medium">Pending PDF upload</span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right align-top">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {ecg && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={() =>
                                setPreviewItem({
                                  key: `ecg:${reg.id}:${ecg.version}`,
                                  title: `12-Lead ECG · ${reg.patientName}`,
                                  filename: ecg.displayFilename,
                                  apiPath: `/camp/registrations/${reg.id}/ecg`,
                                  mimeType: ecg.mimeType,
                                })
                              }
                            >
                              <Eye className="mr-1 size-3.5 text-rose-600" />
                              ECG
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 border-rose-200 text-xs text-rose-900 hover:bg-rose-50"
                            onClick={() => {
                              setEcgTarget(reg);
                              setEcgFile(null);
                              setEcgHr(ecg?.heartRateBpm != null ? String(ecg.heartRateBpm) : "");
                              setEcgRhythm(ecg?.rhythmNote ?? "");
                              setEcgNotes(ecg?.adminNotes ?? "");
                            }}
                          >
                            <HeartPulse className="mr-1 size-3.5 text-rose-600" />
                            {ecg ? `ECG v${ecg.version + 1}` : "Upload ECG"}
                          </Button>

                          {rep && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={() =>
                                setPreviewItem({
                                  key: `report:${reg.id}:${rep.version}`,
                                  title: `${rep.displayFilename} (${reg.patientName})`,
                                  filename: rep.displayFilename,
                                  apiPath: `/camp/registrations/${reg.id}/report`,
                                  mimeType: "application/pdf",
                                })
                              }
                            >
                              <Eye className="mr-1 size-3.5" />
                              PDF
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant={rep ? "outline" : "default"}
                            className={cn(
                              "h-8 text-xs",
                              !rep && "bg-[#014C5E] text-white hover:bg-[#013A48]",
                            )}
                            onClick={() => {
                              setUploadTarget(reg);
                              setSelectedFile(null);
                              setReviewStatus(rep?.doctorReviewStatus ?? "pending");
                              setReviewNote(rep?.doctorReviewNote ?? "");
                            }}
                          >
                            <Upload className="mr-1 size-3.5" />
                            {rep ? `Lab v${rep.version + 1}` : "Upload Lab PDF"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Drag & Drop PDF Upload Dialog */}
      <Dialog
        open={Boolean(uploadTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setUploadTarget(null);
            setSelectedFile(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileUp className="size-4 text-[#014C5E]" />
              Upload Lab Report PDF · {uploadTarget?.bookingCode}
            </DialogTitle>
            <DialogDescription>
              {uploadTarget?.patientName} · +91 {uploadTarget?.phone}
              {uploadTarget?.email ? ` · ${uploadTarget.email}` : ""}
            </DialogDescription>
          </DialogHeader>

          {uploadTarget && (
            <form onSubmit={(e) => void handleUpload(e)} className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) setSelectedFile(f);
                }}
                className={cn(
                  "flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors",
                  dragOver ? "border-[#014C5E] bg-[#E4EFF2]/40" : "border-border bg-muted/20",
                )}
              >
                <FileText className="mb-2 size-8 text-[#0B6E75]" />
                {selectedFile ? (
                  <div>
                    <p className="text-sm font-semibold text-foreground">{selectedFile.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {(selectedFile.size / 1024).toFixed(1)} KB · PDF selected
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-sm font-medium text-foreground">Drag & drop PDF report here, or browse</p>
                    <p className="mt-1 text-xs text-muted-foreground">PDF only (.pdf) · Max 15 MB</p>
                  </div>
                )}
                <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted">
                  <Upload className="size-3.5" />
                  Choose PDF File
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="sr-only"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>

              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950">
                <div className="font-semibold">
                  Sanitized Patient Filename:{" "}
                  <code className="rounded bg-white px-1.5 py-0.5 font-mono">
                    Nivar-Health-Report-{uploadTarget.bookingCode}.pdf
                  </code>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-emerald-800">
                  <span className="inline-flex items-center gap-1">
                    <Mail className="size-3" /> Email: Secure link only (NO attachment)
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle className="size-3" /> Nivar App: Instant alert
                  </span>
                </div>
              </div>

              <WhatsAppPdfToggle
                checked={labPdfToWhatsApp}
                onChange={setLabPdfToWhatsApp}
                phone={uploadTarget.phone}
                whatsappOptIn={uploadTarget.whatsappOptIn}
                what="lab report"
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs">Doctor Review Status</Label>
                  <select
                    value={reviewStatus}
                    onChange={(e) =>
                      setReviewStatus(e.target.value as "pending" | "reviewed" | "follow_up_needed")
                    }
                    className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="pending">Pending Doctor Review</option>
                    <option value="reviewed">Reviewed by KMC Doctor</option>
                    <option value="follow_up_needed">Follow-Up Recommended</option>
                  </select>
                </div>
                <div>
                  <Label className="text-xs">Patient-Safe Summary Note (optional)</Label>
                  <Textarea
                    rows={2}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="Summary (optional)"
                    className="mt-1 text-xs"
                  />
                </div>
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setUploadTarget(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={!selectedFile || uploading}
                  className="bg-[#014C5E] text-white hover:bg-[#013A48]"
                >
                  {uploading && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Upload & Notify Resident
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Separate 12-Lead ECG Upload Dialog (PDF / PNG / JPG / WebP for ALL Camp Users) */}
      <Dialog
        open={Boolean(ecgTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setEcgTarget(null);
            setEcgFile(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <HeartPulse className="size-4 text-rose-600" />
              Upload 12-Lead ECG · {ecgTarget?.bookingCode}
            </DialogTitle>
            <DialogDescription>
              {ecgTarget?.patientName} · +91 {ecgTarget?.phone} — Stored separately from blood lab reports and visible immediately to Doctor &amp; Resident.
            </DialogDescription>
          </DialogHeader>

          {ecgTarget && (
            <form onSubmit={(e) => void handleUploadEcg(e)} className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setEcgDragOver(true);
                }}
                onDragLeave={() => setEcgDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setEcgDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) setEcgFile(f);
                }}
                className={cn(
                  "flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors",
                  ecgDragOver ? "border-rose-500 bg-rose-50/50" : "border-border bg-muted/20",
                )}
              >
                <HeartPulse className="mb-2 size-8 text-rose-600" />
                {ecgFile ? (
                  <div>
                    <p className="text-sm font-semibold text-foreground">{ecgFile.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {(ecgFile.size / 1024).toFixed(1)} KB · Ready to upload
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-sm font-medium text-foreground">Drag &amp; drop ECG PDF or image, or browse</p>
                    <p className="mt-1 text-xs text-muted-foreground">PDF, PNG, JPG, or WebP · Max 15 MB</p>
                  </div>
                )}
                <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-muted">
                  <Upload className="size-3.5" />
                  Choose ECG File
                  <input
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp"
                    className="sr-only"
                    onChange={(e) => setEcgFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs">Heart Rate (bpm, optional)</Label>
                  <Input
                    type="number"
                    min={25}
                    max={260}
                    value={ecgHr}
                    onChange={(e) => setEcgHr(e.target.value)}
                    placeholder="bpm"
                    className="mt-1 h-9 text-xs"
                  />
                </div>
                <div>
                  <Label className="text-xs">Rhythm Note (optional)</Label>
                  <Input
                    value={ecgRhythm}
                    onChange={(e) => setEcgRhythm(e.target.value)}
                    placeholder="ECG impression"
                    className="mt-1 h-9 text-xs"
                  />
                </div>
              </div>

              <div>
                <Label className="text-xs">Patient-Safe Notes (optional)</Label>
                <Textarea
                  rows={2}
                  value={ecgNotes}
                  onChange={(e) => setEcgNotes(e.target.value)}
                  placeholder="Notes (optional)"
                  className="mt-1 text-xs"
                />
              </div>

              <WhatsAppPdfToggle
                checked={ecgPdfToWhatsApp}
                onChange={setEcgPdfToWhatsApp}
                phone={ecgTarget.phone}
                whatsappOptIn={ecgTarget.whatsappOptIn}
                what="ECG"
              />

              <DialogFooter className="flex flex-wrap items-center justify-between gap-2">
                {ecgTarget.latestEcg && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={deletingEcg}
                    className="mr-auto text-xs text-danger hover:bg-danger-bg hover:text-danger"
                    onClick={() => void handleDeleteEcg(ecgTarget)}
                  >
                    {deletingEcg ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Trash2 className="mr-1 size-3.5" />}
                    Remove Current ECG
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => setEcgTarget(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={!ecgFile || uploadingEcg}
                  className="bg-[#014C5E] text-white hover:bg-[#013A48]"
                >
                  {uploadingEcg && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Upload ECG
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Inline Document Preview Modal (Lab PDF or ECG PDF/Image) */}
      <Dialog open={Boolean(previewItem)} onOpenChange={(o) => !o && setPreviewItem(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileText className="size-4 text-[#014C5E]" />
              {previewItem?.title}
            </DialogTitle>
            <DialogDescription>
              Private storage stream · DPDP audited · Zero internal partner branding.
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-72 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/30">
            {previewLoading ? (
              <div className="flex flex-col items-center gap-2 py-12 text-xs text-muted-foreground">
                <Loader2 className="size-5 animate-spin text-[#014C5E]" />
                Loading secure file...
              </div>
            ) : previewError ? (
              <div className="p-6 text-sm text-destructive">{previewError}</div>
            ) : previewUrl && previewItem?.mimeType.startsWith("image/") ? (
              <div className="max-h-[65dvh] overflow-auto p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={previewUrl} alt={previewItem.title} className="max-h-[62dvh] w-auto rounded-lg object-contain" />
              </div>
            ) : previewUrl ? (
              <iframe src={previewUrl} title={previewItem?.title ?? "Camp Document"} className="h-[65dvh] w-full bg-white" />
            ) : null}
          </div>

          <DialogFooter>
            {previewUrl && previewItem && (
              <>
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium hover:bg-muted"
                >
                  <ExternalLink className="size-3.5" />
                  Open in tab
                </a>
                <a
                  href={previewUrl}
                  download={previewItem.filename}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#014C5E] px-3 text-xs font-medium text-white hover:bg-[#013A48]"
                >
                  <Download className="size-3.5" />
                  Download
                </a>
              </>
            )}
            <Button type="button" variant="outline" onClick={() => setPreviewItem(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
