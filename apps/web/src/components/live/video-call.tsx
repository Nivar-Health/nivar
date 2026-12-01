"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ANALYTICS_EVENTS, trackEvent } from "@/lib/analytics";
import { api } from "@/lib/api";
import { callToastId, type Signalling } from "@/lib/socket";
import {
  DEFAULT_STUN_SERVERS,
  classifyNetworkQuality,
  type NetworkQualityLevel,
  type VideoProviderType,
  type VideoSessionConfig,
} from "@/lib/video-config";
import {
  ClipboardList,
  ExternalLink,
  GripHorizontal,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  Signal,
  SignalHigh,
  SignalLow,
  SignalMedium,
  SwitchCamera,
  TriangleAlert,
  Users,
  Video,
  VideoOff,
  Volume2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface VideoHudContext {
  patientName: string;
  patientMeta?: string;
  vitalsSummary?: string;
  news2Score?: number | null;
  alertSeverity?: "none" | "warning" | "critical";
}

export type VideoCallProps = {
  /** Realtime signalling adapter for the signed-in user (see `useSignalling`). */
  signalling: Signalling;
  bookingId: string;
  self: { name: string; role: string };
  /** Called after the user leaves. If omitted, a "Rejoin" screen is shown instead. */
  onLeave?: () => void;
  /** Narrow side-panel layout (stacked tiles, smaller controls). */
  compact?: boolean;
  className?: string;
  /** Clinical context rendered in the translucent Full-Screen HUD overlay. */
  hudContext?: VideoHudContext;
  /** Enable floating bottom-left in-app PiP & OS Browser PiP (default true for staff). */
  enablePip?: boolean;
  /** Enable Full-Screen mode toggle (default true). */
  enableFullscreen?: boolean;
  /** Controlled floating PiP state (optional). */
  pip?: boolean;
  /** Callback when floating PiP toggles. */
  onPipChange?: (pip: boolean) => void;
  /** Optional interactive panel rendered inside Full-Screen overlay (e.g. Bedside Suggestions). */
  fullscreenAccessory?: React.ReactNode;
};

type PeerInfo = { peerId: string; name?: string; role?: string };

type RtcJoin = PeerInfo & { bookingId?: string };
type RtcPeerHere = PeerInfo & { bookingId?: string; to: string };
type RtcSignal = { bookingId?: string; to: string; from: string; data: SignalData };
type RtcLeave = { bookingId?: string; peerId: string };

type PeerView = {
  id: string;
  name: string;
  role: string;
  stream: MediaStream | null;
  tracks: number;
  state: RTCPeerConnectionState;
  audio: boolean;
  video: boolean;
};

type SignalData =
  | { description: RTCSessionDescriptionInit }
  | { candidate: RTCIceCandidateInit }
  | { media: { audio: boolean; video: boolean; name?: string; role?: string } };

type PeerConn = {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  awaitingOffer: boolean;
  pending: RTCIceCandidateInit[];
  remote: MediaStream;
  queue: Promise<void>;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
  lastRestartAt: number;
};

type NetworkTelemetry = {
  quality: NetworkQualityLevel;
  rttMs: number | null;
  packetLossPct: number | null;
  relayed: boolean;
};

const ROLE_LABEL: Record<string, string> = {
  customer: "Patient",
  patient: "Patient",
  nurse: "Nurse",
  doctor: "Doctor",
  admin: "Admin",
};

const ROLE_STYLE: Record<string, string> = {
  doctor: "bg-white text-ink",
  nurse: "bg-white/15 text-white ring-1 ring-white/30",
  customer: "bg-white/15 text-white",
  patient: "bg-white/15 text-white",
};

function roleLabel(role: string) {
  return ROLE_LABEL[role] ?? (role ? role[0].toUpperCase() + role.slice(1) : "Guest");
}

function initialsOf(name: string) {
  const parts = name
    .replace(/\(.*?\)/g, "")
    .trim()
    .split(/\s+/)
    .filter((p) => p && !/^(dr|mr|mrs|ms|sr)\.?$/i.test(p));
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** What went wrong with the camera or microphone, and what the person can do about it. */
function describeMediaError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Your camera and microphone are blocked. Allow them for this site in your browser settings, then tap Try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No camera or microphone was found. Connect one, then tap Try again.";
  if (name === "NotReadableError" || name === "AbortError")
    return "Your camera is in use by another app or tab. Close it, then tap Try again.";
  if (name === "InsecureContext") return "The camera needs a secure (https) connection to this site.";
  return "Your camera did not start. Tap Try again.";
}

async function acquireMedia(
  facingMode: "user" | "environment" = "user",
): Promise<{ stream: MediaStream | null; error: string | null }> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return { stream: null, error: describeMediaError({ name: "InsecureContext" }) };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 }, facingMode },
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return { stream, error: null };
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "SecurityError") return { stream: null, error: describeMediaError(err) };
    // Camera missing or busy: try audio only so the user can still talk.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      return { stream, error: `${describeMediaError(err)} Joined with audio only.` };
    } catch {
      return { stream: null, error: describeMediaError(err) };
    }
  }
}

async function fetchVideoConfig(
  bookingId: string,
): Promise<{ iceServers: RTCIceServer[]; turnEnabled: boolean; provider: VideoProviderType }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);
  try {
    const cfg = await api.get<VideoSessionConfig>(`/video/config?bookingId=${encodeURIComponent(bookingId)}`, {
      signal: controller.signal,
    });
    const servers: RTCIceServer[] =
      Array.isArray(cfg?.iceServers) && cfg.iceServers.length > 0
        ? cfg.iceServers.map((s) => ({
            urls: s.urls,
            ...(s.username ? { username: s.username } : {}),
            ...(s.credential ? { credential: s.credential } : {}),
          }))
        : DEFAULT_STUN_SERVERS;
    const provider: VideoProviderType = cfg?.provider === "livekit" ? "livekit" : "webrtc_mesh";
    return { iceServers: servers, turnEnabled: Boolean(cfg?.turnEnabled), provider };
  } catch {
    return { iceServers: DEFAULT_STUN_SERVERS, turnEnabled: false, provider: "webrtc_mesh" };
  } finally {
    clearTimeout(timeoutId);
  }
}

/* ------------------------------------------------------------------------- */
/* Tile                                                                      */
/* ------------------------------------------------------------------------- */

function VideoTile({
  stream,
  tracks,
  name,
  label,
  role,
  videoOn,
  audioOn,
  muted,
  mirrored,
  connecting,
  small,
  videoRef,
  className,
}: {
  stream: MediaStream | null;
  tracks: number;
  name: string;
  /** Display label; defaults to name. Avatar initials always come from name. */
  label?: string;
  role: string;
  videoOn: boolean;
  audioOn: boolean;
  muted?: boolean;
  mirrored?: boolean;
  connecting?: boolean;
  small?: boolean;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  className?: string;
}) {
  const internalRef = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? internalRef;
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream) {
      v.play().then(
        () => setBlocked(false),
        (e: unknown) => {
          if ((e as { name?: string })?.name === "NotAllowedError") setBlocked(true);
        },
      );
    }
  }, [stream, tracks, ref]);

  const hasVideo = !!stream && stream.getVideoTracks().length > 0 && videoOn;

  return (
    <div className={cn("relative overflow-hidden bg-[#1a1a1a]", small ? "rounded-xl" : "rounded-2xl", className)}>
      <video
        ref={ref}
        autoPlay
        playsInline
        muted={muted}
        className={cn(
          "absolute inset-0 size-full object-cover transition-opacity duration-300",
          mirrored && "-scale-x-100",
          hasVideo ? "opacity-100" : "opacity-0",
        )}
      />
      {!hasVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#161616]">
          <div
            className={cn(
              "flex items-center justify-center rounded-full bg-white/10 font-semibold text-white ring-4 ring-white/5",
              small ? "size-10 text-sm" : "size-16 text-xl sm:size-20 sm:text-2xl",
            )}
          >
            {initialsOf(name)}
          </div>
          {!small && (
            <span className="text-xs text-white/70 sm:text-sm">
              {connecting ? "Connecting..." : stream ? "Camera off" : "No video"}
            </span>
          )}
        </div>
      )}

      <div
        className={cn(
          "absolute flex max-w-[calc(100%-1rem)] items-center gap-1.5",
          small ? "bottom-1.5 left-1.5" : "bottom-2.5 left-2.5",
        )}
      >
        <span
          className={cn(
            "flex min-w-0 items-center gap-1.5 rounded-full bg-black/65 text-xs font-medium text-white backdrop-blur-xs sm:text-sm",
            small ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1",
          )}
        >
          {!audioOn && <MicOff className={cn("shrink-0 text-[#FF8A7F]", small ? "size-3" : "size-3.5")} />}
          <span className="truncate">{label ?? name}</span>
          {!small && (
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 py-px text-[11px] font-semibold",
                ROLE_STYLE[role] ?? "bg-white/15 text-white",
              )}
            >
              {roleLabel(role)}
            </span>
          )}
        </span>
      </div>

      {blocked && (
        <button
          type="button"
          onClick={() => {
            ref.current?.play().then(() => setBlocked(false), () => {});
          }}
          className="absolute inset-x-0 top-3 mx-auto flex min-h-11 w-fit items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-ink shadow-lg"
        >
          <Volume2 className="size-4" aria-hidden /> Tap to turn on sound
        </button>
      )}
    </div>
  );
}

function NetworkQualityBadge({
  telemetry,
  turnEnabled,
  compact,
}: {
  telemetry: NetworkTelemetry | null;
  turnEnabled: boolean;
  compact?: boolean;
}) {
  const quality = telemetry?.quality ?? "good";
  const label = quality === "poor" ? "Weak" : quality === "fair" ? "Fair" : "Good";
  const tone =
    quality === "poor"
      ? "border-[#F87171]/50 bg-[#7F1D1D]/80 text-[#FECACA]"
      : quality === "fair"
        ? "border-[#F59E0B]/50 bg-[#78350F]/80 text-[#FDE68A]"
        : "border-white/15 bg-black/65 text-white/90";
  const Icon = quality === "poor" ? SignalLow : quality === "fair" ? SignalMedium : telemetry ? SignalHigh : Signal;

  return (
    <span
      title={
        telemetry
          ? `Signal: ${label}${telemetry.rttMs != null ? ` · RTT ${telemetry.rttMs} ms` : ""}${
              telemetry.packetLossPct != null ? ` · Loss ${telemetry.packetLossPct.toFixed(1)}%` : ""
            }${telemetry.relayed || turnEnabled ? " · TURN relay ready" : ""}`
          : turnEnabled
            ? "TURN relay enabled"
            : "Direct WebRTC connection"
      }
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold backdrop-blur-xs tabular-nums",
        tone,
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      <span>{label}</span>
      {!compact && telemetry?.rttMs != null && <span className="opacity-75">{telemetry.rttMs}ms</span>}
      {(telemetry?.relayed || turnEnabled) && (
        <span className="rounded bg-white/15 px-1 py-px text-[9px] font-bold tracking-wide uppercase">TURN</span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------------- */
/* Call                                                                      */
/* ------------------------------------------------------------------------- */

export function VideoCall(props: VideoCallProps) {
  const [session, setSession] = useState(0);
  const [left, setLeft] = useState(false);
  const { onLeave, bookingId } = props;

  // Joined: the "call is starting" notice has done its job and would sit over the picture.
  useEffect(() => {
    toast.dismiss(callToastId(bookingId));
  }, [bookingId]);

  const leave = useCallback(() => {
    setLeft(true);
    onLeave?.();
  }, [onLeave]);

  // Starting over is how a blocked camera is retried: the browser asks again, and the others see
  // this person leave and join, which the call already handles.
  const retry = useCallback(() => setSession((s) => s + 1), []);

  if (left) {
    if (props.onLeave) return null;
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-2xl bg-[#0f0f0f] p-8 text-center text-white",
          props.compact ? "min-h-[280px]" : "min-h-[420px]",
          props.className,
        )}
      >
        <p className="text-small text-white/80">You left the video call.</p>
        <button
          type="button"
          onClick={() => {
            setSession((s) => s + 1);
            setLeft(false);
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-5 text-small font-semibold text-ink outline-none hover:bg-white/90 focus-ring [--ring:var(--ring-on-dark)]"
        >
          <RotateCcw className="size-4" aria-hidden /> Rejoin
        </button>
      </div>
    );
  }
  return <CallSession key={session} {...props} onLeave={leave} onRetry={retry} />;
}

function CallSession({
  signalling,
  bookingId,
  self,
  onLeave,
  onRetry,
  compact,
  className,
  hudContext,
  enablePip = true,
  enableFullscreen = true,
  pip: controlledPip,
  onPipChange,
  fullscreenAccessory,
}: VideoCallProps & { onLeave: () => void; onRetry: () => void }) {
  const [peers, setPeers] = useState<PeerView[]>([]);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [mediaReady, setMediaReady] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [audioOnly, setAudioOnly] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [flippingCamera, setFlippingCamera] = useState(false);
  const [online, setOnline] = useState(true);
  const [turnEnabled, setTurnEnabled] = useState(false);
  const [telemetry, setTelemetry] = useState<NetworkTelemetry | null>(null);
  const [reconnectingMedia, setReconnectingMedia] = useState(false);

  // View modes: inline | pip | fullscreen (single mounted session -> zero WebRTC drops!)
  const [internalPip, setInternalPip] = useState(false);
  const isPip = controlledPip !== undefined ? controlledPip : internalPip;
  const setPip = useCallback(
    (next: boolean) => {
      if (controlledPip === undefined) setInternalPip(next);
      onPipChange?.(next);
    },
    [controlledPip, onPipChange],
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsAccessoryOpen, setFsAccessoryOpen] = useState(false);
  const [osPipSupported] = useState(
    () => typeof document !== "undefined" && Boolean("pictureInPictureEnabled" in document && document.pictureInPictureEnabled),
  );
  const [osPipActive, setOsPipActive] = useState(false);

  // Draggable floating PiP offset (relative to default bottom-left `left-5 bottom-4`)
  const [pipOffset, setPipOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const primaryRemoteVideoRef = useRef<HTMLVideoElement>(null);
  const localRef = useRef<MediaStream | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_STUN_SERVERS);
  const videoProviderRef = useRef<VideoProviderType>("webrtc_mesh");
  const videoJoinedTrackedRef = useRef(false);
  const pcsRef = useRef<Map<string, PeerConn>>(new Map());
  const mediaStateRef = useRef({ audio: true, video: true });
  const selfRef = useRef(self);

  useEffect(() => {
    selfRef.current = self;
  }, [self]);

  // Sync native browser fullscreen exit (Escape / OS bar)
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onFsChange = () => {
      const active = document.fullscreenElement === rootRef.current;
      if (!active) setIsFullscreen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullscreen && !document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isFullscreen]);

  const sendMediaState = useCallback(
    (to?: string) => {
      const data: SignalData = {
        media: { ...mediaStateRef.current, name: selfRef.current.name, role: selfRef.current.role },
      };
      const targets = to ? [to] : [...pcsRef.current.keys()];
      targets.forEach((id) =>
        signalling.send("rtc:signal", { bookingId, to: id, from: signalling.peerId, data }),
      );
    },
    [signalling, bookingId],
  );

  // Core WebRTC mesh setup with dynamic ICE/TURN & 4s-grace ICE restart
  useEffect(() => {
    let disposed = false;
    let revision = 0;
    const pcs = pcsRef.current;

    const patchPeer = (id: string, patch: Partial<PeerView>) =>
      setPeers((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));

    const upsertPeer = (info: PeerInfo) =>
      setPeers((prev) => {
        const existing = prev.find((p) => p.id === info.peerId);
        if (existing) {
          return prev.map((p) =>
            p.id === info.peerId ? { ...p, name: info.name ?? p.name, role: info.role ?? p.role } : p,
          );
        }
        return [
          ...prev,
          {
            id: info.peerId,
            name: info.name ?? "Guest",
            role: info.role ?? "",
            stream: null,
            tracks: 0,
            state: "new",
            audio: true,
            video: true,
          },
        ];
      });

    const me = signalling.peerId;
    const send = (to: string, data: SignalData) =>
      signalling.send("rtc:signal", { bookingId, to, from: me, data });
    const forThisCall = (p: { bookingId?: string } | null | undefined) =>
      !!p && (!p.bookingId || p.bookingId === bookingId);

    const triggerIceRestart = (entry: PeerConn) => {
      const now = Date.now();
      if (now - entry.lastRestartAt < 6000) return;
      entry.lastRestartAt = now;
      setReconnectingMedia(true);
      try {
        entry.pc.restartIce?.();
      } catch {
        // ignore if unsupported
      }
    };

    const closePeer = (id: string) => {
      const entry = pcs.get(id);
      if (entry) {
        if (entry.disconnectTimer) clearTimeout(entry.disconnectTimer);
        entry.pc.onicecandidate = null;
        entry.pc.ontrack = null;
        entry.pc.onnegotiationneeded = null;
        entry.pc.onconnectionstatechange = null;
        entry.pc.oniceconnectionstatechange = null;
        entry.pc.close();
        pcs.delete(id);
      }
      setPeers((prev) => prev.filter((p) => p.id !== id));
    };

    const closeAll = () => {
      [...pcs.keys()].forEach(closePeer);
    };

    const createPeer = (info: PeerInfo, initiator: boolean): PeerConn => {
      const existing = pcs.get(info.peerId);
      if (existing) {
        upsertPeer(info);
        return existing;
      }
      const id = info.peerId;
      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      const entry: PeerConn = {
        pc,
        polite: me > id,
        makingOffer: false,
        ignoreOffer: false,
        awaitingOffer: !initiator,
        pending: [],
        remote: new MediaStream(),
        queue: Promise.resolve(),
        disconnectTimer: null,
        lastRestartAt: 0,
      };
      pcs.set(id, entry);
      upsertPeer(info);

      const local = localRef.current;
      const kinds = new Set(local?.getTracks().map((t) => t.kind) ?? []);
      local?.getTracks().forEach((t) => pc.addTrack(t, local));
      if (!kinds.has("audio")) pc.addTransceiver("audio", { direction: "recvonly" });
      if (!kinds.has("video")) pc.addTransceiver("video", { direction: "recvonly" });

      pc.onnegotiationneeded = async () => {
        if (entry.awaitingOffer) return;
        try {
          entry.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription) send(id, { description: pc.localDescription.toJSON() });
        } catch (err) {
          console.warn("[video-call] negotiation failed", err);
        } finally {
          entry.makingOffer = false;
        }
      };
      pc.onicecandidate = ({ candidate }) => {
        if (candidate) send(id, { candidate: candidate.toJSON() });
      };
      pc.ontrack = ({ track }) => {
        if (!entry.remote.getTracks().includes(track)) entry.remote.addTrack(track);
        track.onunmute = () => patchPeer(id, { tracks: ++revision });
        patchPeer(id, { stream: entry.remote, tracks: ++revision });
      };
      pc.oniceconnectionstatechange = () => {
        const ice = pc.iceConnectionState;
        if (ice === "connected" || ice === "completed") {
          if (entry.disconnectTimer) {
            clearTimeout(entry.disconnectTimer);
            entry.disconnectTimer = null;
          }
          setReconnectingMedia(false);
        } else if (ice === "disconnected") {
          // 4-second grace auto-ICE-restart for mobile 4G/Wi-Fi handoffs
          if (!entry.disconnectTimer) {
            entry.disconnectTimer = setTimeout(() => {
              entry.disconnectTimer = null;
              if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
                triggerIceRestart(entry);
              }
            }, 4000);
          }
        } else if (ice === "failed") {
          if (entry.disconnectTimer) {
            clearTimeout(entry.disconnectTimer);
            entry.disconnectTimer = null;
          }
          triggerIceRestart(entry);
        }
      };
      pc.onconnectionstatechange = () => {
        patchPeer(id, { state: pc.connectionState });
        if (pc.connectionState === "connected") {
          setReconnectingMedia(false);
          sendMediaState(id);
          if (!videoJoinedTrackedRef.current) {
            videoJoinedTrackedRef.current = true;
            void (async () => {
              let turnRelayed = false;
              try {
                const stats = await pc.getStats();
                const candidateTypes = new Map<string, string>();
                let activePair: { localCandidateId?: string; remoteCandidateId?: string } | null = null;
                stats.forEach((report) => {
                  if (report.type === "local-candidate" || report.type === "remote-candidate") {
                    const cand = report as { id: string; candidateType?: string };
                    if (cand.candidateType) candidateTypes.set(cand.id, cand.candidateType);
                  } else if (report.type === "candidate-pair") {
                    const pair = report as {
                      state?: string;
                      nominated?: boolean;
                      localCandidateId?: string;
                      remoteCandidateId?: string;
                    };
                    if (pair.state === "succeeded" || pair.nominated) activePair = pair;
                  }
                });
                if (activePair) {
                  const p = activePair as { localCandidateId?: string; remoteCandidateId?: string };
                  const localType = p.localCandidateId ? candidateTypes.get(p.localCandidateId) : undefined;
                  const remoteType = p.remoteCandidateId ? candidateTypes.get(p.remoteCandidateId) : undefined;
                  if (localType === "relay" || remoteType === "relay") turnRelayed = true;
                }
              } catch {
                // ignore stats errors; still record join
              }
              if (!disposed) {
                trackEvent(ANALYTICS_EVENTS.VIDEO_JOINED, {
                  role: selfRef.current.role || "guest",
                  provider: videoProviderRef.current,
                  turn_relayed: turnRelayed,
                });
              }
            })();
          }
        } else if (pc.connectionState === "failed") {
          triggerIceRestart(entry);
        }
      };
      return entry;
    };

    const handleSignal = async (from: string, data: SignalData) => {
      const entry = pcs.get(from) ?? createPeer({ peerId: from }, false);
      const { pc } = entry;
      if ("description" in data && data.description) {
        const desc = data.description;
        const collision = desc.type === "offer" && (entry.makingOffer || pc.signalingState !== "stable");
        entry.ignoreOffer = !entry.polite && collision;
        if (entry.ignoreOffer) return;
        await pc.setRemoteDescription(desc);
        for (const c of entry.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (desc.type === "offer") {
          entry.awaitingOffer = false;
          await pc.setLocalDescription();
          if (pc.localDescription) send(from, { description: pc.localDescription.toJSON() });
        }
      } else if ("candidate" in data && data.candidate) {
        if (!pc.remoteDescription) {
          entry.pending.push(data.candidate);
          return;
        }
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          if (!entry.ignoreOffer) console.warn("[video-call] addIceCandidate failed", err);
        }
      } else if ("media" in data && data.media) {
        const m = data.media;
        patchPeer(from, {
          audio: m.audio,
          video: m.video,
          ...(m.name ? { name: m.name } : {}),
          ...(m.role ? { role: m.role } : {}),
        });
      }
    };

    const onJoin = (payload: unknown) => {
      const info = payload as RtcJoin;
      if (!forThisCall(info) || !info.peerId || info.peerId === me) return;
      if (pcs.has(info.peerId)) closePeer(info.peerId);
      createPeer(info, false);
      signalling.send("rtc:peer-here", {
        bookingId,
        to: info.peerId,
        peerId: me,
        name: selfRef.current.name,
        role: selfRef.current.role,
      });
    };
    const onPeerHere = (payload: unknown) => {
      const info = payload as RtcPeerHere;
      if (!forThisCall(info) || info.to !== me || !info.peerId || info.peerId === me) return;
      createPeer(info, true);
    };
    const onPeerLeft = (payload: unknown) => {
      const info = payload as RtcLeave;
      if (forThisCall(info) && info.peerId) closePeer(info.peerId);
    };
    const onSignal = (payload: unknown) => {
      const msg = payload as RtcSignal;
      if (!forThisCall(msg) || msg.to !== me || !msg.from || !msg.data) return;
      const entry = pcs.get(msg.from);
      const run = () => handleSignal(msg.from, msg.data).catch((err) => console.warn("[video-call] signal error", err));
      if (entry) entry.queue = entry.queue.then(run);
      else void run();
    };
    const join = () =>
      signalling.send("rtc:join", { bookingId, peerId: me, name: selfRef.current.name, role: selfRef.current.role });
    let joined = false;
    let wasOnline = true;
    const onConnection = (connected: boolean) => {
      if (!joined) return;
      setOnline(connected);
      if (connected && !wasOnline) {
        closeAll();
        join();
      }
      wasOnline = connected;
    };
    const unsubs: Array<() => void> = [];

    (async () => {
      // Acquire media and dynamic ICE/TURN config in parallel for fast connect
      const [{ stream, error }, videoCfg] = await Promise.all([acquireMedia("user"), fetchVideoConfig(bookingId)]);
      if (disposed) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      iceServersRef.current = videoCfg.iceServers;
      videoProviderRef.current = videoCfg.provider;
      setTurnEnabled(videoCfg.turnEnabled);

      localRef.current = stream;
      mediaStateRef.current = {
        audio: !!stream?.getAudioTracks().length,
        video: !!stream?.getVideoTracks().length,
      };
      setLocalStream(stream);
      setMicOn(mediaStateRef.current.audio);
      setCamOn(mediaStateRef.current.video);
      setMediaError(error);
      setMediaReady(true);

      unsubs.push(
        signalling.on("rtc:join", onJoin),
        signalling.on("rtc:peer-here", onPeerHere),
        signalling.on("rtc:leave", onPeerLeft),
        signalling.on("rtc:signal", onSignal),
        signalling.onConnectionChange(onConnection),
      );
      await signalling.join(bookingId);
      if (disposed) return;
      joined = true;
      join();
    })();

    return () => {
      disposed = true;
      unsubs.forEach((off) => off());
      signalling.send("rtc:leave", { bookingId, peerId: me });
      signalling.leave(bookingId);
      closeAll();
      localRef.current?.getTracks().forEach((t) => t.stop());
      localRef.current = null;
      if (typeof document !== "undefined" && document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => {});
      }
    };
  }, [signalling, bookingId, sendMediaState]);

  // Live `getStats()` polling every 3s for Network Quality Pill
  useEffect(() => {
    if (peers.length === 0) return;
    let cancelled = false;
    const poll = async () => {
      const entries = [...pcsRef.current.values()];
      if (!entries.length) return;
      let worstRtt: number | null = null;
      let worstLoss: number | null = null;
      let anyRelayed = false;

      for (const { pc } of entries) {
        if (pc.connectionState !== "connected" && pc.iceConnectionState !== "connected" && pc.iceConnectionState !== "completed") {
          continue;
        }
        try {
          const stats = await pc.getStats();
          const candidateTypes = new Map<string, string>();
          let succeededPair: { currentRoundTripTime?: number; localCandidateId?: string; remoteCandidateId?: string } | null = null;
          let lost = 0;
          let recv = 0;

          stats.forEach((report) => {
            if (report.type === "local-candidate" || report.type === "remote-candidate") {
              const cand = report as { id: string; candidateType?: string };
              if (cand.candidateType) candidateTypes.set(cand.id, cand.candidateType);
            } else if (report.type === "candidate-pair") {
              const pair = report as {
                state?: string;
                nominated?: boolean;
                currentRoundTripTime?: number;
                localCandidateId?: string;
                remoteCandidateId?: string;
              };
              if (pair.state === "succeeded" || pair.nominated) succeededPair = pair;
            } else if (report.type === "inbound-rtp") {
              const rtp = report as { packetsLost?: number; packetsReceived?: number };
              if (typeof rtp.packetsLost === "number") lost += Math.max(0, rtp.packetsLost);
              if (typeof rtp.packetsReceived === "number") recv += Math.max(0, rtp.packetsReceived);
            }
          });

          if (succeededPair) {
            const p = succeededPair as {
              currentRoundTripTime?: number;
              localCandidateId?: string;
              remoteCandidateId?: string;
            };
            if (typeof p.currentRoundTripTime === "number" && Number.isFinite(p.currentRoundTripTime)) {
              const rtt = Math.round(p.currentRoundTripTime * 1000);
              worstRtt = worstRtt === null ? rtt : Math.max(worstRtt, rtt);
            }
            const localType = p.localCandidateId ? candidateTypes.get(p.localCandidateId) : undefined;
            const remoteType = p.remoteCandidateId ? candidateTypes.get(p.remoteCandidateId) : undefined;
            if (localType === "relay" || remoteType === "relay") anyRelayed = true;
          }

          const total = recv + lost;
          if (total > 10) {
            const pct = (lost / total) * 100;
            worstLoss = worstLoss === null ? pct : Math.max(worstLoss, pct);
          }
        } catch {
          // ignore stats errors on closing PCs
        }
      }

      if (!cancelled) {
        const quality = classifyNetworkQuality({
          rttMs: worstRtt,
          packetLossPct: worstLoss,
          relayed: anyRelayed,
        });
        setTelemetry({ quality, rttMs: worstRtt, packetLossPct: worstLoss, relayed: anyRelayed });
      }
    };

    void poll();
    const id = setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [peers.length]);

  const toggleMic = () => {
    const tracks = localRef.current?.getAudioTracks() ?? [];
    if (!tracks.length) return;
    const next = !micOn;
    tracks.forEach((t) => (t.enabled = next));
    mediaStateRef.current.audio = next;
    setMicOn(next);
    sendMediaState();
  };

  const toggleCam = () => {
    const tracks = localRef.current?.getVideoTracks() ?? [];
    if (!tracks.length) return;
    const next = !camOn;
    tracks.forEach((t) => (t.enabled = next));
    mediaStateRef.current.video = next;
    setCamOn(next);
    if (next) setAudioOnly(false);
    sendMediaState();
  };

  const toggleAudioOnly = () => {
    const nextAudioOnly = !audioOnly;
    setAudioOnly(nextAudioOnly);
    const vTracks = localRef.current?.getVideoTracks() ?? [];
    if (nextAudioOnly) {
      vTracks.forEach((t) => (t.enabled = false));
      mediaStateRef.current.video = false;
      setCamOn(false);
      sendMediaState();
      toast.info("Audio-only mode enabled — saving bandwidth");
    } else if (vTracks.length > 0) {
      vTracks.forEach((t) => (t.enabled = true));
      mediaStateRef.current.video = true;
      setCamOn(true);
      sendMediaState();
      toast.info("Video re-enabled");
    }
  };

  const flipCamera = async () => {
    if (flippingCamera || !localRef.current || !navigator.mediaDevices?.getUserMedia) return;
    const nextFacing: "user" | "environment" = facingMode === "user" ? "environment" : "user";
    setFlippingCamera(true);
    try {
      const nextMedia = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const newTrack = nextMedia.getVideoTracks()[0];
      if (!newTrack) {
        toast.info("No alternate camera found");
        return;
      }
      newTrack.enabled = camOn && !audioOnly;
      const oldTracks = localRef.current.getVideoTracks();
      for (const { pc } of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) await sender.replaceTrack(newTrack);
      }
      oldTracks.forEach((t) => {
        localRef.current?.removeTrack(t);
        t.stop();
      });
      localRef.current.addTrack(newTrack);
      setLocalStream(new MediaStream(localRef.current.getTracks()));
      setFacingMode(nextFacing);
    } catch {
      toast.info("Could not switch camera on this device.");
    } finally {
      setFlippingCamera(false);
    }
  };

  const manualReconnect = () => {
    setReconnectingMedia(true);
    for (const entry of pcsRef.current.values()) {
      entry.lastRestartAt = Date.now();
      try {
        entry.pc.restartIce?.();
      } catch {
        // ignore
      }
    }
    toast.info("Refreshing media connection...");
  };

  const toggleFullscreen = async () => {
    if (isFullscreen) {
      if (typeof document !== "undefined" && document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      setIsFullscreen(false);
      setFsAccessoryOpen(false);
      return;
    }
    if (isPip) setPip(false);
    setIsFullscreen(true);
    try {
      const el = rootRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | null;
      if (el?.requestFullscreen) await el.requestFullscreen();
      else if (el?.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    } catch {
      // CSS fixed-inset-0 fullscreen fallback already active via isFullscreen state
    }
  };

  const toggleFloatingPip = async () => {
    if (isFullscreen) {
      if (typeof document !== "undefined" && document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      setIsFullscreen(false);
      setFsAccessoryOpen(false);
    }
    setPipOffset({ x: 0, y: 0 });
    setPip(!isPip);
  };

  const toggleOsPip = async () => {
    if (typeof document === "undefined" || !osPipSupported) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setOsPipActive(false);
        return;
      }
      const videoEl = primaryRemoteVideoRef.current;
      if (!videoEl || !videoEl.srcObject) {
        toast.info("Waiting for remote video stream to pop out.");
        return;
      }
      await videoEl.requestPictureInPicture();
      setOsPipActive(true);
      videoEl.addEventListener("leavepictureinpicture", () => setOsPipActive(false), { once: true });
    } catch {
      toast.info("Browser Picture-in-Picture is not available right now.");
    }
  };

  // Drag handlers for floating PiP dock
  const onPipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPip) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pipOffset.x,
      origY: pipOffset.y,
    };
  };

  const onPipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPipOffset({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
  };

  const onPipPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = null;
  };

  const activeTelemetry = peers.length > 0 ? telemetry : null;
  const hasMic = !!localStream?.getAudioTracks().length;
  const hasCam = !!localStream?.getVideoTracks().length;
  const connected = peers.filter((p) => p.state === "connected").length;
  const connecting = peers.some((p) => p.state === "new" || p.state === "connecting");
  const troubled = reconnectingMedia || peers.some((p) => p.state === "disconnected" || p.state === "failed");

  const status = !online
    ? { label: "Reconnecting", dot: "bg-saffron", pulse: true }
    : !mediaReady
      ? { label: "Starting your camera", dot: "bg-saffron", pulse: true }
      : peers.length === 0
        ? { label: "Waiting for others", dot: "bg-white/60", pulse: true }
        : troubled
          ? { label: "Reconnecting media...", dot: "bg-saffron", pulse: true }
          : connecting
            ? { label: "Connecting", dot: "bg-saffron", pulse: true }
            : { label: "Connected", dot: "bg-signal", pulse: false };
  const isConnected = status.label === "Connected";

  const remote = peers.slice(0, 3);
  const alone = remote.length === 0;

  const gridClass =
    isPip
      ? "grid-cols-1 grid-rows-1"
      : compact && !isFullscreen
        ? remote.length <= 1
          ? "grid-cols-1 grid-rows-1"
          : remote.length === 2
            ? "grid-cols-1 grid-rows-2"
            : "grid-cols-1 grid-rows-3"
        : remote.length <= 1
          ? "grid-cols-1"
          : remote.length === 2
            ? "grid-cols-1 sm:grid-cols-2"
            : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";

  const controlBtn =
    "inline-flex items-center justify-center rounded-full transition-colors outline-none focus-ring [--ring:var(--ring-on-dark)] disabled:cursor-not-allowed disabled:opacity-40";
  const btnSize = isPip ? "size-8" : compact && !isFullscreen ? "size-9 pointer-coarse:size-10" : "size-11";

  return (
    <div
      ref={rootRef}
      style={
        isPip && (pipOffset.x !== 0 || pipOffset.y !== 0)
          ? { transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)` }
          : undefined
      }
      className={cn(
        "isolate flex flex-col overflow-hidden bg-[#0f0f0f] text-white shadow-lift transition-[border-radius,box-shadow]",
        isFullscreen
          ? "fixed inset-0 z-[70] h-dvh w-screen rounded-none"
          : isPip
            ? "fixed bottom-4 left-5 z-40 aspect-video w-72 rounded-2xl ring-1 ring-white/20 sm:w-80"
            : cn("relative rounded-2xl", compact ? "h-[420px]" : "h-[520px]", className),
      )}
    >
      {/* Full-Screen Clinical HUD Top Bar */}
      {isFullscreen && (
        <div className="z-30 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-black/75 px-4 py-2.5 backdrop-blur-md">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            {hudContext ? (
              <>
                <span className="truncate text-sm font-bold text-white">{hudContext.patientName}</span>
                {hudContext.patientMeta && (
                  <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-xs text-white/80">
                    {hudContext.patientMeta}
                  </span>
                )}
                {hudContext.vitalsSummary && (
                  <span className="rounded-full border border-white/15 bg-white/8 px-2.5 py-0.5 text-xs font-medium text-white/90 tabular-nums">
                    {hudContext.vitalsSummary}
                  </span>
                )}
                {typeof hudContext.news2Score === "number" && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-bold tabular-nums",
                      hudContext.alertSeverity === "critical" || hudContext.news2Score >= 7
                        ? "bg-[#DC2626] text-white"
                        : hudContext.alertSeverity === "warning" || hudContext.news2Score >= 5
                          ? "bg-[#D97706] text-white"
                          : "bg-[#16A34A]/80 text-white",
                    )}
                  >
                    NEWS2 {hudContext.news2Score}
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm font-semibold text-white">Live Clinical Video Consult</span>
            )}
            <NetworkQualityBadge telemetry={activeTelemetry} turnEnabled={turnEnabled} />
          </div>

          <div className="flex items-center gap-2">
            {fullscreenAccessory && (
              <button
                type="button"
                onClick={() => setFsAccessoryOpen((v) => !v)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors",
                  fsAccessoryOpen
                    ? "border-[#5EEAD4] bg-[#147A74] text-white"
                    : "border-white/20 bg-white/10 text-white hover:bg-white/20",
                )}
              >
                <ClipboardList className="size-3.5" aria-hidden />
                Bedside Actions
              </button>
            )}
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20"
            >
              <Minimize2 className="size-3.5" aria-hidden />
              Exit Full-Screen
            </button>
          </div>
        </div>
      )}

      {/* Draggable PiP Mini-Header */}
      {isPip && (
        <div
          onPointerDown={onPipPointerDown}
          onPointerMove={onPipPointerMove}
          onPointerUp={onPipPointerUp}
          className="z-20 flex shrink-0 cursor-grab items-center justify-between gap-2 bg-black/80 px-2.5 py-1.5 text-[11px] font-semibold text-white active:cursor-grabbing"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <GripHorizontal className="size-3.5 shrink-0 text-white/60" aria-hidden />
            <span className={cn("size-2 shrink-0 rounded-full", status.dot)} aria-hidden />
            <span className="truncate">{hudContext?.patientName ?? "Live Consult"}</span>
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPip(false)}
              title="Restore video inline"
              aria-label="Restore video inline"
              className="grid size-6 place-items-center rounded-md text-white/80 hover:bg-white/15 hover:text-white"
            >
              <Maximize2 className="size-3" />
            </button>
          </div>
        </div>
      )}

      {/* Stage + Optional Full-Screen Side Rail */}
      <div className="relative flex min-h-0 flex-1">
        <div className={cn("relative min-h-0 flex-1", isPip ? "p-1" : "p-2")}>
          {alone ? (
            <VideoTile
              stream={localStream}
              tracks={localStream?.getTracks().length ?? 0}
              name={self.name}
              label={`${self.name} (you)`}
              role={self.role}
              videoOn={camOn && !audioOnly}
              audioOn={micOn}
              muted
              mirrored={facingMode === "user"}
              small={isPip}
              className="size-full"
            />
          ) : (
            <div className={cn("grid size-full gap-2", gridClass)}>
              {(isPip ? remote.slice(0, 1) : remote).map((p, idx) => (
                <VideoTile
                  key={p.id}
                  stream={p.stream}
                  tracks={p.tracks}
                  name={p.name}
                  role={p.role}
                  videoOn={p.video}
                  audioOn={p.audio}
                  connecting={p.state !== "connected"}
                  small={isPip}
                  videoRef={idx === 0 ? primaryRemoteVideoRef : undefined}
                  className="min-h-0"
                />
              ))}
            </div>
          )}

          {/* Local self-view inset (hidden in tiny PiP dock to maximize patient view) */}
          {!alone && !isPip && (
            <VideoTile
              stream={localStream}
              tracks={localStream?.getTracks().length ?? 0}
              name={self.name}
              label="You"
              role={self.role}
              videoOn={camOn && !audioOnly}
              audioOn={micOn}
              muted
              mirrored={facingMode === "user"}
              small
              className={cn(
                "absolute z-10 aspect-[4/3] border border-white/15 shadow-[0_10px_24px_-8px_rgba(0,0,0,0.7)]",
                compact && !isFullscreen
                  ? "right-4 bottom-4 w-[32%] min-w-[88px]"
                  : "right-4 bottom-4 w-[22%] max-w-[220px] min-w-[110px]",
              )}
            />
          )}

          {/* Top-left Network Quality & Audio-Only Pills (inline mode) */}
          {!isFullscreen && !isPip && (
            <div className="pointer-events-none absolute top-3.5 left-3.5 z-20 flex flex-wrap items-center gap-1.5">
              <NetworkQualityBadge telemetry={activeTelemetry} turnEnabled={turnEnabled} compact={compact} />
              {audioOnly && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#147A74]/90 px-2 py-0.5 text-[10.5px] font-semibold text-white">
                  <Headphones className="size-3" aria-hidden /> Audio-only
                </span>
              )}
            </div>
          )}

          {/* Top-center Status & Reconnect Banner */}
          {!isPip && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex flex-col items-center gap-2 px-3">
              <p role="status" className={cn(isConnected && "sr-only")}>
                <span
                  className={cn(
                    "inline-flex min-h-7 items-center gap-2 rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white backdrop-blur-xs sm:text-sm",
                    isConnected && "hidden",
                  )}
                >
                  <span className={cn("size-2 shrink-0 rounded-full", status.dot)} aria-hidden />
                  {status.label}
                </span>
                {isConnected && status.label}
              </p>
              {troubled && !alone && (
                <button
                  type="button"
                  onClick={manualReconnect}
                  className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-semibold text-ink shadow-md hover:bg-white/90"
                >
                  <RefreshCw className="size-3.5" aria-hidden /> Reconnect media
                </button>
              )}
              {alone && mediaReady && !mediaError && (
                <span className="rounded-full bg-black/60 px-3 py-1 text-center text-xs text-white/90 sm:text-sm">
                  Others will appear here when they join.
                </span>
              )}
              {mediaError && (
                <div className="pointer-events-auto flex max-w-md flex-col items-start gap-2.5 rounded-xl border border-white/15 bg-black/80 px-3.5 py-3 text-xs text-white/90 sm:text-sm">
                  <span className="flex items-start gap-2">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-saffron" aria-hidden />
                    <span>
                      {mediaError}
                      {hasMic || hasCam ? "" : " You can still see and hear the others."}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="ml-6 inline-flex min-h-9 items-center gap-2 rounded-full bg-white px-4 text-xs font-semibold text-ink outline-none hover:bg-white/90 focus-ring [--ring:var(--ring-on-dark)] sm:text-sm"
                  >
                    <RotateCcw className="size-3.5" aria-hidden /> Try again
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Full-Screen Bedside Suggestions Slide-out Rail */}
        {isFullscreen && fsAccessoryOpen && fullscreenAccessory && (
          <aside className="z-20 flex w-80 max-w-[85vw] shrink-0 flex-col border-l border-white/10 bg-black/80 p-3 backdrop-blur-md">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold tracking-wide text-white/80 uppercase">Bedside RN Actions</span>
              <button
                type="button"
                aria-label="Close bedside actions"
                onClick={() => setFsAccessoryOpen(false)}
                className="grid size-7 place-items-center rounded-lg text-white/75 hover:bg-white/10 hover:text-white"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{fullscreenAccessory}</div>
          </aside>
        )}
      </div>

      {/* Control Bar */}
      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 border-t border-white/10",
          isPip ? "bg-black/85 px-2 py-1.5" : "px-3 py-2.5",
        )}
      >
        {/* Left: Status dot & participant count */}
        {!isPip && (
          <div className="flex min-w-0 items-center gap-1.5" aria-hidden>
            <span className="relative flex size-2 shrink-0">
              {status.pulse && (
                <span
                  className={cn(
                    "absolute inline-flex size-full animate-ping rounded-full opacity-70 motion-reduce:hidden",
                    status.dot,
                  )}
                />
              )}
              <span className={cn("relative inline-flex size-2 rounded-full", status.dot)} />
            </span>
            {isConnected && (!compact || isFullscreen) && (
              <span className="hidden text-xs font-medium text-white/80 sm:inline">Connected</span>
            )}
            {!alone && (
              <span className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-xs font-medium text-white/80 tabular-nums">
                <Users className="size-3" /> {connected + 1}
              </span>
            )}
          </div>
        )}

        {/* Center: Primary Media Controls */}
        <div className={cn("flex items-center", isPip ? "mx-auto gap-1.5" : "gap-1.5 sm:gap-2")}>
          <button
            type="button"
            onClick={toggleMic}
            disabled={!hasMic}
            aria-pressed={!micOn}
            aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
            title={hasMic ? (micOn ? "Mute" : "Unmute") : "No microphone"}
            className={cn(
              controlBtn,
              btnSize,
              micOn && hasMic ? "bg-white/12 hover:bg-white/20" : "bg-white text-danger hover:bg-white/90",
            )}
          >
            {micOn && hasMic ? (
              <Mic className={isPip ? "size-3.5" : "size-4 sm:size-5"} />
            ) : (
              <MicOff className={isPip ? "size-3.5" : "size-4 sm:size-5"} />
            )}
          </button>

          <button
            type="button"
            onClick={toggleCam}
            disabled={!hasCam}
            aria-pressed={!camOn}
            aria-label={camOn ? "Turn camera off" : "Turn camera on"}
            title={hasCam ? (camOn ? "Stop video" : "Start video") : "No camera"}
            className={cn(
              controlBtn,
              btnSize,
              camOn && hasCam && !audioOnly ? "bg-white/12 hover:bg-white/20" : "bg-white text-danger hover:bg-white/90",
            )}
          >
            {camOn && hasCam && !audioOnly ? (
              <Video className={isPip ? "size-3.5" : "size-4 sm:size-5"} />
            ) : (
              <VideoOff className={isPip ? "size-3.5" : "size-4 sm:size-5"} />
            )}
          </button>

          {/* 1-Tap Audio-Only Low-Bandwidth Mode */}
          {!isPip && (
            <button
              type="button"
              onClick={toggleAudioOnly}
              aria-pressed={audioOnly}
              aria-label={audioOnly ? "Exit audio-only mode" : "Switch to audio-only mode for weak network"}
              title={audioOnly ? "Exit audio-only mode" : "Audio-only mode (low bandwidth)"}
              className={cn(
                controlBtn,
                btnSize,
                audioOnly ? "bg-[#147A74] text-white hover:bg-[#0F5C58]" : "bg-white/12 hover:bg-white/20",
              )}
            >
              <Headphones className="size-4" />
            </button>
          )}

          {/* Camera Flip (Front / Rear for mobile RN & tablets) */}
          {!isPip && hasCam && (
            <button
              type="button"
              onClick={() => void flipCamera()}
              disabled={flippingCamera || audioOnly}
              aria-label="Flip front and rear camera"
              title="Flip camera (front / rear)"
              className={cn(controlBtn, btnSize, "bg-white/12 hover:bg-white/20")}
            >
              <SwitchCamera className="size-4" />
            </button>
          )}

          {/* Leave Call */}
          <button
            type="button"
            onClick={onLeave}
            aria-label="Leave call"
            title="Leave call"
            className={cn(
              controlBtn,
              isPip ? "h-8 px-3" : compact && !isFullscreen ? "h-9 px-3.5 pointer-coarse:h-10" : "h-11 px-5",
              "gap-1.5 bg-danger text-xs font-semibold hover:bg-danger-hover sm:text-sm",
            )}
          >
            <PhoneOff className={isPip ? "size-3.5" : "size-4 sm:size-5"} />
            {!compact && !isPip && <span>Leave</span>}
          </button>
        </div>

        {/* Right: Floating PiP, Native OS PiP & Full-Screen Controls */}
        <div className="flex items-center gap-1">
          {enablePip && (
            <button
              type="button"
              onClick={() => void toggleFloatingPip()}
              aria-pressed={isPip}
              aria-label={isPip ? "Return video inline" : "Float video in Picture-in-Picture"}
              title={isPip ? "Return inline" : "Float mini-video (PiP)"}
              className={cn(
                controlBtn,
                isPip ? "size-8 bg-[#147A74] text-white" : "size-8 bg-white/10 hover:bg-white/20 sm:size-9",
              )}
            >
              <PictureInPicture2 className="size-3.5 sm:size-4" />
            </button>
          )}

          {enablePip && !isPip && osPipSupported && !alone && (
            <button
              type="button"
              onClick={() => void toggleOsPip()}
              aria-pressed={osPipActive}
              aria-label="Pop out video in browser Picture-in-Picture"
              title="Pop out browser PiP (for switching tabs)"
              className={cn(
                controlBtn,
                "hidden size-8 sm:inline-flex sm:size-9",
                osPipActive ? "bg-[#147A74] text-white" : "bg-white/10 hover:bg-white/20",
              )}
            >
              <ExternalLink className="size-3.5" />
            </button>
          )}

          {enableFullscreen && (
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-pressed={isFullscreen}
              aria-label={isFullscreen ? "Exit full-screen video" : "Enter full-screen video"}
              title={isFullscreen ? "Exit Full-Screen" : "Full-Screen Mode"}
              className={cn(
                controlBtn,
                isPip ? "size-8" : "size-8 sm:size-9",
                isFullscreen ? "bg-[#147A74] text-white" : "bg-white/10 hover:bg-white/20",
              )}
            >
              {isFullscreen ? <Minimize2 className="size-3.5 sm:size-4" /> : <Maximize2 className="size-3.5 sm:size-4" />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
