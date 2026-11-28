"use client";

import { useState } from "react";
import {
  BadgeCheck,
  Camera,
  FilePenLine,
  FlaskConical,
  House,
  Loader2,
  Navigation,
  PhoneOff,
  PlayCircle,
  UserRoundCheck,
  Video,
} from "lucide-react";
import { VideoCall } from "@/components/live/video-call";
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
import { firstName } from "@/lib/format";
import { useSignalling, useSocketConnected } from "@/lib/socket";
import { populated, type Booking } from "@/lib/types";
import { cn } from "@/lib/utils";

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
    body: "Complete SOAP / e-Rx and sign to issue the SHA-256 clinical PDF.",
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
  onStartConsult,
  starting = false,
  onEndConsult,
  ending,
}: {
  booking: Booking;
  /** Allows assigned doctor to transition `testing -> consult` directly. */
  onStartConsult?: () => Promise<boolean>;
  starting?: boolean;
  /** Ends the consult for everyone (status reporting). Resolves true on success. */
  onEndConsult: () => Promise<boolean>;
  ending: boolean;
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

  return (
    <section
      id="video-consult"
      aria-label="Video consult"
      className={cn(
        "flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-soft transition-shadow",
        inConsult && !showCall && "border-[#147A74] ring-1 ring-[#147A74]/20",
      )}
    >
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

      {showCall ? (
        <VideoCall
          signalling={signalling}
          bookingId={booking.id}
          self={{ name: user?.name ?? "Doctor", role: "doctor" }}
          compact
          onLeave={() => setJoined(false)}
          className="h-auto min-h-[290px]"
        />
      ) : inConsult ? (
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
      ) : waiting ? (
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
