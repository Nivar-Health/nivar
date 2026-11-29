import "server-only";
import crypto from "node:crypto";
import {
  DEFAULT_STUN_SERVERS,
  type IceServerConfig,
  type VideoSessionConfig,
} from "@/lib/video-config";

// Dynamic Video & TURN/LiveKit Configuration Resolver (#15B).
// Resolution priority:
//   1. LiveKit Cloud (`LIVEKIT_URL` + `LIVEKIT_API_KEY` + `LIVEKIT_API_SECRET`) -> HS256 room JWT
//   2. Cloudflare Realtime TURN (`CLOUDFLARE_TURN_TOKEN_ID` or `CLOUDFLARE_TURN_KEY_ID` + `CLOUDFLARE_TURN_API_TOKEN`)
//   3. Static/Metered TURN (`TURN_URLS` + `TURN_USERNAME` + `TURN_CREDENTIAL`)
//   4. Dual STUN fallback (`stun.cloudflare.com`, `stun.l.google.com`)

const DEFAULT_TTL_SECONDS = 7200; // 2 hours

/** Pure HS256 LiveKit AccessToken JWT generator (zero external JWT library required). */
function mintLiveKitToken(params: {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name: string;
  roomName: string;
  metadata?: string;
  ttlSeconds?: number;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = params.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" }), "utf8").toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: params.apiKey,
      sub: params.identity,
      name: params.name,
      metadata: params.metadata ?? "",
      nbf: nowSec - 10,
      exp: nowSec + ttl,
      iat: nowSec,
      jti: crypto.randomUUID(),
      video: {
        roomJoin: true,
        room: params.roomName,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
      },
    }),
    "utf8",
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", params.apiSecret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${sig}`;
}

async function fetchCloudflareTurnServers(): Promise<IceServerConfig[] | null> {
  const keyId = (process.env.CLOUDFLARE_TURN_TOKEN_ID || process.env.CLOUDFLARE_TURN_KEY_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || "").trim();
  if (!keyId || !apiToken) return null;

  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl: DEFAULT_TTL_SECONDS }),
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) {
      console.error("[video] Cloudflare TURN error:", res.status);
      return null;
    }
    const data = (await res.json()) as { iceServers?: IceServerConfig | IceServerConfig[] };
    if (!data.iceServers) return null;
    return Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
  } catch (err) {
    console.error("[video] Cloudflare TURN fetch failed:", err);
    return null;
  }
}

function staticTurnServers(): IceServerConfig[] | null {
  const rawUrls = (process.env.TURN_URLS || "").trim();
  if (!rawUrls) return null;
  const urls = rawUrls
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (!urls.length) return null;
  return [
    ...DEFAULT_STUN_SERVERS,
    {
      urls,
      ...(process.env.TURN_USERNAME ? { username: process.env.TURN_USERNAME } : {}),
      ...(process.env.TURN_CREDENTIAL ? { credential: process.env.TURN_CREDENTIAL } : {}),
    },
  ];
}

export async function resolveVideoConfig(params: {
  bookingId?: string | null;
  userId: string;
  userName: string;
  userRole: string;
}): Promise<VideoSessionConfig> {
  const roomName = params.bookingId ? `nivar-booking-${params.bookingId}` : `nivar-session-${params.userId}`;

  // Always resolve ICE servers too (for fallback or TURN-assisted WebRTC)
  const cfIce = await fetchCloudflareTurnServers();
  const customIce = cfIce ? null : staticTurnServers();
  const iceServers = cfIce ?? customIce ?? DEFAULT_STUN_SERVERS;
  const turnEnabled = Boolean(cfIce || customIce);

  const lkUrl = (process.env.LIVEKIT_URL || "").trim();
  const lkKey = (process.env.LIVEKIT_API_KEY || "").trim();
  const lkSecret = (process.env.LIVEKIT_API_SECRET || "").trim();

  if (lkUrl && lkKey && lkSecret) {
    const token = mintLiveKitToken({
      apiKey: lkKey,
      apiSecret: lkSecret,
      identity: params.userId,
      name: params.userName || params.userRole,
      roomName,
      metadata: JSON.stringify({ role: params.userRole }),
      ttlSeconds: DEFAULT_TTL_SECONDS,
    });
    return {
      provider: "livekit",
      turnEnabled: true,
      iceServers,
      livekit: {
        url: lkUrl,
        token,
        roomName,
      },
      ttlSeconds: DEFAULT_TTL_SECONDS,
    };
  }

  return {
    provider: "webrtc_mesh",
    turnEnabled,
    iceServers,
    livekit: null,
    ttlSeconds: DEFAULT_TTL_SECONDS,
  };
}
