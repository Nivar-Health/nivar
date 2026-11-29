"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertOctagon,
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  FilePenLine,
  Keyboard,
  LayoutDashboard,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  Timer,
  UserRound,
  Video,
  X,
} from "lucide-react";
import { LogoMark } from "@/components/brand/logo";
import { ClinicalVisitTracker } from "@/components/doctor/clinical-visit-tracker";
import { CueBar } from "@/components/doctor/cue-bar";
import { DutyStatusControl } from "@/components/doctor/duty-status-control";
import { usePatientHistory, type PatientHistoryResponse } from "@/components/doctor/longitudinal-history";
import { RedFlagBanner } from "@/components/doctor/red-flag-banner";
import { News2Badge, SeverityBadge, news2Tier } from "@/components/doctor/severity-badge";
import { FeedbackTrigger } from "@/components/feedback/feedback-modal";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { StatusBadge } from "@/components/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { UserMenu } from "@/components/user-menu";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import type { EcgChunk, StethChunk } from "@/lib/device-sim";
import { STATUS_META } from "@/lib/format";
import {
  useBooking,
  useDeviceStatus,
  useNotifications,
  useSocketConnected,
  useSocketEvent,
  type DeviceStatusMap,
} from "@/lib/socket";
import { populated, type Booking, type BookingRemovedEvent, type BookingStatus, type ClinicalAlert } from "@/lib/types";
import { useStatusAutoScroll } from "@/lib/use-status-auto-scroll";
import { cn } from "@/lib/utils";
import { GENDER_SHORT } from "./clinical";
import { ConsultPanel } from "./consult-panel";
import { EcgPanel, StethPanel } from "./devices";
import {
  formatElapsed,
  statusAt,
  useClinicalHotkeys,
  useDoctorQueue,
  useLiveFeed,
  useNow,
  type LiveFeed,
} from "./hooks";
import { PatientColumn } from "./patient-panel";
import { ReportEditor, type ClinicalTab } from "./report-editor";
import { ReportSummary } from "./report-summary";
import { useReportDraft } from "./use-report-draft";
import { VitalsStrip } from "./vitals";

// ---------------------------------------------------------------------------
// Top Bar Helpers
// ---------------------------------------------------------------------------

function ConsultClock({ booking }: { booking: Booking }) {
  const inConsult = booking.status === "consult";
  const now = useNow(1000, inConsult);
  const start = statusAt(booking, "consult");
  if (!start) return null;
  if (inConsult) {
    return (
      <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary pr-2.5 pl-2 text-xs font-semibold text-primary-foreground">
        <Video className="size-3.5" aria-hidden />
        <span className="font-mono tabular-nums">{formatElapsed(now - start)}</span>
      </span>
    );
  }
  const end = statusAt(booking, "reporting") ?? statusAt(booking, "completed");
  if (!end || end < start) return null;
  return (
    <span className="hidden h-7 items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs font-medium text-muted-foreground md:inline-flex">
      <Timer className="size-3.5" />
      {Math.max(1, Math.round((end - start) / 60000))}m
    </span>
  );
}

function LiveIndicator({ live }: { live: boolean }) {
  const connected = useSocketConnected();
  if (!connected) {
    return (
      <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-[#D97706]/40 bg-[#FEF3C7] px-2 text-[11px] font-semibold text-[#92400E]">
        <span className="size-1.5 rounded-full bg-[#D97706]" /> Reconnecting
      </span>
    );
  }
  if (!live) return null;
  return (
    <span className="hidden h-6 shrink-0 items-center gap-1.5 rounded-full border border-[#147A74]/40 bg-[#E6F4F3] px-2 text-[11px] font-semibold text-[#0F5C58] sm:inline-flex">
      <span className="live-dot size-1.5 text-signal" /> Live
    </span>
  );
}

/** Queue switcher dropdown in top Clinical Safety Bar so doctors see live counts & switch visits fast. */
function QueueSwitcher({ currentId }: { currentId: string }) {
  const router = useRouter();
  const q = useDoctorQueue({ includeCompleted: false });
  const totalActive =
    q.lane0Stat.length + q.lane1LiveWaiting.length + q.lane2PreWarm.length + q.lane3AsyncSignoff.length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-semibold text-foreground transition-colors outline-none hover:bg-muted focus-ring"
          />
        }
      >
        <LogoMark className="size-5" />
        <span className="hidden sm:inline">Queue</span>
        <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[10px] font-bold tabular-nums">
          {totalActive}
        </span>
        {q.lane0Stat.length > 0 && (
          <span className="rounded-full bg-[#DC2626] px-1.5 py-px text-[10px] font-bold text-white tabular-nums">
            {q.lane0Stat.length} STAT
          </span>
        )}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuItem onClick={() => router.push("/doctor")} className="font-semibold">
          <LayoutDashboard className="size-4" />
          Open Full 4-Lane Triage Dashboard
        </DropdownMenuItem>
        <DropdownMenuSeparator />

        {q.lane0Stat.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-[#9B1C1C]">Lane 0 · STAT ({q.lane0Stat.length})</DropdownMenuLabel>
            {q.lane0Stat.map((b) => (
              <DropdownMenuItem
                key={b.id}
                onClick={() => router.push(`/doctor/consults/${b.id}`)}
                className={cn("justify-between", b.id === currentId && "bg-muted font-semibold")}
              >
                <span className="truncate">{b.patient.name}</span>
                <SeverityBadge tier="stat" label={`N2 ${b.news2Score ?? 0}`} size="xs" />
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}

        {q.lane1LiveWaiting.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuLabel>Lane 1 · Live Waiting ({q.lane1LiveWaiting.length})</DropdownMenuLabel>
            {q.lane1LiveWaiting.map((b) => (
              <DropdownMenuItem
                key={b.id}
                onClick={() => router.push(`/doctor/consults/${b.id}`)}
                className={cn("justify-between", b.id === currentId && "bg-muted font-semibold")}
              >
                <span className="truncate">{b.patient.name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{b.code}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}

        {q.lane2PreWarm.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuLabel>Lane 2 · RN Pre-Warm ({q.lane2PreWarm.length})</DropdownMenuLabel>
            {q.lane2PreWarm.slice(0, 5).map((b) => (
              <DropdownMenuItem
                key={b.id}
                onClick={() => router.push(`/doctor/consults/${b.id}`)}
                className={cn("justify-between", b.id === currentId && "bg-muted font-semibold")}
              >
                <span className="truncate">{b.patient.name}</span>
                <span className="text-[11px] text-muted-foreground">{b.status.replace("_", " ")}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}

        {q.lane3AsyncSignoff.length > 0 && (
          <DropdownMenuGroup>
            <DropdownMenuLabel>Lane 3 · Async Reports ({q.lane3AsyncSignoff.length})</DropdownMenuLabel>
            {q.lane3AsyncSignoff.slice(0, 5).map((b) => (
              <DropdownMenuItem
                key={b.id}
                onClick={() => router.push(`/doctor/consults/${b.id}`)}
                className={cn("justify-between", b.id === currentId && "bg-muted font-semibold")}
              >
                <span className="truncate">{b.patient.name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{b.code}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}

        {totalActive === 0 && (
          <div className="px-2 py-3 text-center text-xs text-muted-foreground">No other active visits in queue.</div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Pinned Clinical Safety Top Bar (56px) */
function ClinicalSafetyTopBar({
  booking,
  history,
  live,
  loading,
  onOpenShortcuts,
}: {
  booking: Booking | null;
  history: PatientHistoryResponse | null;
  live: boolean;
  loading: boolean;
  onOpenShortcuts: () => void;
}) {
  const allergies = history?.patient?.allergies ?? [];
  const liveEval = booking ? evaluateClinicalAlerts(booking.vitals, booking.ecg) : null;

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-md">
      <div className="flex h-14 items-center gap-2 px-2.5 sm:gap-2.5 sm:px-3 lg:px-4">
        <QueueSwitcher currentId={booking?.id ?? ""} />
        <span className="hidden h-6 w-px shrink-0 bg-border sm:block" aria-hidden />

        {booking ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] sm:gap-2.5 [&::-webkit-scrollbar]:hidden">
            <div className="min-w-0 flex-1 sm:flex-initial">
              <p className="flex min-w-0 items-baseline gap-1 text-sm leading-tight font-bold text-foreground">
                <span className="min-w-0 truncate">{booking.patient.name}</span>
                <span className="shrink-0 font-normal text-muted-foreground">
                  {booking.patient.age}
                  {GENDER_SHORT[booking.patient.gender]}
                </span>
              </p>
              <p className="truncate font-mono text-[10px] text-muted-foreground">{booking.code}</p>
            </div>

            {/* Pinned Allergy Chip */}
            {allergies.length > 0 ? (
              <span
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border-2 border-[#DC2626] bg-[#FDE8E8] px-1.5 text-[10px] font-bold text-[#9B1C1C] sm:px-2.5 sm:text-[11px]"
                title={allergies.map((a) => a.substance).join(", ")}
              >
                <AlertOctagon className="size-3 shrink-0 sm:size-3.5" aria-hidden />
                <span className="max-w-[84px] truncate sm:max-w-none">
                  Allergy: {allergies.map((a) => a.substance).slice(0, 2).join(", ")}
                  {allergies.length > 2 ? ` +${allergies.length - 2}` : ""}
                </span>
              </span>
            ) : (
              <span className="hidden h-6 shrink-0 items-center gap-1 rounded-full border border-[#16A34A]/30 bg-[#ECFDF5] px-2 text-[10px] font-semibold text-[#166534] lg:inline-flex">
                <ShieldCheck className="size-3" aria-hidden />
                NKDA
              </span>
            )}

            {/* Live NEWS2 Severity Badge */}
            {liveEval && (
              <>
                <SeverityBadge
                  tier={news2Tier(
                    booking.news2Score ?? liveEval.news2Score,
                    booking.highestAlertSeverity ?? liveEval.highestSeverity,
                    liveEval.hasSingleParameter3,
                  )}
                  label={`NEWS2 ${booking.news2Score ?? liveEval.news2Score}`}
                  size="xs"
                  className="shrink-0 gap-1 px-1.5 sm:hidden"
                />
                <News2Badge
                  score={booking.news2Score ?? liveEval.news2Score}
                  severity={booking.highestAlertSeverity ?? liveEval.highestSeverity}
                  hasSingleParameter3={liveEval.hasSingleParameter3}
                  size="xs"
                  className="hidden shrink-0 sm:inline-flex"
                />
              </>
            )}

            {/* Unhidden from md+ (#2) */}
            <StatusBadge status={booking.status} audience="staff" size="sm" className="hidden md:inline-flex" />
            <LiveIndicator live={live} />
          </div>
        ) : (
          <div className="flex flex-1 items-center gap-3">{loading && <Skeleton className="h-7 w-48" />}</div>
        )}

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {booking && <ConsultClock booking={booking} />}
          <DutyStatusControl role="doctor" compact className="hidden sm:inline-flex" />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenShortcuts}
            title="Keyboard shortcuts (Shift+?)"
            aria-label="Keyboard shortcuts"
            className="hidden h-8 px-2 text-xs md:inline-flex"
          >
            <Keyboard className="size-3.5" />
            <kbd className="font-mono text-[10px] text-muted-foreground">?</kbd>
          </Button>
          <FeedbackTrigger
            variant="compact"
            source="doctor_portal"
            authenticated
            bookingId={booking?.id ?? null}
            label="Feedback"
            iconOnlyOnMobile
            className="hidden h-8 xl:inline-flex"
          />
          <NotificationBell align="end" className="size-8" />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Zero-Scroll 3-Column Cockpit Body (+ Single-Mount Zero-Drop Mobile Tabs)
// ---------------------------------------------------------------------------

type MobilePane = "stage" | "patient" | "clinical";
const DOCTOR_AUTO_SCROLL_STATUSES: BookingStatus[] = ["consult", "reporting", "completed"];

function WorkspaceBody({
  booking,
  setBooking,
  reload,
  ecg,
  steth,
  devices,
  history,
  historyLoading,
  onOpenShortcuts,
}: {
  booking: Booking;
  setBooking: (b: Booking) => void;
  reload: () => void;
  ecg: LiveFeed<EcgChunk>;
  steth: LiveFeed<StethChunk>;
  devices: DeviceStatusMap;
  history: PatientHistoryResponse | null;
  historyLoading: boolean;
  onOpenShortcuts: () => void;
}) {
  const report = useReportDraft(booking, setBooking);
  const [clinicalTab, setClinicalTab] = useState<ClinicalTab>(() =>
    booking.status === "reporting" ? "orders" : "soap",
  );
  const [mobilePane, setMobilePane] = useState<MobilePane>(() =>
    booking.status === "reporting" || booking.status === "completed" ? "clinical" : "stage",
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [videoPip, setVideoPip] = useState(false);

  const completed = booking.status === "completed";
  const cancelled = booking.status === "cancelled";
  const nurse = populated(booking.nurse);

  // Smart status-transition auto-scroll (#12):
  // - `consult` -> focus Video Stage
  // - `reporting` -> focus Step 3 Review & Publish
  // - `completed` -> focus Sealed Summary
  // Guards active typing by showing a 1-tap non-intrusive jump pill!
  const resolveAutoScrollTarget = useCallback((next: BookingStatus) => {
    if (next === "consult") return "#video-consult";
    if (next === "reporting") return "#doctor-clinical-editor";
    if (next === "completed") return "#doctor-clinical-summary";
    return null;
  }, []);

  const handleBeforeAutoScroll = useCallback((next: BookingStatus) => {
    if (next === "consult") {
      setMobilePane("stage");
    } else if (next === "reporting") {
      setMobilePane("clinical");
      setClinicalTab("orders");
    } else if (next === "completed") {
      setMobilePane("clinical");
    }
  }, []);

  const { jumpPrompt, scrollToTarget, dismissPrompt } = useStatusAutoScroll(booking.status, {
    triggerStatuses: DOCTOR_AUTO_SCROLL_STATUSES,
    resolveTarget: resolveAutoScrollTarget,
    onBeforeScroll: handleBeforeAutoScroll,
    block: "start",
    guardTyping: true,
    labels: {
      consult: "Video consult is live — Jump to video stage",
      reporting: "Consult ended — Jump to Step 3 Review & Publish",
      completed: "Report signed & published — View summary",
    },
  });

  const focusRedFlag = useCallback(() => {
    const el = document.getElementById("red-flag-alert-banner");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus();
    }
  }, []);

  const jumpToEcg = useCallback(() => {
    setMobilePane("stage");
    window.setTimeout(() => {
      document.getElementById("ecg-telemetry-panel")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  }, []);

  useClinicalHotkeys({
    onHelp: onOpenShortcuts,
    onTab: (idx) => {
      const map: Record<1 | 2 | 3, ClinicalTab> = { 1: "soap", 2: "erx", 3: "orders" };
      setClinicalTab(map[idx]);
      setMobilePane("clinical");
    },
    onFocusAlert: focusRedFlag,
    onSaveDraft: () => {
      if (!completed && !cancelled && report.canDraft) void report.flush();
    },
    onOpenPublishPreview: () => {
      if (!completed && !cancelled && report.canPublish) {
        setMobilePane("clinical");
        setPreviewOpen(true);
      }
    },
  });

  // Keep VideoCall mounted via CSS visibility on mobile (never unmounts when switching tabs!).
  // When floating PiP is active on mobile and user switches to `patient` or `clinical` tab,
  // keep the stage wrapper rendered while hiding only the inline non-PiP telemetry cards.
  const stageHiddenOnMobile = mobilePane !== "stage";
  const keepStageWrapperForPip = stageHiddenOnMobile && videoPip;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Slim 38px Pinned Live Nurse & Patient Visit Progress Strip (#2) */}
      <ClinicalVisitTracker booking={booking} />

      {/* Non-intrusive Auto-Scroll Jump Pill when Doctor is actively typing (#12) */}
      {jumpPrompt && (
        <div
          role="status"
          className="fixed top-[104px] left-1/2 z-40 -translate-x-1/2 animate-in fade-in slide-in-from-top-2 duration-200"
        >
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-primary py-1.5 pr-2 pl-3.5 text-xs font-semibold text-white shadow-lift">
            <span className="live-dot size-1.5 text-signal" aria-hidden />
            <span>{jumpPrompt.label}</span>
            <button
              type="button"
              onClick={scrollToTarget}
              className="inline-flex h-6 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] font-bold text-ink hover:bg-white/90"
            >
              Jump <ArrowDown className="size-3" aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Dismiss jump prompt"
              onClick={dismissPrompt}
              className="grid size-6 place-items-center rounded-full text-white/75 hover:bg-white/15 hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Pinned Closed-Loop Red-Flag Alert Banner */}
      <div className="shrink-0 px-3 pt-2.5 lg:px-4">
        <RedFlagBanner booking={booking} mode="doctor" onBookingUpdated={setBooking} />
      </div>

      {/* Tablet / Mobile Segmented Tab Switcher (< 1280px) */}
      <div className="sticky top-14 z-20 border-b border-border bg-background/95 px-3 py-2 backdrop-blur-md xl:hidden">
        <div role="tablist" aria-label="Workspace sections" className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {(
            [
              { id: "stage", label: "Video & Telemetry", icon: Activity },
              { id: "patient", label: "Patient & EHR", icon: UserRound },
              { id: "clinical", label: completed ? "Signed Report" : "Rx & Sign", icon: FilePenLine },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = mobilePane === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobilePane(t.id)}
                className={cn(
                  "flex h-9 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors",
                  active ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Single Unified Responsive 3-Column Clinical Cockpit (Zero-Drop Mounted Video!)
          - Desktop >= 1280px (`xl:`): 24% | 38% | 38% with `pb-16` clearance for bottom PiP & Chat Dock.
          - Tablet / Mobile (< 1280px): toggles pane visibility via CSS `hidden` so <VideoCall> NEVER unmounts! */}
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 px-3 py-3.5 pb-28 xl:grid xl:grid-cols-[24%_minmax(0,38%)_minmax(0,38%)] xl:overflow-hidden xl:p-3.5 xl:pb-16">
        {/* Column 1: Patient & Longitudinal History */}
        <aside
          className={cn("min-h-0 xl:block xl:overflow-y-auto xl:pr-1", mobilePane !== "patient" && "hidden")}
          aria-label="Patient context and longitudinal history"
        >
          <PatientColumn booking={booking} history={history} historyLoading={historyLoading} />
        </aside>

        {/* Column 2: Video Call, Bedside Suggestions, Vitals Deck, ECG & Stethoscope */}
        <section
          className={cn(
            "min-h-0 xl:block xl:overflow-y-auto xl:pr-1",
            stageHiddenOnMobile && !keepStageWrapperForPip && "hidden",
          )}
          aria-label="Video, vitals and live telemetry"
        >
          <div className="flex flex-col gap-3">
            <ConsultPanel
              booking={booking}
              liveHeartRate={ecg.heartRate}
              onStartConsult={report.startConsult}
              starting={report.busy === "starting"}
              onEndConsult={report.endCall}
              ending={report.busy === "ending"}
              pip={videoPip}
              onPipChange={setVideoPip}
              hideChrome={keepStageWrapperForPip}
            />
            <div className={cn("flex flex-col gap-3", keepStageWrapperForPip && "hidden xl:flex")}>
              <VitalsStrip vitals={booking.vitals} liveHeartRate={ecg.heartRate} />
              <section
                className="flex flex-col gap-4 rounded-2xl border bg-card p-3.5 shadow-soft"
                aria-label="Telemetry deck"
              >
                <EcgPanel
                  booking={booking}
                  feed={ecg}
                  status={devices}
                  draft={completed ? undefined : report.draft}
                  onUpdateDraft={completed ? undefined : report.setDraft}
                  readOnly={completed || cancelled}
                  onNeedFullSamples={reload}
                />
                <div className="h-px bg-border" />
                <StethPanel
                  booking={booking}
                  feed={steth}
                  status={devices}
                  draft={completed ? undefined : report.draft}
                  onUpdateDraft={completed ? undefined : report.setDraft}
                  readOnly={completed || cancelled}
                  onNeedFullSamples={reload}
                />
              </section>
            </div>
          </div>
        </section>

        {/* Column 3: 3-Step Guided Clinical & Prescription Wizard OR Sealed Report Summary */}
        <section
          id={completed ? "doctor-clinical-summary" : "doctor-clinical-editor"}
          className={cn(
            "scroll-mt-24 flex min-h-0 flex-col xl:flex xl:overflow-hidden",
            mobilePane !== "clinical" && "hidden",
          )}
          aria-label="Clinical assessment, e-Rx and report sign-off"
        >
          {completed && booking.report ? (
            <ReportSummary booking={booking} report={booking.report} onBookingUpdated={setBooking} />
          ) : cancelled ? (
            <div className="rounded-2xl border border-dashed bg-card px-5 py-10 text-center text-sm text-muted-foreground">
              This visit was cancelled{booking.cancelReason ? ` (${booking.cancelReason})` : ""}. No clinical report is
              required.
            </div>
          ) : (
            <ReportEditor
              booking={booking}
              report={report}
              onBookingUpdated={setBooking}
              activeTab={clinicalTab}
              onTabChange={setClinicalTab}
              previewOpen={previewOpen}
              onPreviewOpenChange={setPreviewOpen}
              onJumpToEcg={jumpToEcg}
            />
          )}
        </section>
      </div>

      {/* LinkedIn-Style Collapsible Floating Bottom-Right Clinical Chat Dock (#3) */}
      {!cancelled && (
        <CueBar
          bookingId={booking.id}
          role="doctor"
          patientName={booking.patient.name}
          bookingCode={booking.code}
          counterpartName={nurse?.name}
        />
      )}
    </div>
  );
}

function WorkspaceSkeleton() {
  return (
    <div className="grid flex-1 gap-4 p-4 xl:grid-cols-[24%_38%_38%]">
      <div className="flex flex-col gap-3">
        <Skeleton className="h-[240px] rounded-2xl" />
        <Skeleton className="h-[260px] rounded-2xl" />
      </div>
      <Skeleton className="h-[540px] rounded-2xl" />
      <Skeleton className="h-[540px] rounded-2xl" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main ConsultWorkspace Entry
// ---------------------------------------------------------------------------

export function ConsultWorkspace({ bookingId }: { bookingId: string }) {
  useNotifications();
  const { booking, setBooking, loading, error, errorStatus, reload } = useBooking(bookingId);
  const { data: history, loading: historyLoading } = usePatientHistory(booking);
  const ecg = useLiveFeed(bookingId, "ecg");
  const steth = useLiveFeed(bookingId, "steth");
  const devices = useDeviceStatus(bookingId);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [reassignedNotice, setReassignedNotice] = useState<string | null>(null);

  // Refresh booking alerts immediately when a new clinical alert fires
  useSocketEvent<{ alert: ClinicalAlert }>("alert:created", (payload) => {
    if (payload?.alert?.bookingId === bookingId) reload();
  });

  // Surface clean reassignment notice if Admin moves this visit away mid-consult
  useSocketEvent<BookingRemovedEvent>("booking:removed", (payload) => {
    if (payload?.bookingId === bookingId) {
      setReassignedNotice(payload.reason || "This visit was reassigned to another doctor.");
    }
  });

  const visitOpen = booking ? STATUS_META[booking.status].live : false;
  const live = visitOpen && (ecg.live || steth.live || booking?.status === "consult");

  return (
    <div className="flex min-h-dvh flex-col bg-background xl:h-dvh xl:overflow-hidden">
      <ClinicalSafetyTopBar
        booking={booking}
        history={history}
        live={live}
        loading={loading}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      {reassignedNotice && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D97706] bg-[#FEF3C7] px-4 py-2.5 text-sm font-medium text-[#92400E]"
        >
          <span>{reassignedNotice}</span>
          <Link href="/doctor" className={cn(buttonVariants({ size: "sm" }), "h-8")}>
            <ArrowLeft className="size-3.5" /> Return to Queue
          </Link>
        </div>
      )}

      {booking ? (
        <WorkspaceBody
          key={booking.id}
          booking={booking}
          setBooking={setBooking}
          reload={reload}
          ecg={ecg}
          steth={steth}
          devices={devices}
          history={history}
          historyLoading={historyLoading}
          onOpenShortcuts={() => setShortcutsOpen((v) => !v)}
        />
      ) : loading ? (
        <WorkspaceSkeleton />
      ) : (
        <div className="grid flex-1 place-items-center px-4 py-16">
          <div className="flex max-w-sm flex-col items-center gap-3 text-center">
            <span className="grid size-12 place-items-center rounded-full border border-border bg-card text-destructive">
              <ShieldAlert className="size-6" />
            </span>
            <h1 className="font-display text-2xl">
              {errorStatus === 403
                ? "Not your consult"
                : errorStatus === 404
                  ? "We couldn't find this consult"
                  : "Couldn't open consult"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {errorStatus === 403
                ? "This visit is assigned to another doctor."
                : errorStatus === 404
                  ? "It may have been cancelled or reassigned."
                  : (error ?? "Try again in a moment.")}
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {errorStatus !== 403 && errorStatus !== 404 && (
                <Button size="lg" className="px-4" onClick={reload}>
                  <RotateCw /> Try again
                </Button>
              )}
              <Link
                href="/doctor"
                className={cn(
                  buttonVariants({ variant: errorStatus === 403 || errorStatus === 404 ? "default" : "outline", size: "lg" }),
                  "px-4",
                )}
              >
                <ArrowLeft /> Back to consults
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Cheatsheet Modal (Shift + ?) */}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display text-xl">
              <Keyboard className="size-5 text-primary" />
              Clinical Cockpit Shortcuts
            </DialogTitle>
            <DialogDescription>
              Non-modifier keys are safely paused while typing inside text inputs.
            </DialogDescription>
          </DialogHeader>
          <dl className="flex flex-col divide-y divide-border text-sm">
            {[
              { keys: "Alt + 1 / 2 / 3", desc: "Jump wizard steps: 1 Assessment / 2 e-Rx / 3 Review & Publish" },
              { keys: "Alt + A", desc: "Focus active Red-Flag Clinical Alert banner" },
              { keys: "⌘ / Ctrl + S", desc: "Force-save clinical draft to server" },
              { keys: "⌘ / Ctrl + Enter", desc: "Open Annexure-2 Preview & Sign modal (never silent publish)" },
              { keys: "Space", desc: "Play / Pause recorded stethoscope clip (when telemetry focused)" },
              { keys: "Shift + ?", desc: "Toggle this keyboard shortcut guide" },
            ].map((s) => (
              <div key={s.keys} className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-xs text-muted-foreground">{s.desc}</dt>
                <dd className="shrink-0 rounded-md border bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
                  {s.keys}
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </div>
  );
}
