"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Camera, CheckCircle2, FileText, LoaderCircle, RefreshCw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { API_BASE, tokenStore } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface UploadedRx {
  fileId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt?: string;
  previewUrl?: string | null;
  compressedFromBytes?: number | null;
}

const MAX_IMAGE_DIMENSION = 1600;
const TARGET_IMAGE_BYTES = Math.round(1.8 * 1024 * 1024); // 1.8 MB target before upload
const MAX_SERVER_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB server cap
const MAX_SERVER_PDF_BYTES = 5 * 1024 * 1024; // 5 MB server cap
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function rxSizeBucket(bytes: number): "<500kb" | "500kb-2mb" | ">2mb" {
  if (bytes < 500 * 1024) return "<500kb";
  if (bytes <= 2 * 1024 * 1024) return "500kb-2mb";
  return ">2mb";
}

async function decodeImage(file: File): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement loader
    }
  }
  const url = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not read image"));
    el.src = url;
  });
  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    cleanup: () => URL.revokeObjectURL(url),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), mimeType, quality));
}

/**
 * Downscales camera/gallery prescription photos to max 1600px and JPEG/WebP quality 0.78
 * (stepping down quality if needed to hit <= 1.8 MB) before sending to /api/files/prescription.
 */
async function preparePrescriptionFile(file: File): Promise<{ blob: Blob; filename: string; mimeType: string; compressedFromBytes: number | null }> {
  const rawType = (file.type || "").toLowerCase();
  const isPdf = rawType === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  if (isPdf) {
    if (file.size > MAX_SERVER_PDF_BYTES) {
      throw new Error(`PDF is ${formatBytes(file.size)}. Please choose a PDF under 5 MB.`);
    }
    return {
      blob: file,
      filename: file.name || "prescription.pdf",
      mimeType: "application/pdf",
      compressedFromBytes: null,
    };
  }

  const isImage = rawType.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
  if (!isImage) {
    throw new Error("Please attach a prescription photo (JPG, PNG, WebP) or PDF.");
  }

  try {
    const decoded = await decodeImage(file);
    try {
      const longest = Math.max(decoded.width, decoded.height, 1);
      const scale = longest > MAX_IMAGE_DIMENSION ? MAX_IMAGE_DIMENSION / longest : 1;
      const targetW = Math.max(1, Math.round(decoded.width * scale));
      const targetH = Math.max(1, Math.round(decoded.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");

      // Paint white backdrop so transparent PNGs stay readable on paper/PDFs
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      decoded.draw(ctx, targetW, targetH);

      const qualities = [0.78, 0.64, 0.5];
      let bestBlob: Blob | null = null;
      let chosenMime = "image/jpeg";

      for (const q of qualities) {
        const candidate = await canvasToBlob(canvas, "image/jpeg", q);
        if (candidate) {
          bestBlob = candidate;
          chosenMime = "image/jpeg";
          if (candidate.size <= TARGET_IMAGE_BYTES) break;
        }
      }

      if (!bestBlob) throw new Error("Compression failed");
      if (bestBlob.size > MAX_SERVER_IMAGE_BYTES) {
        throw new Error(`Image is still ${formatBytes(bestBlob.size)} after compression. Please crop or take a closer photo.`);
      }

      const base = (file.name || "prescription").replace(/\.[^.]+$/, "");
      return {
        blob: bestBlob,
        filename: `${base}.jpg`,
        mimeType: chosenMime,
        compressedFromBytes: file.size > bestBlob.size + 10_000 ? file.size : null,
      };
    } finally {
      decoded.cleanup();
    }
  } catch (err) {
    // If client already supplied a valid, compact image and canvas decoding failed, upload as-is
    if (ALLOWED_TYPES.has(rawType) && file.size <= MAX_SERVER_IMAGE_BYTES) {
      return {
        blob: file,
        filename: file.name || "prescription.jpg",
        mimeType: rawType,
        compressedFromBytes: null,
      };
    }
    throw err instanceof Error ? err : new Error("Could not process this image. Please try a JPG, PNG, or PDF.");
  }
}

export function RxUploader({
  value,
  onChange,
  compact = false,
  flow,
  label = "Doctor's prescription (photo or PDF)",
  helper = "Take a clear photo or upload JPG, PNG, WebP, or PDF (auto-compressed for fast upload).",
  id,
}: {
  value: UploadedRx | null;
  onChange: (rx: UploadedRx | null) => void;
  compact?: boolean;
  flow?: string;
  label?: string;
  helper?: string;
  id?: string;
}) {
  const uid = useId();
  const fieldId = id ?? `${uid}-rx`;
  const resolvedFlow = flow ?? (compact ? "booking_optional" : "rx_quote");
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<"compressing" | "uploading" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [honeypot, setHoneypot] = useState("");

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  const clearPreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file || busy) return;
    setError(null);
    setBusy(true);
    setStage("compressing");
    try {
      const prepared = await preparePrescriptionFile(file);
      setStage("uploading");

      const form = new FormData();
      form.append("file", prepared.blob, prepared.filename);
      form.append("website", honeypot);

      const headers: Record<string, string> = {};
      const token = tokenStore.get();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`${API_BASE}/files/prescription`, {
        method: "POST",
        headers,
        body: form,
      });

      const data = (await res.json().catch(() => null)) as
        | { fileId?: string; filename?: string; mimeType?: string; sizeBytes?: number; expiresAt?: string; error?: { message?: string } }
        | null;

      if (!res.ok || !data?.fileId) {
        throw new Error(data?.error?.message || "Couldn't upload prescription right now. Please try again.");
      }

      clearPreview();
      const previewUrl = prepared.mimeType.startsWith("image/") ? URL.createObjectURL(prepared.blob) : null;
      previewUrlRef.current = previewUrl;

      const uploadedMime = data.mimeType || prepared.mimeType;
      const uploadedSize = data.sizeBytes ?? prepared.blob.size;

      trackEvent(ANALYTICS_EVENTS.RX_UPLOADED, {
        mime_type: uploadedMime,
        size_bucket: rxSizeBucket(uploadedSize),
        flow: resolvedFlow,
      });

      onChange({
        fileId: data.fileId,
        filename: data.filename || prepared.filename,
        mimeType: uploadedMime,
        sizeBytes: uploadedSize,
        expiresAt: data.expiresAt,
        previewUrl,
        compressedFromBytes: prepared.compressedFromBytes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't upload this file. Please try again.");
    } finally {
      setBusy(false);
      setStage(null);
      if (galleryRef.current) galleryRef.current.value = "";
      if (cameraRef.current) cameraRef.current.value = "";
    }
  };

  const remove = () => {
    clearPreview();
    setError(null);
    onChange(null);
  };

  return (
    <div className="space-y-2.5">
      {/* Hidden honeypot for automated bots */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        value={honeypot}
        onChange={(e) => setHoneypot(e.target.value)}
        aria-hidden="true"
        className="sr-only"
      />
      <input
        ref={galleryRef}
        id={fieldId}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={(e) => void handleFile(e.target.files?.[0])}
        className="sr-only"
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleFile(e.target.files?.[0])}
        className="sr-only"
      />

      {value ? (
        <div className="rounded-2xl border border-primary/40 bg-card p-3.5 shadow-soft">
          <div className="flex items-start gap-3.5">
            {value.previewUrl ? (
              <div className="relative size-16 shrink-0 overflow-hidden rounded-xl border border-border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={value.previewUrl} alt="Uploaded prescription preview" className="size-full object-cover" />
              </div>
            ) : (
              <span className="grid size-14 shrink-0 place-items-center rounded-xl border border-border bg-muted text-primary">
                <FileText className="size-6" aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-small font-semibold text-success">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden /> Prescription attached
              </p>
              <p className="mt-0.5 truncate text-small font-medium text-foreground">{value.filename}</p>
              <p className="tabular mt-0.5 text-sm text-muted-foreground">
                {formatBytes(value.sizeBytes)}
                {value.compressedFromBytes ? ` (optimised from ${formatBytes(value.compressedFromBytes)})` : ""}
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => galleryRef.current?.click()}
              className="h-10 rounded-full px-4 text-sm font-semibold"
            >
              <RefreshCw className="size-3.5" aria-hidden /> Replace file
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={remove}
              className="h-10 rounded-full px-3 text-sm font-medium text-foreground-2 hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden /> Remove
            </Button>
          </div>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFile(e.dataTransfer.files?.[0]);
          }}
          className={cn(
            "rounded-2xl border-2 border-dashed bg-card text-center transition-colors",
            compact ? "p-4" : "p-5 sm:p-6",
            dragOver ? "border-primary bg-accent/60" : "border-input/70 hover:border-primary/60",
          )}
        >
          {busy ? (
            <div className="flex flex-col items-center gap-2 py-4" aria-live="polite">
              <LoaderCircle className="size-7 animate-spin text-primary" aria-hidden />
              <p className="text-small font-semibold text-foreground">
                {stage === "compressing" ? "Optimising photo for quick upload…" : "Uploading securely…"}
              </p>
              <p className="text-sm text-muted-foreground">Encrypted & accessible only to your Nivar care team.</p>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-accent text-primary">
                <Upload className="size-5" aria-hidden />
              </span>
              <p className="mt-3 text-base font-semibold text-foreground">{label}</p>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">{helper}</p>
              <div className="mt-4 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <Button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  className="h-12 rounded-full px-5 text-small font-semibold sm:h-11"
                >
                  <Camera className="size-4" aria-hidden /> Take photo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => galleryRef.current?.click()}
                  className="h-12 rounded-full px-5 text-small font-semibold sm:h-11"
                >
                  <Upload className="size-4" aria-hidden /> Choose from gallery / PDF
                </Button>
              </div>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-caption text-muted-foreground">
                <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
                Private &amp; DPDP-protected · Auto-deleted if not booked
              </p>
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-danger-bg px-3.5 py-2.5 text-small font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
