"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  MessageCircle,
  Monitor,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Tablet,
  Tent,
  Trash2,
  UsersRound,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, errorMessage } from "@/lib/api";
import {
  validateSafeQrDestination,
  type DynamicQrAnalyticsDto,
  type DynamicQrLinkDto,
  type DynamicQrTargetType,
} from "@/lib/camp-types";
import { formatNumber } from "@/lib/format";
import { generateQrDataUri, generateQrMatrix, generateQrSvg } from "@/lib/qr";
import { SITE } from "@/lib/site-facts";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader, Panel } from "../../_components/admin-ui";
import { KpiCard } from "../../_components/dashboard-charts";

interface CampOption {
  id: string;
  slug: string;
  title: string;
  campDate: string;
  status: string;
}

interface QrListResponse {
  qrs: DynamicQrLinkDto[];
  camps: CampOption[];
  siteOrigin: string;
}

interface QrDetailResponse {
  qr: DynamicQrLinkDto;
  analytics: DynamicQrAnalyticsDto;
  siteOrigin: string;
}

const DEFAULT_WHATSAPP_PHONE = "9538942727";
const DEFAULT_WHATSAPP_MESSAGE =
  "Hi Nivar Health! I scanned the banner at Salarpuria Sanctity Health Camp (Sun, 6 Dec). I'd like to book my Free 5-Parameter Vitals, Free ECG, Free CBC / subsidized tests & Free Doctor Consult.";

const PLACEMENT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "canopy_banner", label: "Canopy Banner" },
  { value: "standee", label: "Standee" },
  { value: "lobby_poster", label: "Lobby Poster" },
  { value: "flyer", label: "Handout / Flyer" },
  { value: "table_tent", label: "Desk Table Tent" },
  { value: "digital", label: "WhatsApp / Digital Share" },
];

const TARGET_META: Record<
  DynamicQrTargetType,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  whatsapp: {
    label: "WhatsApp Business",
    shortLabel: "WhatsApp",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  camp_registration: {
    label: "Camp Registration",
    shortLabel: "Camp Reg",
    badgeClass: "border-teal-200 bg-teal-50 text-teal-800",
  },
  url: {
    label: "Custom URL",
    shortLabel: "Custom URL",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
};

const INK = "var(--chart-1)";
const SIGNAL = "var(--chart-2)";

function labelPlacement(placement: string): string {
  const found = PLACEMENT_OPTIONS.find((p) => p.value === placement);
  if (found) return found.label;
  return placement.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function slugifyInput(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 49);
}

function formatIstStamp(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

function formatDayShort(yyyyMmDd: string): string {
  const d = new Date(`${yyyyMmDd}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return yyyyMmDd;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  }).format(d);
}

function labelOs(os: string): string {
  switch (os.toLowerCase()) {
    case "ios":
      return "iOS (iPhone / iPad)";
    case "android":
      return "Android";
    case "macos":
      return "macOS";
    case "windows":
      return "Windows";
    default:
      return "Other";
  }
}

function labelDevice(device: string): string {
  switch (device.toLowerCase()) {
    case "mobile":
      return "Mobile";
    case "tablet":
      return "Tablet";
    case "desktop":
      return "Desktop";
    case "bot":
      return "Preview Bot";
    default:
      return "Unknown";
  }
}

/** Canonical print URL: always uses production HTTPS origin for physical banners. */
function buildCanonicalShortUrl(slug: string, siteOrigin: string): string {
  const base = (siteOrigin || SITE.url).replace(/\/+$/, "");
  return `${base}/q/${slug}`;
}

/** Triggers infinite-DPI vector SVG download suitable for banners, standees & hoardings. */
function downloadPrintSvg(slug: string, shortUrl: string): void {
  const svg = generateQrSvg(shortUrl, {
    ecc: "H",
    quietZone: 4,
    size: 1200,
    darkColor: "#013A48",
    lightColor: "#FFFFFF",
    ariaLabel: `Nivar Health Dynamic Banner QR (${shortUrl})`,
  });
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = `nivar-qr-${slug}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

/**
 * Renders a razor-sharp 1200x1200 print PNG directly from the ISO QR bit-matrix onto an
 * HTML5 Canvas with >= 4-module white quiet zone and clean caption footer.
 */
function downloadPrintPng(slug: string, shortUrl: string): void {
  const size = 1200;
  const qr = generateQrMatrix(shortUrl, { ecc: "H" });
  const quietZone = 4;
  const totalModules = qr.size + quietZone * 2;

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    toast.error("Canvas is unavailable in this browser.");
    return;
  }

  // Pure white print background
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, size, size);

  // Reserve clean 112px footer for permanent short URL caption while keeping >=4-module quiet zone
  const footerHeight = 112;
  const qrArea = size - footerHeight - 24;
  const modulePx = Math.floor(qrArea / totalModules);
  const drawnSize = modulePx * totalModules;
  const offsetX = Math.floor((size - drawnSize) / 2);
  const offsetY = Math.floor((qrArea - drawnSize) / 2) + 20;

  ctx.fillStyle = "#013A48";
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c] === 1) {
        ctx.fillRect(
          offsetX + (c + quietZone) * modulePx,
          offsetY + (r + quietZone) * modulePx,
          modulePx,
          modulePx,
        );
      }
    }
  }

  // Subtle divider & clean caption
  const captionY = size - footerHeight + 18;
  ctx.strokeStyle = "#DCE5E7";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(96, captionY);
  ctx.lineTo(size - 96, captionY);
  ctx.stroke();

  ctx.fillStyle = "#013A48";
  ctx.textAlign = "center";
  ctx.font = "700 28px system-ui, -apple-system, sans-serif";
  ctx.fillText("NIVAR HEALTH · SCAN TO CONNECT", size / 2, captionY + 42);

  ctx.fillStyle = "#016A80";
  ctx.font = "600 24px ui-monospace, SFMono-Regular, Menlo, monospace";
  const displayUrl = shortUrl.replace(/^https?:\/\//i, "");
  ctx.fillText(displayUrl, size / 2, captionY + 78);

  canvas.toBlob((blob) => {
    if (!blob) {
      toast.error("Could not generate PNG image.");
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = `nivar-qr-${slug}-1200px.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  }, "image/png");
}

// ---------------------------------------------------------------------------
// Keyed Destination Editor (remounts per selected QR -> zero useEffect setState)
// ---------------------------------------------------------------------------
function QrDestinationEditor({
  qr,
  camps,
  siteOrigin,
  onSaved,
  onRequestDelete,
}: {
  qr: DynamicQrLinkDto;
  camps: CampOption[];
  siteOrigin: string;
  onSaved: (updated: DynamicQrLinkDto) => void;
  onRequestDelete: (qr: DynamicQrLinkDto) => void;
}) {
  const [title, setTitle] = useState(qr.title);
  const [description, setDescription] = useState(qr.description);
  const [placement, setPlacement] = useState(qr.placement || "canopy_banner");
  const [campId, setCampId] = useState<string>(qr.campId ?? "");
  const [targetType, setTargetType] = useState<DynamicQrTargetType>(qr.targetType);
  const [whatsappPhone, setWhatsappPhone] = useState(qr.whatsappPhone ?? DEFAULT_WHATSAPP_PHONE);
  const [whatsappMessage, setWhatsappMessage] = useState(qr.whatsappMessage ?? "");
  const [destinationUrl, setDestinationUrl] = useState(qr.destinationUrl ?? "");
  const [isActive, setIsActive] = useState(qr.isActive);
  const [saving, setSaving] = useState(false);

  const selectedCamp = useMemo(
    () => camps.find((c) => c.id === campId) ?? null,
    [camps, campId],
  );

  const previewValidation = useMemo(
    () =>
      validateSafeQrDestination({
        targetType,
        whatsappPhone: targetType === "whatsapp" ? whatsappPhone : null,
        whatsappMessage: targetType === "whatsapp" ? whatsappMessage : "",
        destinationUrl: targetType === "url" ? destinationUrl : null,
        campSlug: selectedCamp?.slug ?? qr.campSlug ?? "salarpuria-sanctity",
        slug: qr.slug,
        siteOrigin,
      }),
    [targetType, whatsappPhone, whatsappMessage, destinationUrl, selectedCamp, qr.campSlug, qr.slug, siteOrigin],
  );

  const isDirty =
    title.trim() !== qr.title ||
    description.trim() !== qr.description ||
    placement !== qr.placement ||
    (campId || null) !== qr.campId ||
    targetType !== qr.targetType ||
    (whatsappPhone.replace(/\D/g, "").slice(-10) || "") !== (qr.whatsappPhone ?? "") ||
    whatsappMessage.trim() !== (qr.whatsappMessage ?? "") ||
    (destinationUrl.trim() || null) !== (qr.destinationUrl ?? null) ||
    isActive !== qr.isActive;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!previewValidation.ok) {
      toast.error(previewValidation.error);
      return;
    }
    setSaving(true);
    try {
      const res = await api.patch<{ qr: DynamicQrLinkDto }>(`/admin/qr/${qr.id}`, {
        title: title.trim(),
        description: description.trim(),
        placement,
        campId: campId || null,
        targetType,
        whatsappPhone: whatsappPhone.trim() || null,
        whatsappMessage: whatsappMessage.trim(),
        destinationUrl: destinationUrl.trim() || null,
        isActive,
      });
      toast.success("QR destination updated live — takes effect immediately!");
      onSaved(res.qr);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel
      title="Live Destination Editor"
      description="Change where this printed QR sends residents anytime — zero reprinting needed."
      icon={<Link2 />}
      action={
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
              isActive
                ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                : "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                isActive ? "bg-emerald-600" : "bg-amber-500",
              )}
            />
            {isActive ? "Active" : "Paused"}
          </span>
          <Switch
            checked={isActive}
            onCheckedChange={(checked) => setIsActive(checked)}
            aria-label="Toggle QR active status"
          />
        </div>
      }
      bodyClassName="p-5"
    >
      <form onSubmit={handleSave} className="space-y-5">
        {!isActive && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <p>
              <strong>QR is paused.</strong> Anyone scanning the printed banner will gracefully land on{" "}
              <code className="font-mono">/camp/salarpuria-sanctity</code> instead of a 404 page.
            </p>
          </div>
        )}

        {/* 3-way target selector */}
        <div className="space-y-2">
          <Label className="text-xs font-semibold text-foreground">Destination Type</Label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(
              [
                {
                  id: "whatsapp",
                  title: "WhatsApp Business",
                  sub: "Number + pre-filled message",
                  icon: MessageCircle,
                },
                {
                  id: "camp_registration",
                  title: "Camp Registration",
                  sub: "Direct slot & test booking",
                  icon: Tent,
                },
                {
                  id: "url",
                  title: "Custom URL",
                  sub: "HTTPS or internal /path",
                  icon: Globe,
                },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = targetType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTargetType(opt.id)}
                  className={cn(
                    "flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all",
                    active
                      ? "border-[#014C5E] bg-[#014C5E]/[0.06] ring-1 ring-[#014C5E]/25"
                      : "border-border bg-background hover:border-foreground/25",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg",
                      active ? "bg-[#014C5E] text-white" : "bg-muted text-muted-foreground",
                    )}
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-foreground">{opt.title}</span>
                    <span className="block text-[11px] text-muted-foreground">{opt.sub}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Target-specific fields */}
        {targetType === "whatsapp" && (
          <div className="space-y-3.5 rounded-xl border border-emerald-200/70 bg-emerald-50/30 p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="qr-wa-phone" className="text-xs">
                  WhatsApp Business Number (10-digit Indian mobile)
                </Label>
                <div className="flex items-center gap-2">
                  <span className="flex h-9 items-center rounded-md border border-border bg-muted/60 px-2.5 font-mono text-xs text-muted-foreground">
                    +91
                  </span>
                  <Input
                    id="qr-wa-phone"
                    value={whatsappPhone}
                    onChange={(e) => setWhatsappPhone(e.target.value)}
                    placeholder="9538942727"
                    className="font-mono"
                    maxLength={16}
                  />
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setWhatsappPhone(DEFAULT_WHATSAPP_PHONE)}
                className="shrink-0"
              >
                Use Nivar Business (9538942727)
              </Button>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="qr-wa-msg" className="text-xs">
                  Pre-Filled Resident Message
                </Label>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {whatsappMessage.trim().length}/1000
                </span>
              </div>
              <Textarea
                id="qr-wa-msg"
                rows={3}
                value={whatsappMessage}
                onChange={(e) => setWhatsappMessage(e.target.value)}
                placeholder="Hi Nivar Health! I scanned the banner..."
                maxLength={1000}
              />
            </div>
          </div>
        )}

        {targetType === "camp_registration" && (
          <div className="space-y-2 rounded-xl border border-teal-200/70 bg-teal-50/30 p-4">
            <Label htmlFor="qr-camp-target" className="text-xs">
              Target Health Camp Page
            </Label>
            <select
              id="qr-camp-target"
              value={campId}
              onChange={(e) => setCampId(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <option value="">Salarpuria Sanctity (default fallback)</option>
              {camps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} (/camp/{c.slug})
                </option>
              ))}
            </select>
            <p className="text-[11px] text-muted-foreground">
              Automatically appends <code className="font-mono">?src=qr_{qr.slug}</code> for source attribution in Camp Analytics.
            </p>
          </div>
        )}

        {targetType === "url" && (
          <div className="space-y-2 rounded-xl border border-amber-200/70 bg-amber-50/30 p-4">
            <Label htmlFor="qr-custom-url" className="text-xs">
              Destination URL (strictly HTTPS or relative internal <code className="font-mono">/path</code>)
            </Label>
            <Input
              id="qr-custom-url"
              value={destinationUrl}
              onChange={(e) => setDestinationUrl(e.target.value)}
              placeholder="https://www.nivarhealth.com/camp/salarpuria-sanctity"
              className="font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Open-redirect &amp; XSS protection strictly blocks <code className="font-mono">javascript:</code>,{" "}
              <code className="font-mono">data:</code>, protocol-relative <code className="font-mono">{"//"}</code>, and insecure HTTP links.
            </p>
          </div>
        )}

        {/* Live resolved preview */}
        <div
          className={cn(
            "rounded-xl border px-3.5 py-2.5 text-xs",
            previewValidation.ok
              ? "border-emerald-200/80 bg-emerald-50/40 text-emerald-950"
              : "border-destructive/40 bg-destructive/5 text-destructive",
          )}
        >
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            {previewValidation.ok ? (
              <>
                <CheckCircle2 className="size-3.5 text-emerald-600" />
                <span>Live Resolved Redirect Target (HTTP 307 · no-store)</span>
              </>
            ) : (
              <>
                <ShieldAlert className="size-3.5" />
                <span>Destination Blocked by Security Validator</span>
              </>
            )}
          </div>
          {previewValidation.ok ? (
            <p className="break-all font-mono text-[11.5px] leading-relaxed text-emerald-900/90">
              {previewValidation.resolvedUrl.startsWith("/")
                ? `${siteOrigin}${previewValidation.resolvedUrl}`
                : previewValidation.resolvedUrl}
            </p>
          ) : (
            <p className="text-xs">{previewValidation.error}</p>
          )}
        </div>

        {/* Metadata fields */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="qr-title" className="text-xs">
              Label / Title
            </Label>
            <Input
              id="qr-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={140}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="qr-placement" className="text-xs">
              Physical Placement
            </Label>
            <select
              id="qr-placement"
              value={placement}
              onChange={(e) => setPlacement(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {PLACEMENT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="qr-desc" className="text-xs">
              Internal Description / Notes
            </Label>
            <Input
              id="qr-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Where is this QR printed or displayed?"
              maxLength={500}
            />
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onRequestDelete(qr)}
          >
            <Trash2 className="mr-1.5 size-3.5" />
            Delete QR
          </Button>
          <div className="flex items-center gap-2">
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              Slug <code className="font-mono">/q/{qr.slug}</code> is locked for print safety
            </span>
            <Button type="submit" disabled={saving || !previewValidation.ok || !isDirty}>
              {saving ? (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <Save className="mr-1.5 size-4" />
              )}
              Save Changes
            </Button>
          </div>
        </div>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Analytics Panel for Selected QR
// ---------------------------------------------------------------------------
function QrAnalyticsSection({
  qr,
  analytics,
  loading,
  error,
  days,
  onDaysChange,
  onRetry,
}: {
  qr: DynamicQrLinkDto;
  analytics: DynamicQrAnalyticsDto | null;
  loading: boolean;
  error: string | null;
  days: number;
  onDaysChange: (d: number) => void;
  onRetry: () => void;
}) {
  const [chartMode, setChartMode] = useState<"day" | "hour">("day");

  const dayChartData = useMemo(
    () =>
      (analytics?.byDay ?? []).map((row) => ({
        label: formatDayShort(row.day),
        scans: row.scans,
        uniqueVisitors: row.uniqueVisitors,
      })),
    [analytics],
  );

  const hourChartData = useMemo(
    () =>
      (analytics?.byHourToday ?? []).map((row) => ({
        label: row.hour,
        scans: row.scans,
      })),
    [analytics],
  );

  const chartConfig = useMemo(
    () =>
      ({
        scans: { label: "Human Scans", color: INK },
        uniqueVisitors: { label: "Unique Visitors", color: SIGNAL },
      }) satisfies ChartConfig,
    [],
  );

  const totalDeviceScans = useMemo(
    () => (analytics?.byDevice ?? []).reduce((acc, d) => acc + d.scans, 0),
    [analytics],
  );
  const totalOsScans = useMemo(
    () => (analytics?.byOs ?? []).reduce((acc, o) => acc + o.scans, 0),
    [analytics],
  );

  if (error) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          label="Human Scans"
          value={formatNumber(analytics?.totalHumanScans ?? qr.totalScans)}
          icon={<Activity />}
          live
          loading={loading && !analytics}
          sub={analytics?.lastScannedAt ? `Last: ${formatIstStamp(analytics.lastScannedAt)}` : "No scans yet"}
          highlight="primary"
        />
        <KpiCard
          label="Unique Visitors (Est.)"
          value={formatNumber(analytics?.uniqueVisitors ?? qr.uniqueVisitors ?? 0)}
          icon={<UsersRound />}
          loading={loading && !analytics}
          sub="Daily-salted zero-PHI hash"
        />
        <KpiCard
          label="Scans Today (IST)"
          value={formatNumber(analytics?.todayScans ?? qr.todayScans ?? 0)}
          icon={<Calendar />}
          loading={loading && !analytics}
          sub="Real resident phone scans"
        />
        <KpiCard
          label="Bot Previews Filtered"
          value={formatNumber(analytics?.botScans ?? qr.botScans)}
          icon={<Bot />}
          loading={loading && !analytics}
          sub="WhatsApp / crawler previews"
        />
      </div>

      {/* Charts + Device/OS breakdown */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Panel
          className="xl:col-span-7"
          title={chartMode === "day" ? `Human Scans (Last ${days} Days)` : "Today's Scans by Hour (IST)"}
          description="Preview bots excluded from human scan totals."
          icon={<Clock />}
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setChartMode("day")}
                  className={cn(
                    "rounded-md px-2 py-1 font-medium transition-colors",
                    chartMode === "day"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  By Day
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode("hour")}
                  className={cn(
                    "rounded-md px-2 py-1 font-medium transition-colors",
                    chartMode === "hour"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Today Hourly
                </button>
              </div>
              {chartMode === "day" && (
                <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                  {[7, 14, 30].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onDaysChange(d)}
                      className={cn(
                        "rounded-md px-2 py-1 font-medium transition-colors",
                        days === d
                          ? "bg-card text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {d}d
                    </button>
                  ))}
                </div>
              )}
            </div>
          }
          bodyClassName="p-4"
        >
          {loading && !analytics ? (
            <Skeleton className="h-52 w-full rounded-xl" />
          ) : (chartMode === "day" ? dayChartData : hourChartData).length === 0 ? (
            <EmptyState
              icon={<QrCode />}
              title="No scans recorded yet"
              body="Click Test Redirect above or scan the QR with your phone to verify live tracking."
            />
          ) : (
            <ChartContainer id={`qr-scans-${qr.slug}-${chartMode}`} config={chartConfig} className="h-56 w-full">
              <BarChart
                data={chartMode === "day" ? dayChartData : hourChartData}
                margin={{ top: 8, right: 8, bottom: 4, left: -16 }}
              >
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  dataKey="label"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                  interval={chartMode === "hour" ? 2 : "preserveStartEnd"}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                />
                <ChartTooltip />
                <Bar dataKey="scans" fill="var(--color-scans)" radius={[6, 6, 0, 0]} maxBarSize={28} />
                {chartMode === "day" && (
                  <Bar
                    dataKey="uniqueVisitors"
                    fill="var(--color-uniqueVisitors)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={28}
                  />
                )}
              </BarChart>
            </ChartContainer>
          )}
        </Panel>

        <Panel
          className="xl:col-span-5"
          title="Device & OS Breakdown"
          description="Human scans classified from User-Agent (zero PII stored)."
          icon={<Smartphone />}
          bodyClassName="p-4 space-y-5"
        >
          {loading && !analytics ? (
            <div className="space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-foreground">
                  <span>Device Type</span>
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {formatNumber(totalDeviceScans)} scans
                  </span>
                </div>
                {(analytics?.byDevice ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">No device scans yet.</p>
                ) : (
                  <div className="space-y-2">
                    {(analytics?.byDevice ?? []).map((item) => {
                      const pct = totalDeviceScans > 0 ? Math.round((item.scans / totalDeviceScans) * 100) : 0;
                      const DevIcon =
                        item.device === "mobile"
                          ? Smartphone
                          : item.device === "tablet"
                            ? Tablet
                            : Monitor;
                      return (
                        <div key={item.device} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                              <DevIcon className="size-3.5 text-muted-foreground" />
                              {labelDevice(item.device)}
                            </span>
                            <span className="text-muted-foreground tabular-nums">
                              {formatNumber(item.scans)} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-[#014C5E]"
                              style={{ width: `${Math.max(3, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-2.5 border-t border-border/70 pt-4">
                <div className="flex items-center justify-between text-xs font-semibold text-foreground">
                  <span>Operating System</span>
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {formatNumber(totalOsScans)} scans
                  </span>
                </div>
                {(analytics?.byOs ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">No OS telemetry yet.</p>
                ) : (
                  <div className="space-y-2">
                    {(analytics?.byOs ?? []).map((item) => {
                      const pct = totalOsScans > 0 ? Math.round((item.scans / totalOsScans) * 100) : 0;
                      return (
                        <div key={item.os} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-foreground">{labelOs(item.os)}</span>
                            <span className="text-muted-foreground tabular-nums">
                              {formatNumber(item.scans)} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-[#1E9563]"
                              style={{ width: `${Math.max(3, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </Panel>
      </div>

      {/* Recent scans table */}
      <Panel
        title="Recent Scans Feed"
        description="Latest 25 scans (both human scans and filtered link-preview bots)."
        icon={<Activity />}
      >
        {(analytics?.recentScans ?? []).length === 0 ? (
          <EmptyState
            icon={<QrCode />}
            title="Waiting for first scan"
            body="Tap Test Redirect to verify live redirect logging."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time (IST)</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Device</TableHead>
                  <TableHead>OS</TableHead>
                  <TableHead>Referrer / UTM</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(analytics?.recentScans ?? []).map((scan) => {
                  const isBot = scan.deviceType === "bot";
                  return (
                    <TableRow key={scan.id}>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums">
                        {formatIstStamp(scan.scannedAt)}
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium">
                          {scan.resolvedTargetType === "whatsapp"
                            ? "WhatsApp"
                            : scan.resolvedTargetType === "camp_registration"
                              ? "Camp Reg"
                              : "URL"}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                            isBot
                              ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                              : "bg-teal-50 text-teal-800 ring-1 ring-teal-200",
                          )}
                        >
                          {isBot ? <Bot className="size-3" /> : <Smartphone className="size-3" />}
                          {labelDevice(scan.deviceType)}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {labelOs(scan.osFamily)}
                      </TableCell>
                      <TableCell className="max-w-[220px] truncate font-mono text-[11px] text-muted-foreground">
                        {scan.utmSource || scan.utmCampaign
                          ? [scan.utmSource && `src=${scan.utmSource}`, scan.utmCampaign && `cmp=${scan.utmCampaign}`]
                              .filter(Boolean)
                              .join(" · ")
                          : scan.refererHost || "Direct camera scan"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Admin Banner QR Studio Component
// ---------------------------------------------------------------------------
export function QrManager() {
  const [refreshTick, setRefreshTick] = useState(0);
  const [listState, setListState] = useState<{
    tick: number;
    qrs: DynamicQrLinkDto[];
    camps: CampOption[];
    siteOrigin: string;
    error: string | null;
  }>({
    tick: -1,
    qrs: [],
    camps: [],
    siteOrigin: SITE.url,
    error: null,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [days, setDays] = useState<number>(14);
  const [analyticsTick, setAnalyticsTick] = useState(0);
  const [analyticsState, setAnalyticsState] = useState<{
    key: string;
    data: DynamicQrAnalyticsDto | null;
    error: string | null;
  }>({
    key: "",
    data: null,
    error: null,
  });

  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DynamicQrLinkDto | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Create modal form state
  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [newDescription, setNewDescription] = useState("");
  const [newPlacement, setNewPlacement] = useState("canopy_banner");
  const [newCampId, setNewCampId] = useState("");
  const [newTargetType, setNewTargetType] = useState<DynamicQrTargetType>("whatsapp");
  const [newWhatsappPhone, setNewWhatsappPhone] = useState(DEFAULT_WHATSAPP_PHONE);
  const [newWhatsappMessage, setNewWhatsappMessage] = useState(DEFAULT_WHATSAPP_MESSAGE);
  const [newDestinationUrl, setNewDestinationUrl] = useState("");
  const [creating, setCreating] = useState(false);

  // Load QR list
  useEffect(() => {
    let active = true;
    api
      .get<QrListResponse>("/admin/qr")
      .then((res) => {
        if (!active) return;
        setListState({
          tick: refreshTick,
          qrs: res.qrs ?? [],
          camps: res.camps ?? [],
          siteOrigin: res.siteOrigin || SITE.url,
          error: null,
        });
      })
      .catch((err) => {
        if (!active) return;
        setListState((prev) => ({
          ...prev,
          tick: refreshTick,
          error: errorMessage(err),
        }));
      });
    return () => {
      active = false;
    };
  }, [refreshTick]);

  const listLoading = listState.tick !== refreshTick && listState.qrs.length === 0;
  const qrs = listState.qrs;
  const camps = listState.camps;
  const siteOrigin = listState.siteOrigin;

  const activeQr = useMemo(() => {
    if (qrs.length === 0) return null;
    if (selectedId) {
      const found = qrs.find((q) => q.id === selectedId);
      if (found) return found;
    }
    return qrs[0];
  }, [qrs, selectedId]);

  const activeQrId = activeQr?.id ?? null;
  const analyticsKey = activeQrId ? `${activeQrId}:${days}:${analyticsTick}` : "";
  const analyticsLoading = Boolean(analyticsKey) && analyticsState.key !== analyticsKey;

  // Load selected QR analytics
  useEffect(() => {
    if (!activeQrId) return;
    let active = true;
    const reqKey = `${activeQrId}:${days}:${analyticsTick}`;
    api
      .get<QrDetailResponse>(`/admin/qr/${activeQrId}?days=${days}`)
      .then((res) => {
        if (!active) return;
        setAnalyticsState({
          key: reqKey,
          data: res.analytics,
          error: null,
        });
      })
      .catch((err) => {
        if (!active) return;
        setAnalyticsState({
          key: reqKey,
          data: null,
          error: errorMessage(err),
        });
      });
    return () => {
      active = false;
    };
  }, [activeQrId, days, analyticsTick]);

  const canonicalShortUrl = useMemo(
    () => (activeQr ? buildCanonicalShortUrl(activeQr.slug, siteOrigin) : ""),
    [activeQr, siteOrigin],
  );

  const previewQrDataUri = useMemo(() => {
    if (!canonicalShortUrl) return "";
    try {
      return generateQrDataUri(canonicalShortUrl, {
        ecc: "H",
        quietZone: 4,
        size: 240,
        darkColor: "#013A48",
        lightColor: "#FFFFFF",
      });
    } catch {
      return "";
    }
  }, [canonicalShortUrl]);

  const createValidation = useMemo(() => {
    const cleanSlug = newSlug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(cleanSlug)) {
      return { ok: false as const, error: "Slug must be 2–49 lowercase letters, numbers, or hyphens." };
    }
    const chosenCamp = camps.find((c) => c.id === newCampId) ?? null;
    return validateSafeQrDestination({
      targetType: newTargetType,
      whatsappPhone: newTargetType === "whatsapp" ? newWhatsappPhone : null,
      whatsappMessage: newTargetType === "whatsapp" ? newWhatsappMessage : "",
      destinationUrl: newTargetType === "url" ? newDestinationUrl : null,
      campSlug: chosenCamp?.slug ?? "salarpuria-sanctity",
      slug: cleanSlug,
      siteOrigin,
    });
  }, [
    newSlug,
    camps,
    newCampId,
    newTargetType,
    newWhatsappPhone,
    newWhatsappMessage,
    newDestinationUrl,
    siteOrigin,
  ]);

  const handleCopyLink = useCallback(async (slug: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSlug(slug);
      toast.success("Permanent QR URL copied!");
      window.setTimeout(() => setCopiedSlug((cur) => (cur === slug ? null : cur)), 2000);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }, []);

  const handleRefreshAll = useCallback(() => {
    setRefreshTick((t) => t + 1);
    setAnalyticsTick((t) => t + 1);
  }, []);

  const handleSavedQr = useCallback((updated: DynamicQrLinkDto) => {
    setListState((prev) => ({
      ...prev,
      qrs: prev.qrs.map((q) =>
        q.id === updated.id
          ? {
              ...updated,
              todayScans: q.todayScans,
              uniqueVisitors: q.uniqueVisitors,
            }
          : q,
      ),
    }));
    setAnalyticsTick((t) => t + 1);
  }, []);

  function openCreateDialog() {
    const defaultCamp = camps.find((c) => c.slug === "salarpuria-sanctity") ?? camps[0] ?? null;
    setNewTitle("");
    setNewSlug("");
    setSlugTouched(false);
    setNewDescription("");
    setNewPlacement("canopy_banner");
    setNewCampId(defaultCamp?.id ?? "");
    setNewTargetType("whatsapp");
    setNewWhatsappPhone(DEFAULT_WHATSAPP_PHONE);
    setNewWhatsappMessage(DEFAULT_WHATSAPP_MESSAGE);
    setNewDestinationUrl("");
    setCreateOpen(true);
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!createValidation.ok) {
      toast.error(createValidation.error);
      return;
    }
    setCreating(true);
    try {
      const res = await api.post<{ qr: DynamicQrLinkDto }>("/admin/qr", {
        slug: newSlug.trim().toLowerCase(),
        title: newTitle.trim(),
        description: newDescription.trim(),
        campId: newCampId || null,
        placement: newPlacement,
        targetType: newTargetType,
        whatsappPhone: newWhatsappPhone.trim() || null,
        whatsappMessage: newWhatsappMessage.trim(),
        destinationUrl: newDestinationUrl.trim() || null,
        isActive: true,
      });
      toast.success(`Dynamic QR /q/${res.qr.slug} created!`);
      setCreateOpen(false);
      setSelectedId(res.qr.id);
      setRefreshTick((t) => t + 1);
      setAnalyticsTick((t) => t + 1);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.del(`/admin/qr/${deleteTarget.id}`);
      toast.success(`Deleted /q/${deleteTarget.slug}`);
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
      setRefreshTick((t) => t + 1);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Dynamic Banner QR Studio · HTTP 307 No-Cache"
        title="Banner QRs & Scan Analytics"
        description="Print the permanent short URL once on banners or standees, then switch its WhatsApp number, message, or landing page anytime."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handleRefreshAll}>
              <RefreshCw className="mr-1.5 size-3.5" />
              Refresh
            </Button>
            <Button size="sm" onClick={openCreateDialog}>
              <Plus className="mr-1.5 size-4" />
              Create Dynamic QR
            </Button>
          </>
        }
      />

      {listState.error && <ErrorState message={listState.error} onRetry={handleRefreshAll} />}

      {listLoading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <Skeleton className="h-[440px] rounded-[14px] lg:col-span-4" />
          <Skeleton className="h-[440px] rounded-[14px] lg:col-span-8" />
        </div>
      ) : qrs.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<QrCode />}
            title="No Dynamic Banner QRs yet"
            body="Create a permanent banner QR to point residents to WhatsApp Business (+91 95389 42727) or direct camp registration."
            action={
              <Button size="sm" onClick={openCreateDialog}>
                <Plus className="mr-1.5 size-4" />
                Create First Dynamic QR
              </Button>
            }
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left rail: QR links list */}
          <div className="space-y-2.5 lg:col-span-4 xl:col-span-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Active Banner QRs ({qrs.length})
              </span>
              <span className="text-[11px] text-muted-foreground">Select to edit</span>
            </div>
            <div className="space-y-2">
              {qrs.map((item) => {
                const selected = activeQr?.id === item.id;
                const meta = TARGET_META[item.targetType];
                const isPrimaryBanner = item.slug === "salarpuria-banner";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={cn(
                      "w-full rounded-[14px] border p-3.5 text-left transition-all",
                      selected
                        ? "border-[#014C5E] bg-[#014C5E]/[0.05] shadow-soft ring-1 ring-[#014C5E]/20"
                        : "border-border bg-card hover:border-foreground/25",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {isPrimaryBanner && (
                          <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-[#1E9563]/15 px-2 py-0.5 text-[10px] font-semibold text-[#136943]">
                            <Sparkles className="size-2.5" />
                            Primary Canopy Banner
                          </span>
                        )}
                        <p className="truncate text-sm font-semibold text-foreground">{item.title}</p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-[#016A80]">
                          /q/{item.slug}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "mt-1 size-2 shrink-0 rounded-full",
                          item.isActive ? "bg-emerald-500" : "bg-amber-400",
                        )}
                        title={item.isActive ? "Active" : "Paused"}
                      />
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
                          meta.badgeClass,
                        )}
                      >
                        {meta.shortLabel}
                      </span>
                      <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10.5px] text-muted-foreground">
                        {labelPlacement(item.placement)}
                      </span>
                      {item.targetType === "whatsapp" && item.whatsappPhone && (
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          +91 {item.whatsappPhone}
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground tabular-nums">
                      <span>
                        <strong className="font-semibold text-foreground">
                          {formatNumber(item.totalScans)}
                        </strong>{" "}
                        scans
                      </span>
                      <span>
                        <strong className="font-semibold text-foreground">
                          {formatNumber(item.todayScans ?? 0)}
                        </strong>{" "}
                        today
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right workspace: Permanent Print Card + Live Editor + Analytics */}
          {activeQr && (
            <div className="min-w-0 space-y-5 lg:col-span-8 xl:col-span-9">
              {/* Top: Permanent Print QR Card */}
              <Panel
                title={activeQr.title}
                description={
                  activeQr.description ||
                  `Permanent ${labelPlacement(activeQr.placement)} QR code — safe to print at any size.`
                }
                icon={<QrCode />}
                bodyClassName="p-5"
              >
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                  {/* Live crisp QR preview */}
                  <div className="flex shrink-0 flex-col items-center">
                    <div className="rounded-2xl border-2 border-[#013A48]/15 bg-white p-3 shadow-xs">
                      {previewQrDataUri ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={previewQrDataUri}
                          alt={`QR code for ${canonicalShortUrl}`}
                          width={184}
                          height={184}
                          className="block size-[184px] rounded-md"
                        />
                      ) : (
                        <div className="grid size-[184px] place-items-center text-xs text-muted-foreground">
                          QR Preview
                        </div>
                      )}
                    </div>
                    <span className="mt-1.5 text-[10.5px] font-medium text-muted-foreground">
                      ECC-H · 30% outdoor damage recovery
                    </span>
                  </div>

                  {/* Permanent link + print downloads */}
                  <div className="min-w-0 flex-1 space-y-4">
                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                        Permanent Printed Short URL
                      </span>
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2">
                        <code className="min-w-0 flex-1 break-all font-mono text-xs font-semibold text-[#013A48] sm:text-sm">
                          {canonicalShortUrl}
                        </code>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleCopyLink(activeQr.slug, canonicalShortUrl)}
                        >
                          {copiedSlug === activeQr.slug ? (
                            <>
                              <Check className="mr-1 size-3.5 text-emerald-600" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="mr-1 size-3.5" />
                              Copy Link
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          downloadPrintSvg(activeQr.slug, canonicalShortUrl);
                          toast.success(`Downloaded print vector SVG (nivar-qr-${activeQr.slug}.svg)`);
                        }}
                      >
                        <Download className="mr-1.5 size-3.5" />
                        Download Print SVG
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          downloadPrintPng(activeQr.slug, canonicalShortUrl);
                          toast.success(`Downloaded 1200×1200 print PNG`);
                        }}
                      >
                        <Download className="mr-1.5 size-3.5" />
                        Download Print PNG (1200×1200)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        nativeButton={false}
                        render={
                          <a
                            href={`/q/${activeQr.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          />
                        }
                      >
                        <ExternalLink className="mr-1.5 size-3.5" />
                        Test Redirect
                      </Button>
                    </div>

                    <p className="text-xs leading-relaxed text-muted-foreground">
                      This QR permanently encodes <code className="font-mono">/q/{activeQr.slug}</code>.
                      Because our redirect responds with <strong>HTTP 307 + Cache-Control: no-store</strong>,
                      browsers never cache the target — edits below go live for every scanner within 1 second.
                    </p>
                  </div>
                </div>
              </Panel>

              {/* Keyed Live Destination Editor */}
              <QrDestinationEditor
                key={activeQr.id}
                qr={activeQr}
                camps={camps}
                siteOrigin={siteOrigin}
                onSaved={handleSavedQr}
                onRequestDelete={(target) => setDeleteTarget(target)}
              />

              {/* Scan Analytics Panel */}
              <QrAnalyticsSection
                qr={activeQr}
                analytics={analyticsState.key === analyticsKey ? analyticsState.data : null}
                loading={analyticsLoading}
                error={analyticsState.key === analyticsKey ? analyticsState.error : null}
                days={days}
                onDaysChange={setDays}
                onRetry={() => setAnalyticsTick((t) => t + 1)}
              />
            </div>
          )}
        </div>
      )}

      {/* Create Dynamic QR Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Dynamic Banner QR</DialogTitle>
            <DialogDescription>
              Pick a permanent short slug once. You can switch its WhatsApp number, message, or target URL anytime after printing.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="new-qr-title" className="text-xs">
                  QR Title
                </Label>
                <Input
                  id="new-qr-title"
                  value={newTitle}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewTitle(val);
                    if (!slugTouched) setNewSlug(slugifyInput(val));
                  }}
                  placeholder="e.g. Salarpuria Tower A Lobby Poster"
                  required
                  maxLength={140}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="new-qr-slug" className="text-xs">
                  Permanent Short Slug (locked once created)
                </Label>
                <div className="flex items-center gap-1.5">
                  <span className="flex h-9 shrink-0 items-center rounded-md border border-border bg-muted/60 px-2.5 font-mono text-xs text-muted-foreground">
                    /q/
                  </span>
                  <Input
                    id="new-qr-slug"
                    value={newSlug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                    }}
                    placeholder="salarpuria-tower-a"
                    className="font-mono text-xs"
                    required
                    maxLength={49}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-qr-placement" className="text-xs">
                  Placement
                </Label>
                <select
                  id="new-qr-placement"
                  value={newPlacement}
                  onChange={(e) => setNewPlacement(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {PLACEMENT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-qr-camp" className="text-xs">
                  Linked Camp
                </Label>
                <select
                  id="new-qr-camp"
                  value={newCampId}
                  onChange={(e) => setNewCampId(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <option value="">None / General</option>
                  {camps.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Target type */}
            <div className="space-y-1.5">
              <Label className="text-xs">Initial Target</Label>
              <div className="grid grid-cols-3 gap-2">
                {(["whatsapp", "camp_registration", "url"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setNewTargetType(t)}
                    className={cn(
                      "rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors",
                      newTargetType === t
                        ? "border-[#014C5E] bg-[#014C5E] text-white"
                        : "border-border bg-background text-foreground hover:bg-muted/50",
                    )}
                  >
                    {TARGET_META[t].shortLabel}
                  </button>
                ))}
              </div>
            </div>

            {newTargetType === "whatsapp" && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="new-wa-phone" className="text-xs">
                    WhatsApp Number (+91)
                  </Label>
                  <Input
                    id="new-wa-phone"
                    value={newWhatsappPhone}
                    onChange={(e) => setNewWhatsappPhone(e.target.value)}
                    placeholder="9538942727"
                    className="font-mono"
                    maxLength={16}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-wa-msg" className="text-xs">
                    Pre-Filled Message
                  </Label>
                  <Textarea
                    id="new-wa-msg"
                    rows={3}
                    value={newWhatsappMessage}
                    onChange={(e) => setNewWhatsappMessage(e.target.value)}
                    maxLength={1000}
                  />
                </div>
              </div>
            )}

            {newTargetType === "url" && (
              <div className="space-y-1.5">
                <Label htmlFor="new-custom-url" className="text-xs">
                  Destination URL (HTTPS or /path)
                </Label>
                <Input
                  id="new-custom-url"
                  value={newDestinationUrl}
                  onChange={(e) => setNewDestinationUrl(e.target.value)}
                  placeholder="https://www.nivarhealth.com/camp/salarpuria-sanctity"
                  className="font-mono text-xs"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="new-qr-desc" className="text-xs">
                Notes (optional)
              </Label>
              <Input
                id="new-qr-desc"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="e.g. Placed near main gate entrance"
                maxLength={500}
              />
            </div>

            {!createValidation.ok && newSlug.length > 0 && (
              <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {createValidation.error}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating || !createValidation.ok || newTitle.trim().length < 2}>
                {creating && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                Create QR Link
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="size-5" />
              Delete Dynamic QR?
            </DialogTitle>
            <DialogDescription>
              This permanently removes <code className="font-mono">/q/{deleteTarget?.slug}</code> and its{" "}
              {formatNumber(deleteTarget?.totalScans ?? 0)} scan history records. Any printed banner with this QR will fall back to{" "}
              <code className="font-mono">/camp/salarpuria-sanctity</code>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={handleConfirmDelete} disabled={deleting}>
              {deleting && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Delete Permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
