"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bell,
  ChevronLeft,
  Clock,
  Download,
  ExternalLink,
  FileHeart,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trackCampReportViewed } from "@/lib/analytics";
import { API_BASE, ApiError, api, errorMessage, tokenStore } from "@/lib/api";
import type { PatientCampRegistrationDto } from "@/lib/camp-types";
import { formatDateLong } from "@/lib/format";
import { getSupabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { ErrorState, Surface } from "@/app/(product)/app/_components/shared";
import {
  CampEcgSection,
  CampPrescriptionsSection,
  CampVitalsGrid,
} from "../../_components/camp-pass-view";

async function freshAccessToken(): Promise<string | null> {
  let token = tokenStore.get();
  try {
    const { data } = await getSupabase().auth.getSession();
    if (data.session?.access_token) token = data.session.access_token;
  } catch {
    // fallback
  }
  return token;
}

export function CampReportViewer({ id }: { id: string }) {
  const [registration, setRegistration] = useState<PatientCampRegistrationDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [passNonce, setPassNonce] = useState(0);

  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  const loadPdfInline = useCallback(async (reg: PatientCampRegistrationDto) => {
    if (!reg.latestReport) return;
    setPdfLoading(true);
    setPdfError(null);
    try {
      const token = await freshAccessToken();
      const res = await fetch(`${API_BASE}/camp/registrations/${encodeURIComponent(reg.id)}/report`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) throw new Error("Couldn't load your diagnostic PDF right now.");
      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);
      setPdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      trackCampReportViewed({ campSlug: reg.campSlug, action: "view" });
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "Couldn't load the PDF report.");
    } finally {
      setPdfLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get<{ registration: PatientCampRegistrationDto }>(`/camp/registrations/${encodeURIComponent(id)}`, {
        signal: controller.signal,
      })
      .then((res) => {
        setRegistration(res.registration);
        setError(null);
        setErrorStatus(null);
        if (res.registration.latestReport) {
          void loadPdfInline(res.registration);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setErrorStatus(err instanceof ApiError ? err.status : null);
        setError(errorMessage(err, "Couldn't load this camp report."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, loadPdfInline, passNonce]);

  const reloadPass = () => {
    setLoading(true);
    setPassNonce((n) => n + 1);
  };

  const handleDownload = async () => {
    if (!registration?.latestReport || downloading) return;
    setDownloading(true);
    try {
      if (pdfUrl) {
        const a = document.createElement("a");
        a.href = pdfUrl;
        a.download = registration.latestReport.displayFilename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        trackCampReportViewed({ campSlug: registration.campSlug, action: "download" });
        return;
      }
      const token = await freshAccessToken();
      const res = await fetch(`${API_BASE}/camp/registrations/${encodeURIComponent(registration.id)}/report?download=1`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!res.ok) throw new Error("Couldn't download your report PDF right now.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = registration.latestReport.displayFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      trackCampReportViewed({ campSlug: registration.campSlug, action: "download" });
    } catch (err) {
      toast.error("Couldn't download PDF", { description: errorMessage(err) });
    } finally {
      setDownloading(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-9 w-36 rounded-full" />
        <Skeleton className="h-[65vh] rounded-2xl" />
      </div>
    );
  }

  if (!registration) {
    const gone = errorStatus === 404 || errorStatus === 403;
    return (
      <div className="space-y-4">
        <ErrorState
          title={errorStatus === 404 ? "Report not found" : "Couldn't load report"}
          message={gone ? "Check the link or open your report from My Bookings." : error}
          onRetry={gone ? undefined : reloadPass}
        />
        <Link
          href="/app/bookings"
          className={cn(buttonVariants({ variant: "outline" }), "h-11 w-full rounded-full text-sm font-semibold")}
        >
          Go to My Bookings
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 lg:-mx-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/app/camp/${registration.id}`}
          className="-ml-2 inline-flex h-10 items-center gap-1 rounded-full pr-3 pl-2 text-small font-medium text-foreground-2 hover:bg-muted hover:text-foreground focus-ring"
        >
          <ChevronLeft className="size-4" aria-hidden />
          Back to Camp Pass
        </Link>

        {registration.latestReport && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              className="h-10 rounded-full px-4 text-sm font-semibold"
            >
              {downloading ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download PDF
            </Button>
            {pdfUrl && (
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: "outline" }), "h-10 rounded-full px-4 text-sm font-semibold")}
              >
                <ExternalLink className="size-4" aria-hidden />
                Open Fullscreen
              </a>
            )}
          </div>
        )}
      </div>

      {/* Report Header Banner */}
      <Surface className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <ShieldCheck className="size-4" aria-hidden />
              {registration.societyName} · NABL-Accredited Diagnostic Report
            </p>
            <h1 className="mt-1 font-display text-xl font-semibold text-foreground sm:text-2xl">
              {registration.patientName}
            </h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Booking ID <span className="font-mono font-semibold text-foreground">{registration.bookingCode}</span> ·
              Customer ID <span className="font-mono font-semibold text-foreground">{registration.customerCode}</span>
              {!registration.dateTbd && registration.campDate ? ` · ${formatDateLong(registration.campDate)}` : ""}
            </p>
          </div>
          {registration.latestReport && (
            <span className="rounded-full bg-success-bg px-3 py-1 text-xs font-semibold text-success">
              v{registration.latestReport.version} · Ready
            </span>
          )}
        </div>
        {registration.latestReport?.doctorReviewNote && (
          <p className="mt-3 rounded-xl bg-aqua/50 px-3.5 py-2.5 text-sm text-ink">
            <strong>Doctor&apos;s note:</strong> {registration.latestReport.doctorReviewNote}
          </p>
        )}
      </Surface>

      {/* Signed Digital Prescriptions (Rx #1, Rx #2+) */}
      {registration.prescriptions && registration.prescriptions.length > 0 && (
        <CampPrescriptionsSection
          registrationId={registration.id}
          bookingCode={registration.bookingCode}
          prescriptions={registration.prescriptions}
        />
      )}

      {/* Separately Uploaded 12-Lead Smart ECG */}
      {registration.latestEcg && (
        <CampEcgSection registrationId={registration.id} ecg={registration.latestEcg} />
      )}

      {/* Recorded Camp Vitals paired right above the Lab Report */}
      {registration.vitals && <CampVitalsGrid vitals={registration.vitals} />}

      {/* Secure In-App PDF Viewer */}
      {!registration.latestReport ? (
        <Surface className="flex flex-col items-center px-6 py-10 text-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-aqua text-primary">
            <Clock className="size-7" aria-hidden />
          </span>
          <h2 className="mt-4 font-display text-xl font-semibold text-foreground">Your report is being processed</h2>
          <p className="mt-1.5 max-w-md text-small text-muted-foreground">
            {registration.status === "blood_drawn" || registration.status === "samples_in_lab"
              ? "Your samples are being processed at our NABL-accredited partner lab. Your digital report will be sent on WhatsApp and appear right here within 12–24 hours."
              : "Once your sample is collected and processed at our NABL-accredited partner lab, your PDF report will appear right here."}
          </p>
          <Link
            href={`/app/camp/${registration.id}`}
            className={cn(buttonVariants({ variant: "outline" }), "mt-5 h-11 rounded-full px-5 text-sm font-semibold")}
          >
            View Live Camp Pass
          </Link>
        </Surface>
      ) : pdfLoading ? (
        <Surface className="flex flex-col items-center justify-center gap-3 py-16">
          <LoaderCircle className="size-7 animate-spin text-primary" aria-hidden />
          <p className="text-sm text-muted-foreground">Decrypting &amp; loading your diagnostic report…</p>
        </Surface>
      ) : pdfError ? (
        <ErrorState
          title="Couldn't preview the PDF inline"
          message={pdfError}
          onRetry={() => void loadPdfInline(registration)}
        />
      ) : pdfUrl ? (
        <Surface className="overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              <FileHeart className="size-4 text-primary" aria-hidden />
              {registration.latestReport.displayFilename}
            </span>
            <span>Private &amp; DPDP-protected</span>
          </div>
          <iframe
            src={pdfUrl}
            title={registration.latestReport.displayFilename}
            className="h-[74dvh] w-full bg-white"
          />
        </Surface>
      ) : null}

      {/* Post-Camp Home-Visit Waitlist CTA */}
      <Surface className="flex flex-col items-start justify-between gap-4 border-primary/25 bg-aqua/40 p-5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-white">
            <Bell className="size-5" aria-hidden />
          </span>
          <div>
            <p className="text-small font-semibold text-foreground">
              Want Nivar Registered Nurses at your door in {registration.societyName}?
            </p>
            <p className="mt-0.5 text-xs text-foreground-2">
              Questions about your report, or interested in home check-ups, Smart ECG &amp; doctor video consults?
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/book?mode=callback&need=Camp%20Report%20Doctor%20Follow-Up"
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-white hover:bg-primary-hover focus-ring"
          >
            Request Doctor Follow-Up
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
          <Link
            href="/book"
            className="inline-flex h-10 items-center rounded-full border border-primary/30 bg-card px-4 text-xs font-semibold text-primary hover:bg-white focus-ring"
          >
            Home Visits Waitlist
          </Link>
        </div>
      </Surface>
    </div>
  );
}
