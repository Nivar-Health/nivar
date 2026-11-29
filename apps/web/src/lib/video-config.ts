// Video call provider configuration types, default STUN servers, and network quality classification.

export type VideoProviderType = "livekit" | "webrtc_mesh";
export type NetworkQualityLevel = "good" | "fair" | "poor";

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface LiveKitSessionCredentials {
  url: string;
  token: string;
  roomName: string;
}

export interface VideoSessionConfig {
  provider: VideoProviderType;
  turnEnabled: boolean;
  iceServers: IceServerConfig[];
  livekit?: LiveKitSessionCredentials | null;
  ttlSeconds?: number;
}

export const DEFAULT_STUN_SERVERS: IceServerConfig[] = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

export interface NetworkStatsSample {
  rttMs: number | null;
  packetLossPct: number | null;
  relayed?: boolean;
}

/** Classify WebRTC peer connection telemetry into a clear clinician-friendly signal tier. */
export function classifyNetworkQuality(sample: NetworkStatsSample): NetworkQualityLevel {
  const rtt = sample.rttMs ?? 0;
  const loss = sample.packetLossPct ?? 0;
  if (rtt >= 450 || loss >= 8) return "poor";
  if (rtt >= 200 || loss >= 2.5) return "fair";
  return "good";
}
