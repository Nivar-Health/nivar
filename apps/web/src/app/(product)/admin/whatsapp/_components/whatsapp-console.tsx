"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CalendarClock,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  FileText,
  FlaskConical,
  IndianRupee,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  PanelRight,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  TestTube2,
  UserRound,
  X,
} from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/user-menu";
import { api, errorMessage, qs } from "@/lib/api";
import {
  CAMP_STATUS_LABELS,
  type AdminWhatsAppMessageDto,
  type AdminWhatsAppThreadDto,
  type CampRegistrationStatus,
} from "@/lib/camp-types";
import { demoMode } from "@/lib/features";
import { formatDateTime, formatINR, formatPhone, formatTime, relative } from "@/lib/format";
import { useOnReconnect, useSocketEvent } from "@/lib/socket";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, PageHeader, SearchInput } from "../../_components/admin-ui";

type ThreadFilter = "all" | "unread" | "camp" | "open24h";

interface ThreadsResponse {
  threads: AdminWhatsAppThreadDto[];
  totalThreads: number;
  totalUnread: number;
  counts: { all: number; unread: number; camp: number; open24h: number };
  sandboxMode: boolean;
}

interface ThreadDetailResponse {
  phone: string;
  sandboxMode: boolean;
  window: {
    isOpen: boolean;
    lastInboundAt: string | null;
    expiresAt: string | null;
    remainingMinutes: number;
  };
  messages: AdminWhatsAppMessageDto[];
  adminNames: Record<string, string>;
  profile: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    customerCode: string | null;
    whatsappOptIn: boolean;
  } | null;
  campRegistration: {
    id: string;
    campId: string;
    campSlug: string;
    campTitle: string;
    societyName: string;
    venue: string;
    campDate: string;
    campEndTime: string;
    bookingCode: string;
    customerCode: string;
    patientName: string;
    patientAge: number;
    patientGender: string;
    email: string | null;
    towerBlock: string;
    flatNumber: string;
    status: CampRegistrationStatus;
    statusLabel: string;
    isWalkIn: boolean;
    wantsPreTestDoctorConsult: boolean;
    freeCbcGranted: boolean;
    totalAmount: number;
    paidAmount: number;
    paymentStatus: string;
    paymentMethod: string | null;
    bookedSlotLabel: string | null;
    actualCheckinAt: string | null;
    bloodDrawnAt: string | null;
    labDispatchedAt: string | null;
    reportUploadedAt: string | null;
    reportViewedAt: string | null;
    whatsappOptIn: boolean;
    items: Array<{
      id: string;
      code: string;
      name: string;
      itemType: string;
      unitPrice: number;
      addedVia: string;
    }>;
    latestReport: {
      id: string;
      version: number;
      displayFilename: string;
      uploadedAt: string;
    } | null;
  } | null;
  recentBookings: Array<{ id: string; code: string; status: string; scheduledDate: string; slot: string }>;
  recentLeads: Array<{ id: string; name: string; leadType: string; status: string; area: string; createdAt: string }>;
}

interface RealtimeWaMessageEvent {
  message?: {
    id?: string | null;
    waMessageId?: string | null;
    direction: "inbound" | "outbound";
    phone: string;
    messageType?: string;
    templateName?: string | null;
    bodyText?: string;
    bodyPreview?: string;
    status?: string;
    provider?: string;
    mediaFilename?: string | null;
    mediaMimeType?: string | null;
    sentByAdminId?: string | null;
    readByAdminAt?: string | null;
    campId?: string | null;
    campRegistrationId?: string | null;
    createdAt?: string;
  };
}

interface RealtimeWaStatusEvent {
  id?: string | null;
  waMessageId?: string;
  phone?: string | null;
  status?: "sent" | "delivered" | "read" | "failed";
}

const CAMP_QUICK_TEMPLATES = [
  { key: "nivar_camp_slot_reminder", label: "Slot Reminder", icon: CalendarClock },
  { key: "nivar_camp_blood_drawn", label: "Blood Draw Done", icon: TestTube2 },
  { key: "nivar_camp_samples_in_lab", label: "Samples in Lab", icon: FlaskConical },
  { key: "nivar_camp_report_ready", label: "Report Ready", icon: FileText },
  { key: "nivar_camp_noshow_nudge", label: "No-Show Nudge", icon: Clock },
] as const;

const CAMP_STAGE_STYLE: Record<CampRegistrationStatus, string> = {
  confirmed: "border-primary/30 bg-aqua/60 text-primary",
  checked_in: "border-primary/40 bg-aqua text-primary",
  vitals_done: "border-primary/40 bg-aqua text-primary",
  doctor_consulted: "border-primary/40 bg-aqua text-primary",
  blood_drawn: "border-success/40 bg-success-bg text-success",
  samples_in_lab: "border-warning/50 bg-warning-bg text-warning",
  report_ready: "border-success/50 bg-success-bg text-success",
  completed: "border-success/50 bg-success-bg text-success",
  no_show: "border-danger/40 bg-danger-bg text-danger",
  cancelled: "border-border bg-muted text-muted-foreground",
};

function formatWindowRemaining(mins: number): string {
  if (mins <= 0) return "0m";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function DeliveryTick({ status }: { status: string }) {
  if (status === "failed") {
    return (
      <span title="Delivery failed" className="inline-flex items-center text-red-300">
        <AlertCircle className="size-3.5" aria-label="Failed" />
      </span>
    );
  }
  if (status === "read") {
    return (
      <span title="Read by patient" className="inline-flex items-center text-[#5FD6A6]">
        <CheckCheck className="size-3.5" aria-label="Read" />
      </span>
    );
  }
  if (status === "delivered") {
    return (
      <span title="Delivered" className="inline-flex items-center text-white/75">
        <CheckCheck className="size-3.5" aria-label="Delivered" />
      </span>
    );
  }
  return (
    <span title="Sent" className="inline-flex items-center text-white/65">
      <Check className="size-3.5" aria-label="Sent" />
    </span>
  );
}

export function WhatsAppConsole() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const urlPhone = (searchParams.get("phone") || "").replace(/\D/g, "").slice(-10);
  const [seenUrlPhone, setSeenUrlPhone] = useState<string>(urlPhone);
  const [selectedPhone, setSelectedPhone] = useState<string | null>(urlPhone || null);
  if (seenUrlPhone !== urlPhone) {
    setSeenUrlPhone(urlPhone);
    if (urlPhone.length === 10) setSelectedPhone(urlPhone);
  }
  const [filter, setFilter] = useState<ThreadFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [showContext, setShowContext] = useState(false);

  // Threads list state
  const [threadsData, setThreadsData] = useState<ThreadsResponse | null>(null);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [threadsNonce, setThreadsNonce] = useState(0);

  // Active thread detail state (keyed by phone so no synchronous setState is needed in effects)
  const [detailState, setDetailState] = useState<{
    phone: string | null;
    data: ThreadDetailResponse | null;
    error: string | null;
  }>({ phone: null, data: null, error: null });
  const [detailNonce, setDetailNonce] = useState(0);

  // Composer & actions
  const [replyDraft, setReplyDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingTemplate, setSendingTemplate] = useState<string | null>(null);

  // Sandbox simulate-inbound state
  const [simOpen, setSimOpen] = useState(false);
  const [simBody, setSimBody] = useState("Hi, can I come 30 minutes early for my Salarpuria Sanctity slot?");
  const [simBusy, setSimBusy] = useState(false);

  // New conversation dialog
  const [newOpen, setNewOpen] = useState(false);
  const [newPhone, setNewPhone] = useState("");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 240);
    return () => clearTimeout(t);
  }, [searchInput]);

  const reloadThreads = useCallback(() => setThreadsNonce((n) => n + 1), []);
  const reloadDetail = useCallback(() => setDetailNonce((n) => n + 1), []);

  const scheduleThreadsReload = useCallback(() => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = setTimeout(reloadThreads, 350);
  }, [reloadThreads]);

  useEffect(
    () => () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    },
    [],
  );

  // Fetch thread list
  useEffect(() => {
    const controller = new AbortController();
    const query = qs({
      filter,
      q: debouncedSearch || undefined,
      limit: 100,
    });
    api
      .get<ThreadsResponse>(`/admin/whatsapp/threads${query}`, { signal: controller.signal })
      .then((res) => {
        setThreadsData(res);
        setThreadsError(null);
        setThreadsLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setThreadsError(errorMessage(err, "Couldn't load WhatsApp conversations."));
        setThreadsLoading(false);
      });
    return () => controller.abort();
  }, [filter, debouncedSearch, threadsNonce]);

  const selectThread = useCallback(
    (phone10: string) => {
      setSelectedPhone(phone10);
      setReplyDraft("");
      const sp = new URLSearchParams(searchParams.toString());
      sp.set("phone", phone10);
      router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const markThreadRead = useCallback(
    async (phone10: string) => {
      try {
        await api.patch(`/admin/whatsapp/threads/${encodeURIComponent(phone10)}/read`, {});
        setThreadsData((prev) => {
          if (!prev) return prev;
          const target = prev.threads.find((t) => t.phone === phone10);
          const cleared = target?.unreadCount ?? 0;
          if (!cleared) return prev;
          return {
            ...prev,
            totalUnread: Math.max(0, prev.totalUnread - cleared),
            counts: {
              ...prev.counts,
              unread: Math.max(0, prev.counts.unread - 1),
            },
            threads: prev.threads.map((t) => (t.phone === phone10 ? { ...t, unreadCount: 0 } : t)),
          };
        });
      } catch {
        // Non-blocking
      }
    },
    [],
  );

  // Fetch active thread detail
  useEffect(() => {
    if (!selectedPhone) return;
    const controller = new AbortController();
    api
      .get<ThreadDetailResponse>(`/admin/whatsapp/threads/${encodeURIComponent(selectedPhone)}`, {
        signal: controller.signal,
      })
      .then((res) => {
        setDetailState({ phone: selectedPhone, data: res, error: null });
        const hasUnread = res.messages.some((m) => m.direction === "inbound" && !m.readByAdminAt);
        if (hasUnread) {
          void markThreadRead(selectedPhone);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setDetailState((prev) => ({
          phone: selectedPhone,
          data: prev.phone === selectedPhone ? prev.data : null,
          error: errorMessage(err, "Couldn't load conversation history."),
        }));
      });
    return () => controller.abort();
  }, [selectedPhone, detailNonce, markThreadRead]);

  const currentDetail = selectedPhone && detailState.phone === selectedPhone ? detailState : null;
  const detail = currentDetail?.data ?? null;
  const detailError = currentDetail?.error ?? null;
  const detailLoading = Boolean(selectedPhone) && !currentDetail;

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [detail?.messages.length, selectedPhone]);

  // Realtime: incoming & outgoing WhatsApp messages
  useSocketEvent<RealtimeWaMessageEvent>("whatsapp:message", (payload) => {
    const incoming = payload?.message;
    if (!incoming?.phone) return;
    scheduleThreadsReload();

    if (incoming.phone === selectedPhone) {
      setDetailState((prev) => {
        if (!prev.data || prev.phone !== incoming.phone) return prev;
        const msgId = incoming.id || incoming.waMessageId || `rt-${Date.now()}`;
        if (
          prev.data.messages.some(
            (m) => m.id === msgId || (incoming.waMessageId && m.waMessageId === incoming.waMessageId),
          )
        ) {
          return prev;
        }
        const nextMsg: AdminWhatsAppMessageDto = {
          id: msgId,
          direction: incoming.direction,
          waMessageId: incoming.waMessageId ?? null,
          phone: incoming.phone,
          messageType: (incoming.messageType as AdminWhatsAppMessageDto["messageType"]) || "text",
          templateName: incoming.templateName ?? null,
          bodyText: incoming.bodyText || incoming.bodyPreview || "",
          bodyPreview: incoming.bodyPreview || incoming.bodyText || "",
          provider: incoming.provider || "meta_cloud",
          status: incoming.status || (incoming.direction === "inbound" ? "received" : "sent"),
          mediaFilename: incoming.mediaFilename ?? null,
          mediaMimeType: incoming.mediaMimeType ?? null,
          sentByAdminId: incoming.sentByAdminId ?? null,
          readByAdminAt: incoming.readByAdminAt ?? null,
          campId: incoming.campId ?? null,
          campRegistrationId: incoming.campRegistrationId ?? null,
          createdAt: incoming.createdAt || new Date().toISOString(),
        };
        const updatedWindow =
          incoming.direction === "inbound"
            ? {
                isOpen: true,
                lastInboundAt: nextMsg.createdAt,
                expiresAt: new Date(Date.parse(nextMsg.createdAt) + 24 * 60 * 60 * 1000).toISOString(),
                remainingMinutes: 24 * 60,
              }
            : prev.data.window;
        return {
          ...prev,
          data: {
            ...prev.data,
            window: updatedWindow,
            messages: [...prev.data.messages, nextMsg],
          },
        };
      });

      if (incoming.direction === "inbound") {
        void markThreadRead(incoming.phone);
      }
    }
  });

  // Realtime: Meta delivery/read status tick updates
  useSocketEvent<RealtimeWaStatusEvent>("whatsapp:status", (payload) => {
    if (!payload?.waMessageId || !payload.status) return;
    setDetailState((prev) => {
      if (!prev.data) return prev;
      let changed = false;
      const messages = prev.data.messages.map((m) => {
        if (m.waMessageId === payload.waMessageId || (payload.id && m.id === payload.id)) {
          changed = true;
          return { ...m, status: payload.status! };
        }
        return m;
      });
      return changed ? { ...prev, data: { ...prev.data, messages } } : prev;
    });
    scheduleThreadsReload();
  });

  useOnReconnect(() => {
    reloadThreads();
    if (selectedPhone) reloadDetail();
  });

  const handleSendText = async () => {
    if (!selectedPhone || !replyDraft.trim() || sending) return;
    setSending(true);
    try {
      const res = await api.post<{
        ok: boolean;
        result: { status: string; skipped?: string; error?: string; simulated?: boolean };
      }>("/admin/whatsapp/send", {
        phone: selectedPhone,
        mode: "text",
        body: replyDraft.trim(),
        campId: detail?.campRegistration?.campId ?? null,
        campRegistrationId: detail?.campRegistration?.id ?? null,
      });

      if (!res.ok) {
        toast.error("Couldn't send reply", {
          description: res.result?.error || `Skipped (${res.result?.skipped || "unknown"})`,
        });
        return;
      }

      setReplyDraft("");
      toast.success(res.result?.simulated ? "Reply sent (Sandbox Mode)" : "WhatsApp reply sent");
      reloadDetail();
      reloadThreads();
    } catch (err) {
      toast.error("Failed to send WhatsApp reply", { description: errorMessage(err) });
    } finally {
      setSending(false);
    }
  };

  const handleSendTemplate = async (templateKey: string, label: string) => {
    if (!selectedPhone || sendingTemplate) return;
    setSendingTemplate(templateKey);
    try {
      const res = await api.post<{
        ok: boolean;
        result: { status: string; skipped?: string; error?: string; simulated?: boolean };
      }>("/admin/whatsapp/send", {
        phone: selectedPhone,
        mode: "template",
        templateName: templateKey,
        campId: detail?.campRegistration?.campId ?? null,
        campRegistrationId: detail?.campRegistration?.id ?? null,
      });

      if (!res.ok) {
        toast.error(`Couldn't send ${label}`, {
          description: res.result?.error || `Skipped (${res.result?.skipped || "unknown"})`,
        });
        return;
      }

      toast.success(res.result?.simulated ? `${label} template sent (Sandbox)` : `${label} template sent`);
      reloadDetail();
      reloadThreads();
    } catch (err) {
      toast.error(`Failed to send ${label}`, { description: errorMessage(err) });
    } finally {
      setSendingTemplate(null);
    }
  };

  const handleSimulateInbound = async () => {
    if (!selectedPhone || !simBody.trim() || simBusy) return;
    setSimBusy(true);
    try {
      await api.post("/admin/whatsapp/simulate-inbound", {
        phone: selectedPhone,
        body: simBody.trim(),
      });
      toast.success("Simulated patient reply received");
      setSimOpen(false);
      reloadDetail();
      reloadThreads();
    } catch (err) {
      toast.error("Couldn't simulate reply", { description: errorMessage(err) });
    } finally {
      setSimBusy(false);
    }
  };

  const handleStartNewThread = () => {
    const digits = newPhone.replace(/\D/g, "").slice(-10);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      toast.error("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setNewOpen(false);
    setNewPhone("");
    selectThread(digits);
  };

  const threads = useMemo(() => threadsData?.threads ?? [], [threadsData?.threads]);
  const counts = threadsData?.counts ?? { all: 0, unread: 0, camp: 0, open24h: 0 };
  const sandboxMode = detail?.sandboxMode ?? threadsData?.sandboxMode ?? true;
  const allowSimulate = sandboxMode || demoMode;

  const activeThreadMeta = useMemo(
    () => threads.find((t) => t.phone === selectedPhone) ?? null,
    [threads, selectedPhone],
  );

  const displayName =
    detail?.campRegistration?.patientName ||
    detail?.profile?.name ||
    activeThreadMeta?.displayName ||
    (selectedPhone ? formatPhone(selectedPhone) : "");

  const windowOpen = detail?.window.isOpen ?? activeThreadMeta?.within24hWindow ?? false;
  const freeFormDisabled = !sandboxMode && !windowOpen;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="2-Way WhatsApp Business Console · Meta Cloud API v21.0"
        title="WhatsApp Inbox"
        description="Live resident conversations linked to Salarpuria Sanctity Camp Passes, 24-hour window tracking, and 1-click camp templates."
        actions={
          <>
            {sandboxMode && (
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-warning/50 bg-warning-bg px-3 text-xs font-semibold text-warning">
                <Sparkles className="size-3.5" />
                Sandbox Mode
              </span>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 bg-card"
              onClick={() => {
                reloadThreads();
                if (selectedPhone) reloadDetail();
              }}
            >
              <RefreshCw className="size-3.5" />
              Refresh
            </Button>
            <Button type="button" size="sm" className="h-9" onClick={() => setNewOpen(true)}>
              <MessageSquarePlus className="size-3.5" />
              New Chat
            </Button>
          </>
        }
      />

      {threadsError && <ErrorState message={threadsError} onRetry={reloadThreads} />}

      {/* 3-Column Split Inbox Shell */}
      <div className="grid min-h-[640px] overflow-hidden rounded-[14px] border border-border bg-card shadow-soft lg:h-[calc(100dvh-16rem)] lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_310px]">
        {/* COLUMN 1: THREAD LIST */}
        <aside
          className={cn(
            "flex min-h-0 flex-col border-r border-border/80 bg-card",
            selectedPhone ? "hidden lg:flex" : "flex",
          )}
        >
          <div className="space-y-2.5 border-b border-border/70 p-3">
            <SearchInput
              value={searchInput}
              onChange={setSearchInput}
              placeholder="Search name, phone, Booking ID..."
            />
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: "All", count: counts.all },
                  { id: "unread", label: "Unread", count: counts.unread },
                  { id: "camp", label: "Camp", count: counts.camp },
                  { id: "open24h", label: "24h Open", count: counts.open24h },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors outline-none focus-ring",
                    filter === tab.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-px text-[10.5px] font-bold tabular-nums",
                      filter === tab.id
                        ? "bg-white/20 text-white"
                        : tab.id === "unread" && tab.count > 0
                          ? "bg-signal text-white"
                          : "bg-muted text-foreground",
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-border/60">
            {threadsLoading && !threadsData ? (
              <div className="space-y-3 p-3">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <Skeleton className="size-10 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-3.5 w-32" />
                      <Skeleton className="h-3 w-48" />
                    </div>
                  </div>
                ))}
              </div>
            ) : threads.length === 0 ? (
              <EmptyState
                icon={<MessageCircle />}
                title={filter === "all" && !debouncedSearch ? "No WhatsApp threads yet" : "No matching threads"}
                body={
                  filter === "all" && !debouncedSearch
                    ? "Outbound camp templates and inbound resident WhatsApp messages appear live here."
                    : "Try clearing filters or start a new chat by phone number."
                }
                className="py-12"
              />
            ) : (
              threads.map((t) => {
                const active = t.phone === selectedPhone;
                return (
                  <button
                    key={t.phone}
                    type="button"
                    onClick={() => selectThread(t.phone)}
                    className={cn(
                      "flex w-full items-start gap-3 px-3.5 py-3 text-left transition-colors outline-none focus-ring",
                      active ? "bg-aqua/45" : "hover:bg-muted/45",
                    )}
                  >
                    <div className="relative shrink-0 pt-0.5">
                      <UserAvatar name={t.displayName} size="sm" />
                      {t.within24hWindow && (
                        <span
                          title="24h free-form reply window open"
                          className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-signal ring-2 ring-card"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[13.5px] font-semibold text-foreground">
                          {t.displayName}
                        </span>
                        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                          {relative(t.lastMessageAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {formatPhone(t.phone)}
                        </span>
                        {t.campRegistration && (
                          <span
                            className={cn(
                              "inline-flex items-center rounded-md border px-1.5 py-px font-mono text-[10px] font-semibold",
                              CAMP_STAGE_STYLE[t.campRegistration.status] ?? "border-border bg-muted text-foreground",
                            )}
                          >
                            {t.campRegistration.bookingCode}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="line-clamp-1 text-xs text-muted-foreground">
                          {t.lastDirection === "outbound" ? "You: " : ""}
                          {t.lastPreview || (t.lastTemplateName ? `Template: ${t.lastTemplateName}` : "—")}
                        </p>
                        {t.unreadCount > 0 && (
                          <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-signal px-1.5 text-[11px] font-bold text-white tabular-nums">
                            {t.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* COLUMN 2: LIVE CHAT PANE */}
        <section
          className={cn(
            "flex min-h-0 flex-col bg-background/40",
            !selectedPhone ? "hidden lg:flex" : "flex",
          )}
        >
          {!selectedPhone ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <span className="mb-3 grid size-12 place-items-center rounded-2xl border border-border bg-card text-primary shadow-soft">
                <MessageCircle className="size-6" />
              </span>
              <h2 className="text-base font-semibold text-foreground">Select a resident conversation</h2>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                Pick any thread on the left to inspect their Salarpuria Sanctity Camp Pass, send quick utility
                templates, or reply directly within Meta&apos;s 24-hour customer service window.
              </p>
              <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => setNewOpen(true)}>
                <MessageSquarePlus className="size-3.5" />
                Start conversation by phone
              </Button>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-card px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="lg:hidden"
                    aria-label="Back to threads"
                    onClick={() => setSelectedPhone(null)}
                  >
                    <ArrowLeft className="size-4" />
                  </Button>
                  <UserAvatar name={displayName || selectedPhone} size="sm" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="truncate text-sm font-semibold text-foreground">{displayName}</h2>
                      {detail?.campRegistration && (
                        <span
                          className={cn(
                            "rounded-full border px-2 py-px text-[10.5px] font-semibold",
                            CAMP_STAGE_STYLE[detail.campRegistration.status],
                          )}
                        >
                          {detail.campRegistration.bookingCode} · {CAMP_STATUS_LABELS[detail.campRegistration.status]}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      <span>{formatPhone(selectedPhone)}</span>
                      {(detail?.profile?.customerCode || detail?.campRegistration?.customerCode) && (
                        <span className="font-mono text-[11px]">
                          · {detail?.profile?.customerCode || detail?.campRegistration?.customerCode}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {allowSimulate && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => setSimOpen(true)}
                    >
                      <Sparkles className="size-3.5 text-primary" />
                      Simulate Reply
                    </Button>
                  )}
                  <a
                    href={`tel:+91${selectedPhone}`}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                  >
                    <Phone className="size-3.5" />
                    Call
                  </a>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    className="xl:hidden"
                    aria-label="Toggle patient context"
                    onClick={() => setShowContext((v) => !v)}
                  >
                    <PanelRight className="size-4" />
                  </Button>
                </div>
              </header>

              {/* 24-Hour Customer Service Window Status Strip */}
              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs",
                  windowOpen
                    ? "border-success/25 bg-success-bg/50 text-success"
                    : "border-warning/35 bg-warning-bg/60 text-warning",
                )}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Clock className="size-3.5 shrink-0" />
                  {windowOpen
                    ? `24-hour reply window open · ${formatWindowRemaining(detail?.window.remainingMinutes ?? 0)} remaining for free-form replies`
                    : sandboxMode
                      ? "24-hour inbound window closed (Sandbox mode still allows test text replies, or pick a camp template below)"
                      : "24-hour customer service window closed — use an approved camp template below to re-engage"}
                </span>
                {detail?.campRegistration?.whatsappOptIn === false || detail?.profile?.whatsappOptIn === false ? (
                  <span className="rounded-full bg-danger px-2 py-0.5 text-[10.5px] font-bold text-white">
                    Opted Out
                  </span>
                ) : null}
              </div>

              {/* Messages Feed */}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
                {detailError && <ErrorState message={detailError} onRetry={reloadDetail} />}
                {detailLoading && !detail ? (
                  <div className="space-y-3 py-4">
                    <Skeleton className="h-14 w-3/5 rounded-2xl" />
                    <Skeleton className="ml-auto h-16 w-2/3 rounded-2xl" />
                    <Skeleton className="h-12 w-1/2 rounded-2xl" />
                  </div>
                ) : (detail?.messages ?? []).length === 0 ? (
                  <EmptyState
                    icon={<MessageCircle />}
                    title="No messages in this thread yet"
                    body="Send a quick camp template below or simulate an inbound resident message to start chatting."
                    className="py-12"
                  />
                ) : (
                  (detail?.messages ?? []).map((m) => {
                    const outbound = m.direction === "outbound";
                    const senderName = m.sentByAdminId ? detail?.adminNames[m.sentByAdminId] : null;
                    return (
                      <div key={m.id} className={cn("flex flex-col", outbound ? "items-end" : "items-start")}>
                        <div
                          className={cn(
                            "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed shadow-xs sm:max-w-[76%]",
                            outbound
                              ? "rounded-br-sm bg-primary text-primary-foreground"
                              : "rounded-bl-sm border border-border bg-card text-foreground",
                          )}
                        >
                          {m.templateName && (
                            <div
                              className={cn(
                                "mb-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                                outbound ? "bg-white/15 text-white/90" : "bg-muted text-muted-foreground",
                              )}
                            >
                              Template · {m.templateName}
                            </div>
                          )}
                          {m.messageType === "document" && m.mediaFilename && (
                            <div
                              className={cn(
                                "mb-1.5 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium",
                                outbound
                                  ? "border-white/20 bg-white/10 text-white"
                                  : "border-border bg-muted/50 text-foreground",
                              )}
                            >
                              <FileText className="size-4 shrink-0" />
                              <span className="truncate">{m.mediaFilename}</span>
                            </div>
                          )}
                          <p className="whitespace-pre-wrap break-words">{m.bodyText || m.bodyPreview}</p>
                          <div
                            className={cn(
                              "mt-1.5 flex items-center justify-end gap-1.5 text-[10.5px] tabular-nums",
                              outbound ? "text-white/75" : "text-muted-foreground",
                            )}
                          >
                            {senderName && <span>{senderName.split(" ")[0]} ·</span>}
                            {m.provider === "console" && <span>Sandbox ·</span>}
                            <span title={formatDateTime(m.createdAt)}>{formatTime(m.createdAt)}</span>
                            {outbound && <DeliveryTick status={m.status} />}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Camp Template Quick-Send Bar */}
              <div className="border-t border-border/70 bg-card/85 px-3.5 py-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                    Quick-Send Approved Camp Templates
                  </span>
                  {detail?.campRegistration && (
                    <span className="font-mono text-[11px] text-primary">
                      Auto-fills {detail.campRegistration.bookingCode}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {CAMP_QUICK_TEMPLATES.map((tpl) => {
                    const Icon = tpl.icon;
                    const busy = sendingTemplate === tpl.key;
                    return (
                      <Button
                        key={tpl.key}
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={Boolean(sendingTemplate)}
                        onClick={() => void handleSendTemplate(tpl.key, tpl.label)}
                        className="h-7 gap-1 rounded-full bg-background px-2.5 text-[11.5px] font-medium"
                      >
                        {busy ? <Loader2 className="size-3 animate-spin" /> : <Icon className="size-3 text-primary" />}
                        {tpl.label}
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Live Reply Composer */}
              <div className="border-t border-border/80 bg-card p-3">
                <div className="flex items-end gap-2">
                  <Textarea
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    disabled={freeFormDisabled || sending}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleSendText();
                      }
                    }}
                    placeholder={
                      freeFormDisabled
                        ? "24-hour window closed — use an approved camp template above"
                        : "Type a WhatsApp reply… (Ctrl/Cmd + Enter to send)"
                    }
                    className="min-h-11 max-h-32 resize-none bg-background text-sm"
                    rows={2}
                  />
                  <Button
                    type="button"
                    disabled={freeFormDisabled || sending || !replyDraft.trim()}
                    onClick={() => void handleSendText()}
                    className="h-11 shrink-0 px-4"
                  >
                    {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    <span className="hidden sm:inline">Send</span>
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>

        {/* COLUMN 3: LINKED PATIENT & SALARPURIA CAMP CONTEXT */}
        <aside
          className={cn(
            "min-h-0 overflow-y-auto border-l border-border/80 bg-card p-4",
            showContext ? "fixed inset-y-0 right-0 z-40 w-80 shadow-xl xl:static xl:w-auto xl:shadow-none" : "hidden xl:block",
          )}
        >
          {showContext && (
            <div className="mb-3 flex items-center justify-between border-b border-border pb-2 xl:hidden">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Resident Context
              </span>
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => setShowContext(false)}>
                <X className="size-4" />
              </Button>
            </div>
          )}

          {!selectedPhone ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              Patient profile and camp booking context appear here when a conversation is open.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Resident Profile Card */}
              <div className="rounded-xl border border-border bg-background/60 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  <UserRound className="size-3.5 text-primary" />
                  Resident Profile
                </div>
                <div className="mt-2.5 space-y-1.5 text-xs">
                  <div className="text-sm font-semibold text-foreground">{displayName}</div>
                  <div className="text-muted-foreground tabular-nums">{formatPhone(selectedPhone)}</div>
                  {(detail?.profile?.email || detail?.campRegistration?.email) && (
                    <div className="truncate text-muted-foreground">
                      {detail?.profile?.email || detail?.campRegistration?.email}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {(detail?.profile?.customerCode || detail?.campRegistration?.customerCode) && (
                      <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] font-medium">
                        {detail?.profile?.customerCode || detail?.campRegistration?.customerCode}
                      </span>
                    )}
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium",
                        detail?.profile?.whatsappOptIn === false || detail?.campRegistration?.whatsappOptIn === false
                          ? "bg-danger-bg text-danger"
                          : "bg-success-bg text-success",
                      )}
                    >
                      <ShieldCheck className="size-3" />
                      {detail?.profile?.whatsappOptIn === false || detail?.campRegistration?.whatsappOptIn === false
                        ? "WA Opted Out"
                        : "WA Opted In"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Linked Society Camp Pass */}
              {detail?.campRegistration ? (
                <div className="rounded-xl border border-primary/25 bg-aqua/20 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-primary uppercase tracking-wide">
                      <Building2 className="size-3.5" />
                      {detail.campRegistration.societyName}
                    </span>
                    <span className="font-mono text-xs font-bold text-foreground">
                      {detail.campRegistration.bookingCode}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                        CAMP_STAGE_STYLE[detail.campRegistration.status],
                      )}
                    >
                      {detail.campRegistration.statusLabel}
                    </span>
                    {detail.campRegistration.freeCbcGranted && (
                      <span className="rounded-full bg-success-bg px-2 py-0.5 text-[11px] font-semibold text-success">
                        Free CBC
                      </span>
                    )}
                    {detail.campRegistration.wantsPreTestDoctorConsult && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-foreground ring-1 ring-border">
                        <Stethoscope className="size-3 text-primary" />
                        Dr Consult
                      </span>
                    )}
                  </div>

                  <dl className="mt-3 space-y-1.5 text-xs">
                    {(detail.campRegistration.towerBlock || detail.campRegistration.flatNumber) && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Flat</dt>
                        <dd className="font-medium text-foreground">
                          {[detail.campRegistration.towerBlock, detail.campRegistration.flatNumber]
                            .filter(Boolean)
                            .join(" · ")}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Slot</dt>
                      <dd className="font-medium text-foreground">
                        {detail.campRegistration.bookedSlotLabel || (detail.campRegistration.isWalkIn ? "Walk-in" : "—")}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Payment</dt>
                      <dd className="inline-flex items-center gap-1 font-medium text-foreground tabular-nums">
                        <IndianRupee className="size-3 text-muted-foreground" />
                        {detail.campRegistration.totalAmount > 0
                          ? `${formatINR(detail.campRegistration.paidAmount)} / ${formatINR(detail.campRegistration.totalAmount)} (${detail.campRegistration.paymentStatus})`
                          : "₹0 (Free)"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Report</dt>
                      <dd className="font-medium text-foreground">
                        {detail.campRegistration.latestReport
                          ? `Ready (v${detail.campRegistration.latestReport.version})`
                          : "Pending"}
                      </dd>
                    </div>
                  </dl>

                  {detail.campRegistration.items.length > 0 && (
                    <div className="mt-3 border-t border-primary/15 pt-2.5">
                      <div className="text-[11px] font-semibold text-muted-foreground">Selected Tests &amp; Packages</div>
                      <ul className="mt-1.5 space-y-1 text-xs">
                        {detail.campRegistration.items.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-2">
                            <span className="truncate text-foreground">{item.name}</span>
                            <span className="shrink-0 font-medium text-muted-foreground tabular-nums">
                              {item.unitPrice > 0 ? formatINR(item.unitPrice) : "Free"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="mt-3.5 flex flex-col gap-1.5">
                    <Link
                      href={`/admin/camp?tab=desk&registrationId=${detail.campRegistration.id}`}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                    >
                      Open in Camp Desk
                      <ExternalLink className="size-3" />
                    </Link>
                    <Link
                      href={`/admin/camp?tab=reports&registrationId=${detail.campRegistration.id}`}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      <FileText className="size-3.5 text-primary" />
                      {detail.campRegistration.latestReport ? "Manage Uploaded Report" : "Upload Lab Report"}
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border p-3.5 text-xs text-muted-foreground">
                  No Society Health Camp pass linked to this mobile number yet.
                </div>
              )}

              {/* Recent Home Visits / Leads */}
              {detail && detail.recentBookings.length > 0 && (
                <div className="rounded-xl border border-border bg-background/60 p-3.5">
                  <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Recent Home Visits
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {detail.recentBookings.map((b) => (
                      <li key={b.id} className="flex items-center justify-between gap-2">
                        <Link
                          href={`/admin/bookings/${b.id}`}
                          className="font-mono font-semibold text-primary hover:underline"
                        >
                          {b.code}
                        </Link>
                        <span className="text-muted-foreground">{b.status}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail && detail.recentLeads.length > 0 && (
                <div className="rounded-xl border border-border bg-background/60 p-3.5">
                  <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Waitlist / CRM Leads
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {detail.recentLeads.map((l) => (
                      <li key={l.id} className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-foreground">
                          {l.leadType.replace("_", " ")} · {l.area || "Bengaluru"}
                        </span>
                        <span className="shrink-0 text-muted-foreground">{l.status}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Simulate Inbound Patient Message Dialog (Sandbox / Dev QA) */}
      <Dialog open={simOpen} onOpenChange={setSimOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Simulate Inbound Patient Reply</DialogTitle>
            <DialogDescription>
              Inject a test WhatsApp message from {selectedPhone ? formatPhone(selectedPhone) : "this resident"} to
              verify live Realtime bubbles, unread badges, and 24-hour window unlock.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={simBody}
            onChange={(e) => setSimBody(e.target.value)}
            rows={3}
            placeholder="Type a simulated patient message..."
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSimOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={simBusy || !simBody.trim()} onClick={() => void handleSimulateInbound()}>
              {simBusy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              Inject Inbound Message
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Start New Thread by Phone Dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Start WhatsApp Conversation</DialogTitle>
            <DialogDescription>
              Enter a resident&apos;s 10-digit Indian mobile number to open their WhatsApp thread and send a camp
              template.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            placeholder="10-digit mobile number"
            inputMode="tel"
            onKeyDown={(e) => {
              if (e.key === "Enter") handleStartNewThread();
            }}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={handleStartNewThread}>
              Open Thread
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
