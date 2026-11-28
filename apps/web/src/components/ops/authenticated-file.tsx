"use client";

import { useEffect, useState } from "react";
import { Download, ExternalLink, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { API_BASE, tokenStore } from "@/lib/api";
import { getSupabase } from "@/lib/supabase";

async function resolveAccessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session?.access_token ?? tokenStore.get();
  } catch {
    return tokenStore.get();
  }
}

/** Fetches an authenticated binary file from `GET /api/files/[id]` (writes DPDP audit log server-side). */
export async function fetchAuthorizedFile(
  fileId: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob; contentType: string; filename: string }> {
  const token = await resolveAccessToken();
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: "GET",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    signal,
    cache: "no-store",
  });
  if (!res.ok) {
    let msg = `Could not load file (${res.status})`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json?.error?.message) msg = json.error.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const contentType = res.headers.get("content-type") || blob.type || "application/octet-stream";
  const disp = res.headers.get("content-disposition") || "";
  const match = /filename="?([^"]+)"?/i.exec(disp);
  const filename = match?.[1] || `nivar-file-${fileId.slice(0, 8)}`;
  return { blob, contentType, filename };
}

/** Trigger an immediate authenticated browser download for a prescription or signed report PDF. */
export function DownloadFileButton({
  fileId,
  label = "Download PDF",
  variant = "outline",
  size = "sm",
  className,
}: {
  fileId: string;
  label?: string;
  variant?: "default" | "outline" | "secondary" | "ghost";
  size?: "sm" | "default";
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  const onDownload = async () => {
    setBusy(true);
    try {
      const { blob, filename } = await fetchAuthorizedFile(fileId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      toast.error("Couldn't download file", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button type="button" variant={variant} size={size} onClick={onDownload} disabled={busy} className={className}>
      {busy ? <Loader2 className="animate-spin" /> : <Download />}
      {label}
    </Button>
  );
}

/** Modal previewing an authenticated prescription image or PDF via `GET /api/files/[id]`. */
export function FilePreviewDialog({
  fileId,
  title = "Attached prescription",
  description = "Accessed securely over authenticated stream · logged in DPDP audit trail.",
  open,
  onOpenChange,
}: {
  fileId: string | null;
  title?: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, setState] = useState<{
    fileId: string | null;
    url: string | null;
    contentType: string;
    filename: string;
    error: string | null;
  }>({
    fileId: null,
    url: null,
    contentType: "",
    filename: "",
    error: null,
  });

  useEffect(() => {
    if (!open || !fileId) return;
    const controller = new AbortController();
    let createdUrl: string | null = null;
    fetchAuthorizedFile(fileId, controller.signal)
      .then(({ blob, contentType, filename }) => {
        createdUrl = URL.createObjectURL(blob);
        setState({ fileId, url: createdUrl, contentType, filename, error: null });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState({
          fileId,
          url: null,
          contentType: "",
          filename: "",
          error: err instanceof Error ? err.message : "Couldn't load attachment.",
        });
      });
    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, fileId]);

  const current = open && fileId && state.fileId === fileId ? state : null;
  const loading = open && Boolean(fileId) && !current;
  const isImage = current?.contentType.startsWith("image/");
  const isPdf = current?.contentType.includes("pdf");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-5 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <FileText className="size-4 text-primary" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-64 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/30">
          {loading ? (
            <div className="flex flex-col items-center gap-2 py-12 text-xs text-muted-foreground">
              <Loader2 className="size-5 animate-spin text-primary" />
              Loading secure file...
            </div>
          ) : current?.error ? (
            <div className="px-6 py-10 text-center text-sm text-destructive">{current.error}</div>
          ) : current?.url && isImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={current.url}
              alt={current.filename || "Prescription"}
              className="max-h-[65dvh] w-auto object-contain"
            />
          ) : current?.url && isPdf ? (
            <iframe
              src={current.url}
              title={current.filename || "PDF Preview"}
              className="h-[65dvh] w-full bg-card"
            />
          ) : current?.url ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center">
              <FileText className="size-10 text-muted-foreground" />
              <p className="text-sm font-medium">{current.filename}</p>
              <a
                href={current.url}
                download={current.filename}
                className="text-xs font-medium text-primary hover:underline"
              >
                Click to download attachment
              </a>
            </div>
          ) : null}
        </div>

        <DialogFooter className="-mx-5 -mb-5 px-5">
          {current?.url && (
            <>
              <a
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                <ExternalLink className="size-3.5" />
                Open in tab
              </a>
              <a
                href={current.url}
                download={current.filename}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <Download className="size-3.5" />
                Download
              </a>
            </>
          )}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
