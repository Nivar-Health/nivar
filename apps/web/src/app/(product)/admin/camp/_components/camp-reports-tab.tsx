"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  Loader2,
  Mail,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { API_BASE, ApiError, api, errorMessage, qs, tokenStore } from "@/lib/api";
import { CAMP_STATUS_LABELS, type AdminCampRegistrationDto } from "@/lib/camp-types";
import { useSocketEvent } from "@/lib/socket";
import { getSupabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

async function freshAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}

type ReportFilter = "awaiting" | "ready" | "unviewed" | "all";

export function CampReportsTab({
  campId,
  onStatsMutated,
}: {
  campId: string;
  onStatsMutated?: () => void;
}) {
  const [filter, setFilter] = useState<ReportFilter>("awaiting");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<AdminCampRegistrationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Upload dialog state
  const [uploadTarget, setUploadTarget] = useState<AdminCampRegistrationDto | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [reviewStatus, setReviewStatus] = useState<"pending" | "reviewed" | "follow_up_needed">("pending");
  const [reviewNote, setReviewNote] = useState("");
  const [uploading, setUploading] = useState(false);

  // Authenticated PDF Preview modal (keyed state avoids synchronous setState in effect)
  const [previewTarget, setPreviewTarget] = useState<AdminCampRegistrationDto | null>(null);
  const [previewState, setPreviewState] = useState<{
    targetId: string | null;
    url: string | null;
    error: string | null;
  }>({ targetId: null, url: null, error: null });

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const query = qs({
        reportFilter: filter !== "all" ? filter : undefined,
        status: filter === "all" ? "blood_drawn,samples_in_lab,report_ready,completed" : undefined,
        search: search.trim() || undefined,
        includeMeta: "false",
        limit: 150,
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

  // Load authenticated PDF stream into object URL when preview opens
  useEffect(() => {
    if (!previewTarget?.latestReport) return;
    const targetId = previewTarget.id;
    const controller = new AbortController();
    let createdUrl: string | null = null;

    void freshAccessToken()
      .then((token) =>
        fetch(`${API_BASE}/camp/registrations/${targetId}/report`, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          signal: controller.signal,
          cache: "no-store",
        }),
      )
      .then(async (res) => {
        if (!res.ok) throw new Error(`Could not load report PDF (${res.status})`);
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        setPreviewState({ targetId, url: createdUrl, error: null });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setPreviewState({
            targetId,
            url: null,
            error: err instanceof Error ? err.message : "Failed to load PDF preview",
          });
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [previewTarget]);

  const activePreview = previewTarget && previewState.targetId === previewTarget.id ? previewState : null;
  const previewLoading = Boolean(previewTarget && !activePreview);
  const previewUrl = activePreview?.url ?? null;
  const previewError = activePreview?.error ?? null;

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadTarget || !selectedFile) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", selectedFile);
      form.append("doctorReviewStatus", reviewStatus);
      if (reviewNote.trim()) form.append("doctorReviewNote", reviewNote.trim());

      const token = await freshAccessToken();
      const res = await fetch(`${API_BASE}/admin/camps/${campId}/registrations/${uploadTarget.id}/report`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; code?: string };
        report?: { displayFilename: string; version: number };
      };
      if (!res.ok) {
        throw new ApiError(res.status, json?.error?.message || `Upload failed (${res.status})`, json?.error?.code);
      }

      toast.success(`Report published · ${json.report?.displayFilename ?? uploadTarget.bookingCode}`, {
        description: "Delivered via Email (secure link only), WhatsApp Business & Patient App.",
      });
      setUploadTarget(null);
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
            . Email sends a <strong>secure link only (no PDF attachment)</strong>; WhatsApp & App unlock securely.
          </span>
        </div>
      </div>

      {/* Filters & Search */}
      <Panel bodyClassName="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "awaiting", label: "Awaiting Report" },
                { key: "ready", label: "Report Ready" },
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
        title={`Camp Lab Reports (${rows.length})`}
        description="Upload partner PDF reports against each patient's camp pass to trigger instant digital delivery."
        icon={<FileText />}
      >
        {loading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<FileUp />}
            title="No registrations in this report queue"
            body="Switch filter tabs above to view residents awaiting PDF upload or already delivered reports."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground uppercase">
                <tr>
                  <th className="px-4 py-2.5">Resident & Booking ID</th>
                  <th className="px-3 py-2.5">Internal Tube / QXL Ref</th>
                  <th className="px-3 py-2.5">Stage</th>
                  <th className="px-3 py-2.5">Report & Patient Views</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {rows.map((reg) => {
                  const rep = reg.latestReport;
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
                          <span className="text-muted-foreground">No sample record</span>
                        )}
                      </td>

                      <td className="px-3 py-3 align-top">
                        <span className="inline-flex rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium">
                          {CAMP_STATUS_LABELS[reg.status]}
                        </span>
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
                        <div className="flex items-center justify-end gap-1.5">
                          {rep && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={() => setPreviewTarget(reg)}
                            >
                              <Eye className="mr-1 size-3.5" />
                              Preview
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
                            {rep ? `Upload v${rep.version + 1}` : "Upload PDF"}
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
                    <MessageCircle className="size-3" /> WhatsApp & Nivar App: Instant alert
                  </span>
                </div>
              </div>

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
                    placeholder="e.g. All CBC parameters within normal range."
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

      {/* Inline PDF Preview Modal */}
      <Dialog open={Boolean(previewTarget)} onOpenChange={(o) => !o && setPreviewTarget(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileText className="size-4 text-[#014C5E]" />
              {previewTarget?.latestReport?.displayFilename} ({previewTarget?.patientName})
            </DialogTitle>
            <DialogDescription>
              Private storage stream · DPDP audited · Zero internal partner branding.
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-72 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/30">
            {previewLoading ? (
              <div className="flex flex-col items-center gap-2 py-12 text-xs text-muted-foreground">
                <Loader2 className="size-5 animate-spin text-[#014C5E]" />
                Loading secure PDF...
              </div>
            ) : previewError ? (
              <div className="p-6 text-sm text-destructive">{previewError}</div>
            ) : previewUrl ? (
              <iframe src={previewUrl} title="Camp Report PDF" className="h-[65dvh] w-full bg-white" />
            ) : null}
          </div>

          <DialogFooter>
            {previewUrl && previewTarget?.latestReport && (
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
                  download={previewTarget.latestReport.displayFilename}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#014C5E] px-3 text-xs font-medium text-white hover:bg-[#013A48]"
                >
                  <Download className="size-3.5" />
                  Download PDF
                </a>
              </>
            )}
            <Button type="button" variant="outline" onClick={() => setPreviewTarget(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
