"use client";

import { useMemo, useState } from "react";
import {
  BadgeCheck,
  Camera,
  FilePenLine,
  FlaskConical,
  House,
  Loader2,
  Maximize2,
  Navigation,
  PhoneOff,
  PictureInPicture2,
  PlayCircle,
  UserRoundCheck,
  Video,
} from "lucide-react";
import { BedsideSuggestionsTray } from "@/components/doctor/bedside-suggestions";
import { VideoCall, type VideoHudContext } from "@/components/live/video-call";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { UserAvatar } from "@/components/user-menu";
import { useAuth } from "@/lib/auth";
import { evaluateClinicalAlerts } from "@/lib/clinical-alerts";
import { firstName } from "@/lib/format";
import { useSignalling, useSocketConnected } from "@/lib/socket";
import { populated, type Booking } from "@/lib/types";
import { cn } from "@/lib/utils";
import { GENDER_SHORT } from "./clinical";

function Participant({ name, role, tone }: { name: string; role: string; tone: "patient" | "nurse" }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5">
      <span
        className={cn(
          "grid size-12 place-items-center rounded-full text-sm font-semibold ring-4",
          tone === "patient"
            ? "bg-white text-ink ring-white/10"
            : "bg-white/10 text-white ring-white/10",
        )}
      >
        {name
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((p) => p[0])
          .join("")
          .toUpperCase()}
      </span>
      <div className="flex min-w-0 flex-col items-center">
        <span className="max-w-[120px] truncate text-xs font-semibold text-white">{name}</span>
        <span className="text-[10px] text-white/60">{role}</span>
      </div>
    </div>
  );
}

function Stage({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "relative flex min-h-[210px] flex-col items-center justify-center gap-4 overflow-hidden rounded-xl bg-ink px-5 py-5 text-center text-white",
        className,
      )}
    >
      <div className="relative flex w-full flex-col items-center gap-3.5">{children}</div>
    </div>
  );
}

const WAITING_STATES: Record<string, { icon: React.ReactNode; title: (nurse: string) => string; body: string }> = {
  assigned: {
    icon: <UserRoundCheck />,
    title: (n) => `${n} is assigned to this visit`,
    body: "You can pre-read longitudinal history while the nurse travels to the patient.",
  },
  en_route: {
    icon: <Navigation />,
    title: (n) => `${n} is on the way`,
    body: "Live vitals & ECG appear once the nurse arrives and begins tests.",
  },
  arrived: {
    icon: <House />,
    title: (n) => `${n} has arrived`,
    body: "Nurse is setting up kit and verifying TPG teleconsult consent.",
  },
  testing: {
    icon: <FlaskConical />,
    title: () => "Tests in progress at bedside",
    body: "Watch live vitals & ECG below — or start the video consult directly right now.",
  },
  reporting: {
    icon: <FilePenLine />,
    title: () => "Consult ended — awaiting signature",
    body: "Complete SOAP / e-Rx and sign to issue the official clinical PDF.",
  },
  completed: {
    icon: <BadgeCheck />,
    title: () => "Signed report published",
    body: "Visit complete. Use the right panel to download PDF, share securely, or issue an addendum.",
  },
  cancelled: {
    icon: <PhoneOff />,
    title: () => "Visit cancelled",
    body: "This booking was cancelled.",
  },
};

const ENDED = ["reporting", "completed", "cancelled"];

export function ConsultPanel({
  booking,
  liveHeartRate,
  onStartConsult,
  starting = false,
  onEndConsult,
  ending,
  pip = false,
  onPipChange,
  hideChrome = false,
}: {
  booking: Booking;
  liveHeartRate?: number | null;
  /** Allows assigned doctor to transition `testing -> consult` directly. */
  onStartConsult?: () => Promise<boolean>;
  starting?: boolean;
  /** Ends the consult for everyone (status reporting). Resolves true on success. */
  onEndConsult: () => Promise<boolean>;
  ending: boolean;
  /** Floating PiP mode state synced with workspace so mobile tab switches keep PiP floating. */
  pip?: boolean;
  onPipChange?: (pip: boolean) => void;
  /** When mobile doctor switches tabs while floating PiP is active, hide inline panel chrome while keeping VideoCall mounted. */
  hideChrome?: boolean;
}) {
  const { user } = useAuth();
  const signalling = useSignalling();
  const connected = useSocketConnected();
  const [joined, setJoined] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const nurse = populated(booking.nurse);
  const nurseName = nurse ? firstName(nurse.name) : "The nurse";
  const inConsult = booking.status === "consult";
  const inTesting = booking.status === "testing";
  const showCall = inConsult && joined && signalling;
  const waiting = WAITING_STATES[booking.status];
  const ended = ENDED.includes(booking.status);

  const hudContext = useMemo<VideoHudContext>(() => {
    const v = booking.vitals;
    const parts: string[] = [];
    if (v?.bpSystolic && v?.bpDiastolic) parts.push(`BP ${v.bpSystolic}/${v.bpDiastolic}`);
    const hr = liveHeartRate ?? v?.heartRate ?? booking.ecg?.heartRate;
    if (hr) parts.push(`HR ${Math.round(hr)}`);
    if (v?.spo2) parts.push(`SpO2 ${v.spo2}%`);
    if (typeof v?.sugar === "number") parts.push(`Sugar ${v.sugar}`);
    const evalResult = evaluateClinicalAlerts(v, booking.ecg);
    return {
      patientName: booking.patient.name,
      patientMeta: `${booking.patient.age}${GENDER_SHORT[booking.patient.gender]} · ${booking.code}`,
      vitalsSummary: parts.length ? parts.join(" · ") : undefined,
      news2Score: booking.news2Score ?? evalResult.news2Score,
      alertSeverity: booking.highestAlertSeverity ?? evalResult.highestSeverity,
    };
  }, [booking, liveHeartRate]);

  return (
    <section
      id="video-consult"
      aria-label="Video consult"
      className={cn(
        "scroll-mt-24 flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-soft transition-shadow",
        inConsult && !showCall && "border-[#147A74] ring-1 ring-[#147A74]/20",
        hideChrome && "border-0 bg-transparent p-0 shadow-none",
      )}
    >
      {!hideChrome && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
                inConsult ? "bg-primary text-primary-foreground" : "border border-border bg-card text-foreground",
              )}
            >
              <Video />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-sm leading-tight font-semibold">Live Video Consult</h3>
              <p className="truncate text-xs text-muted-foreground">
                {booking.patient.name}
                {nurse ? ` · RN ${nurse.name}` : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {inConsult ? (
              <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-primary px-2.5 text-xs font-medium text-primary-foreground">
                <span className="live-dot size-1.5 text-signal" />
                {showCall ? "On call" : "Waiting for you"}
              </span>
            ) : (
              <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-muted px-2.5 text-xs font-medium text-muted-foreground">
                {booking.status === "reporting" || booking.status === "completed"
                  ? "Ended"
                  : booking.status === "cancelled"
                    ? "Cancelled"
                    : inTesting
                      ? "Ready to start"
                      : "Not started"}
              </span>
            )}
            {inConsult && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmEnd(true)}
                disabled={ending}
                className="h-7 px-2.5 text-xs"
              >
                {ending ? <Loader2 className="size-3.5 animate-spin" /> : <PhoneOff className="size-3.5" />}
                End consult
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Placeholder strip shown inline while VideoCall is floating in bottom-left PiP */}
      {!hideChrome && showCall && pip && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#147A74]/35 bg-[#E6F4F3]/60 px-3 py-2.5 text-xs">
          <span className="flex items-center gap-2 font-semibold text-[#014C5E]">
            <PictureInPicture2 className="size-4 shrink-0 text-[#147A74]" aria-hidden />
            Video call floating in bottom-left Picture-in-Picture
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onPipChange?.(false)}
            className="h-7 bg-white px-2.5 text-xs"
          >
            <Maximize2 className="size-3" /> Restore inline
          </Button>
        </div>
      )}

      {showCall ? (
        <VideoCall
          signalling={signalling}
          bookingId={booking.id}
          self={{ name: user?.name ?? "Doctor", role: "doctor" }}
          compact
          hudContext={hudContext}
          enablePip
          enableFullscreen
          pip={pip}
          onPipChange={onPipChange}
          fullscreenAccessory={<BedsideSuggestionsTray bookingId={booking.id} variant="dark" defaultExpanded />}
          onLeave={() => {
            setJoined(false);
            onPipChange?.(false);
          }}
          className="h-auto min-h-[290px]"
        />
      ) : !hideChrome && inConsult ? (
        <Stage>
          <div className="flex items-start justify-center gap-6">
            <Participant name={booking.patient.name} role="Patient" tone="patient" />
            {nurse && <Participant name={nurse.name} role="Bedside RN" tone="nurse" />}
          </div>
          <p className="max-w-[300px] text-xs text-white/75">
            {firstName(booking.patient.name)} and {nurseName} are waiting. Join video below.
          </p>
          <Button
            size="lg"
            onClick={() => setJoined(true)}
            disabled={!signalling || !connected}
            className="h-10 gap-2 rounded-full bg-white px-5 text-sm font-semibold text-ink hover:bg-white/90"
          >
            <Camera className="size-4" />
            {connected ? "Join Video Consult" : "Connecting..."}
          </Button>
        </Stage>
      ) : !hideChrome && waiting ? (
        <Stage className={ended ? "min-h-[124px] py-4" : "min-h-[190px]"}>
          <span className="grid size-11 place-items-center rounded-xl bg-white/10 text-white ring-1 ring-white/10 [&_svg]:size-5">
            {waiting.icon}
          </span>
          <div className="flex flex-col items-center gap-1">
            <p className="text-sm font-semibold">{waiting.title(nurseName)}</p>
            <p className="max-w-[320px] text-xs leading-relaxed text-white/65">{waiting.body}</p>
          </div>
          {inTesting && onStartConsult && (
            <Button
              size="sm"
              disabled={starting}
              onClick={() => {
                void onStartConsult().then((ok) => {
                  if (ok) setJoined(true);
                });
              }}
              className="h-9 gap-1.5 rounded-full bg-white px-4 text-xs font-semibold text-ink hover:bg-white/90"
            >
              {starting ? <Loader2 className="size-3.5 animate-spin" /> : <PlayCircle className="size-4" />}
              {starting ? "Starting consult..." : "Start Video Consult"}
            </Button>
          )}
          {!inTesting && nurse && !ended && (
            <div className="flex items-center gap-2 rounded-full bg-white/8 py-1 pr-3 pl-1 ring-1 ring-white/10">
              <UserAvatar name={nurse.name} size="sm" />
              <span className="text-xs text-white/85">{nurse.name}</span>
            </div>
          )}
        </Stage>
      ) : null}

      {/* 1-Tap In-Call Doctor -> Nurse Bedside Suggestions Tray (testing & consult) */}
      {!hideChrome && (inTesting || inConsult) && (
        <BedsideSuggestionsTray bookingId={booking.id} variant="light" defaultExpanded={false} />
      )}

      <Dialog open={confirmEnd} onOpenChange={(open) => !ending && setConfirmEnd(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display text-xl">End the consult for everyone?</DialogTitle>
            <DialogDescription>
              The video call closes for {firstName(booking.patient.name)}
              {nurse ? ` and ${firstName(nurse.name)}` : ""}, and the visit moves to Report Sign-Off. You can finish
              and sign the clinical report right away.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="lg" disabled={ending} />}>Keep going</DialogClose>
            <Button
              size="lg"
              disabled={ending}
              className="px-4"
              onClick={() => {
                void onEndConsult().then((ok) => {
                  if (ok) {
                    setConfirmEnd(false);
                    setJoined(false);
                    onPipChange?.(false);
                  }
                });
              }}
            >
              {ending ? <Loader2 className="animate-spin" /> : <PhoneOff />}
              {ending ? "Ending consult" : "End consult"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
