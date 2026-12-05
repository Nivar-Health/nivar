"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Download,
  ExternalLink,
  FileHeart,
  LoaderCircle,
  Lock,
  ShieldCheck,
  TimerOff,
} from "lucide-react";
import { toast } from "sonner";
import { AdaptivePatientShell } from "@/components/app-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { trackCampReportViewed } from "@/lib/analytics";
import { API_BASE, ApiError, tokenStore } from "@/lib/api";
import { formatDateLong } from "@/lib/format";
import { requestJson } from "@/lib/http";
import { cn } from "@/lib/utils";
import { Surface } from "@/app/(product)/app/_components/shared";

interface TokenMetaPayload {
  bookingCode: string;
  societyName: string;
  campTitle: string;
  campDate: string;
  patientFirstName: string;
  displayFilename: string;
  uploadedAt: string | null;
  expiresAt: string;
  requiresPhoneVerification: boolean;
  registrationId: string | null;
}

export function CampTokenReportViewer({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState<TokenMetaPayload | null>(null);
  const [fatalError, setFatalError] = useState<{ kind: "expired" | "invalid" | "error"; message: string } | null>(null);

  const [phoneLast4, setPhoneLast4] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  // Clean up object URL on unmount or update
  useEffect(() => {
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  const fetchPdfBlob = useCallback(
    async (opts: { last4?: string; download?: boolean; filename?: string }) => {
      const authToken = tokenStore.get();
      const res = await fetch(`${API_BASE}/camp/reports/access/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          ...(opts.last4 ? { phoneLast4: opts.last4 } : {}),
          download: Boolean(opts.download),
        }),
      });

      if (!res.ok) {
        let msg = "Couldn't unlock your diagnostic report.";
        try {
          const errJson = (await res.json()) as {
            error?: string | { message?: string; code?: string };
            code?: string;
          };
          const errObj = errJson?.error && typeof errJson.error === "object" ? errJson.error : null;
          const errMsg = errObj?.message ?? (typeof errJson?.error === "string" ? errJson.error : null);
          const errCode = errObj?.code ?? errJson?.code ?? null;
          if (errMsg) msg = errMsg;
          if (errCode === "report_link_expired" || errCode === "report_link_revoked") {
            setFatalError({ kind: errCode === "report_link_expired" ? "expired" : "invalid", message: msg });
          }
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);

      if (opts.download) {
        const a = document.createElement("a");
        a.href = nextUrl;
        a.download = opts.filename || "Nivar-Health-Report.pdf";
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(nextUrl), 10_000);
        trackCampReportViewed({ campSlug: "token_link", action: "download" });
        return;
      }

      setPdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      trackCampReportViewed({ campSlug: "token_link", action: "view" });
    },
    [token],
  );

  useEffect(() => {
    const controller = new AbortController();
    const authToken = tokenStore.get();
    const headers = authToken ? { Authorization: `Bearer ${authToken}` } : undefined;

    requestJson<TokenMetaPayload>("GET", `/camp/reports/access/${encodeURIComponent(token)}`, undefined, {
      signal: controller.signal,
      headers,
    })
      .then((res) => {
        setMeta(res);
        setFatalError(null);
        if (!res.requiresPhoneVerification) {
          void fetchPdfBlob({ filename: res.displayFilename }).catch((err) => {
            setVerifyError(err instanceof Error ? err.message : "Couldn't load report PDF.");
          });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          if (err.code === "report_link_expired" || err.status === 403) {
            setFatalError({
              kind: "expired",
              message: err.message || "This secure report link has expired.",
            });
          } else if (err.status === 404) {
            setFatalError({
              kind: "invalid",
              message: "This secure report link is invalid or has been revoked.",
            });
          } else {
            setFatalError({ kind: "error", message: err.message });
          }
        } else {
          setFatalError({ kind: "error", message: "Couldn't reach Nivar Health right now." });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [fetchPdfBlob, token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifying || !meta) return;
    const clean = phoneLast4.replace(/\D/g, "").slice(0, 4);
    if (clean.length !== 4) {
      setVerifyError("Enter the last 4 digits of your registered mobile number.");
      return;
    }
    setVerifying(true);
    setVerifyError(null);
    try {
      await fetchPdfBlob({ last4: clean, filename: meta.displayFilename });
      toast.success("Report unlocked securely");
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Verification failed. Please try again.");
    } finally {
      setVerifying(false);
    }
  };

  const handleDownload = async () => {
    if (!meta) return;
    try {
      if (pdfUrl) {
        const a = document.createElement("a");
        a.href = pdfUrl;
        a.download = meta.displayFilename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        trackCampReportViewed({ campSlug: "token_link", action: "download" });
        return;
      }
      await fetchPdfBlob({
        last4: meta.requiresPhoneVerification ? phoneLast4 : undefined,
        download: true,
        filename: meta.displayFilename,
      });
    } catch (err) {
      toast.error("Couldn't download PDF", {
        description: err instanceof Error ? err.message : "Try again.",
      });
    }
  };

  return (
    <AdaptivePatientShell maxWidth="5xl" guestBadge="Secure Health Report">
      {loading ? (
        <div className="mx-auto max-w-lg space-y-4 py-6">
          <Skeleton className="h-14 w-14 rounded-2xl" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-44 rounded-3xl" />
        </div>
      ) : fatalError ? (
        <div className="mx-auto max-w-lg py-6">
          <Surface className="p-6 text-center sm:p-8">
            <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-warning-bg text-warning-ink">
              {fatalError.kind === "expired" ? <TimerOff className="size-7" aria-hidden /> : <Lock className="size-7" aria-hidden />}
            </span>
            <h1 className="mt-4 font-display text-2xl font-semibold text-foreground">
              {fatalError.kind === "expired" ? "This report link has expired" : "Report link unavailable"}
            </h1>
            <p className="mt-2 text-small text-foreground-2">{fatalError.message}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              Under India&apos;s DPDP Act, direct email &amp; WhatsApp report links expire automatically. Sign in to
              your Nivar Health account to access your reports anytime.
            </p>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <Link href="/login?next=%2Fapp%2Fbookings" className={cn(buttonVariants(), "h-11 rounded-full px-6 text-sm font-semibold")}>
                Sign in to View Reports
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </Surface>
        </div>
      ) : meta && !pdfUrl ? (
        <div className="mx-auto max-w-md py-4">
          <Surface className="overflow-hidden">
            <div className="bg-primary px-6 py-5 text-white">
              <div className="flex items-center gap-2 text-xs font-semibold text-mint-glow">
                <ShieldCheck className="size-4" aria-hidden />
                DPDP-Protected Diagnostic Report
              </div>
              <h1 className="mt-2 font-display text-xl font-semibold text-white">
                {meta.societyName} Health Camp Report
              </h1>
              <p className="mt-1 text-sm text-on-pine">
                For {meta.patientFirstName} · Booking ID <span className="font-mono font-semibold">{meta.bookingCode}</span>
              </p>
            </div>

            <form onSubmit={handleUnlock} className="space-y-4 p-6" noValidate>
              <p className="text-small text-foreground-2">
                Enter the <strong>last 4 digits</strong> of the mobile number used during camp registration to view and
                download your report securely.
              </p>

              <div className="space-y-1.5">
                <label htmlFor="camp-report-last4" className="text-sm font-semibold text-foreground">
                  Last 4 digits of mobile number
                </label>
                <Input
                  id="camp-report-last4"
                  type="tel"
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  value={phoneLast4}
                  onChange={(e) => {
                    setPhoneLast4(e.target.value.replace(/\D/g, "").slice(0, 4));
                    setVerifyError(null);
                  }}
                  placeholder="Last 4 digits"
                  className="tabular h-12 rounded-xl text-center font-mono text-xl tracking-[0.35em]"
                />
              </div>

              {verifyError && (
                <p role="alert" className="text-small font-medium text-destructive">
                  {verifyError}
                </p>
              )}

              <Button type="submit" disabled={verifying} className="h-12 w-full rounded-full text-small font-semibold">
                {verifying ? (
                  <>
                    <LoaderCircle className="size-4 animate-spin" aria-hidden /> Unlocking report…
                  </>
                ) : (
                  <>
                    <FileHeart className="size-4" aria-hidden /> View &amp; Download Report
                  </>
                )}
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                Link valid until {formatDateLong(meta.expiresAt)}. Zero diagnostic data is ever sent as an unencrypted
                email attachment.
              </p>
            </form>
          </Surface>
        </div>
      ) : meta && pdfUrl ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold text-primary uppercase">
                {meta.societyName} · Health Camp Report
              </p>
              <h1 className="font-display text-xl font-semibold text-foreground sm:text-2xl">
                Diagnostic Report · <span className="font-mono">{meta.bookingCode}</span>
              </h1>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void handleDownload()} className="h-11 rounded-full px-5 text-sm font-semibold">
                <Download className="size-4" aria-hidden />
                Download PDF
              </Button>
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: "outline" }), "h-11 rounded-full px-4 text-sm font-semibold")}
              >
                <ExternalLink className="size-4" aria-hidden />
                Open in new tab
              </a>
              {meta.registrationId && (
                <Link
                  href={`/app/camp/${meta.registrationId}`}
                  className={cn(buttonVariants({ variant: "outline" }), "h-11 rounded-full px-4 text-sm font-semibold")}
                >
                  Open Camp Pass
                </Link>
              )}
            </div>
          </div>

          <Surface className="overflow-hidden">
            <iframe
              src={pdfUrl}
              title={meta.displayFilename}
              className="h-[72dvh] w-full bg-white"
            />
          </Surface>

          <p className="text-center text-xs text-muted-foreground">
            Processed by our NABL-accredited partner lab · Saved as {meta.displayFilename}.
          </p>
        </div>
      ) : null}
    </AdaptivePatientShell>
  );
}
