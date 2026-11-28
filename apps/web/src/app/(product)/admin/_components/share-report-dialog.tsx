"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Link2, Loader2, MessageCircle, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

interface ShareResponse {
  token: string;
  sharePath: string;
  shareUrl: string;
  whatsappUrl: string | null;
  copyMessage: string;
  expiresAt: string;
  verificationHint: string;
}

/**
 * DPDP-Safe Report Share Modal (`POST /api/bookings/[id]/report/share`).
 * Generates a 30-min expiring zero-PHI link requiring 4-digit birth year verification,
 * with graceful Copy Link / Copy Message fallback when WhatsApp env is unset (Tweak #5).
 */
export function ShareReportDialog({
  bookingId,
  bookingCode,
  open,
  onOpenChange,
}: {
  bookingId: string;
  bookingCode: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [data, setData] = useState<ShareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"link" | "msg" | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const ctrl = new AbortController();
    Promise.resolve().then(() => {
      if (active) {
        setLoading(true);
        setError(null);
      }
    });
    api
      .post<ShareResponse>(`/bookings/${bookingId}/report/share`, {}, { signal: ctrl.signal })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active && !ctrl.signal.aborted) setError(errorMessage(err, "Couldn't generate share link."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [open, bookingId]);

  const copy = async (text: string, field: "link" | "msg") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      toast.success(field === "link" ? "Secure link copied" : "Non-PHI message copied");
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      toast.error("Couldn't copy to clipboard");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-5 sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="size-4 text-primary" />
            Share DPDP-Safe Report ({bookingCode})
          </DialogTitle>
          <DialogDescription>
            Zero clinical PHI is placed in WhatsApp or SMS text. Recipient must verify with the patient&apos;s 4-digit birth year before viewing or downloading.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-primary" />
            Minting 30-minute expiring link...
          </div>
        ) : error ? (
          <p className="rounded-lg border border-danger/30 bg-danger-bg px-3 py-2 text-xs text-danger">{error}</p>
        ) : data ? (
          <div className="grid gap-3">
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs">
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <span className="font-medium text-foreground">Expiring portal URL</span>
                <span>Expires {formatDateTime(data.expiresAt)}</span>
              </div>
              <p className="mt-1.5 break-all font-mono text-[11.5px] text-primary">{data.shareUrl}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Secondary verification: <strong className="text-foreground">{data.verificationHint}</strong>
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-3 text-xs">
              <div className="font-medium text-muted-foreground">Zero-PHI patient message</div>
              <p className="mt-1 leading-relaxed text-foreground">{data.copyMessage}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => copy(data.shareUrl, "link")}>
                {copiedField === "link" ? <Check className="size-3.5 text-success" /> : <Link2 className="size-3.5" />}
                Copy Link
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => copy(data.copyMessage, "msg")}>
                {copiedField === "msg" ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
                Copy Message
              </Button>
              {data.whatsappUrl && (
                <a
                  href={data.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ size: "sm" }), "bg-whatsapp text-whatsapp-ink hover:bg-whatsapp-hover")}
                >
                  <MessageCircle className="size-3.5" />
                  Share on WhatsApp
                </a>
              )}
            </div>
          </div>
        ) : null}

        <DialogFooter className="-mx-5 -mb-5 px-5">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
