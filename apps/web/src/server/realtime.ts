import "server-only";
import { inferNotificationPriority } from "@/lib/notifications";
import { realtimeBroadcastHeaders } from "@/lib/supabase-keys";
import type {
  Booking,
  BookingCue,
  ClinicalAlert,
  Lead,
  NotificationCategory,
  NotificationPriority,
} from "@/lib/types";
import { idOf } from "./booking-status";
import { createNotificationsForAdmins, createNotificationsForUsers } from "./notifications";
import { maskBookingForAdmin } from "./phi-masking";
import { SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from "./supabase";

// Server-side publishing to Supabase Realtime private channels over the REST broadcast endpoint.
// Topics: booking:<id>, user:<id>, admin.
export const topics = {
  user: (id: string) => `user:${id}`,
  booking: (id: string) => `booking:${id}`,
  admin: "admin",
};

type Message = { topic: string; event: string; payload: unknown; private: true };

async function broadcast(messages: Message[]): Promise<void> {
  if (!messages.length) return;
  try {
    const res = await fetch(`${SUPABASE_URL()}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: realtimeBroadcastHeaders(SUPABASE_SERVICE_ROLE_KEY()),
      body: JSON.stringify({ messages }),
    });
    if (!res.ok) console.error("Realtime broadcast failed:", res.status, await res.text().catch(() => ""));
  } catch (err) {
    // Realtime is best effort: a failed broadcast never fails the request that caused it.
    console.error("Realtime broadcast error:", err);
  }
}

/** Strip raw waveform sample arrays before broadcasting over REST (Bug #8 fix). */
export function stripWaveformsForBroadcast(booking: Booking): Booking {
  const ecg = booking.ecg
    ? (() => {
        const { samples: _s, ...rest } = booking.ecg;
        void _s;
        return rest as Booking["ecg"];
      })()
    : booking.ecg;
  const stethoscope = booking.stethoscope
    ? (() => {
        const { samples: _s, ...rest } = booking.stethoscope;
        void _s;
        return rest as Booking["stethoscope"];
      })()
    : booking.stethoscope;
  return { ...booking, ecg, stethoscope };
}

/**
 * Broadcast a lite booking JSON (no raw ECG/steth sample arrays) to participants,
 * and a Tier 1 PHI-masked booking JSON to the `admin` channel.
 */
export async function emitBookingUpdated(booking: Booking): Promise<void> {
  const lite = stripWaveformsForBroadcast(booking);
  const participantPayload = { booking: lite };
  const adminPayload = { booking: maskBookingForAdmin(lite) };

  const messages: Message[] = [
    { topic: topics.booking(booking.id), event: "booking:updated", payload: participantPayload, private: true },
    { topic: topics.admin, event: "booking:updated", payload: adminPayload, private: true },
  ];
  const seen = new Set<string>();
  for (const ref of [booking.customer, booking.nurse, booking.doctor]) {
    const id = idOf(ref);
    if (id && !seen.has(id)) {
      seen.add(id);
      messages.push({ topic: topics.user(id), event: "booking:updated", payload: participantPayload, private: true });
    }
  }
  await broadcast(messages);
}

/** Notify removed staff that a booking was reassigned so their dashboards drop it immediately (Bug #9 fix). */
export async function emitBookingRemoved(
  userIds: Array<string | null | undefined>,
  payload: { bookingId: string; code?: string; reason?: string },
): Promise<void> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  await broadcast(ids.map((id) => ({ topic: topics.user(id), event: "booking:removed", payload, private: true })));
}

/** Broadcast lead creation or status updates to the Admin Callbacks Desk in real time. */
export async function emitLeadUpdated(lead: Lead): Promise<void> {
  await broadcast([{ topic: topics.admin, event: "lead:updated", payload: { lead }, private: true }]);
}

/** Broadcast critical/warning clinical alerts to admin, assigned doctor, and booking room. */
export async function emitAlertCreated(alert: ClinicalAlert, booking: Pick<Booking, "id" | "doctor" | "nurse">): Promise<void> {
  const messages: Message[] = [
    { topic: topics.admin, event: "alert:created", payload: { alert }, private: true },
    { topic: topics.booking(booking.id), event: "alert:created", payload: { alert }, private: true },
  ];
  const doctorId = idOf(booking.doctor);
  if (doctorId) messages.push({ topic: topics.user(doctorId), event: "alert:created", payload: { alert }, private: true });
  await broadcast(messages);
}

/** Broadcast a private RN <-> Doctor cue message onto `booking:<id>`. */
export async function emitCueCreated(cue: BookingCue): Promise<void> {
  await broadcast([{ topic: topics.booking(cue.bookingId), event: "cue:created", payload: { cue }, private: true }]);
}

/** Broadcast a bedside action cue status update (`done` / `dismissed`) onto `booking:<id>`. */
export async function emitCueUpdated(cue: BookingCue): Promise<void> {
  await broadcast([{ topic: topics.booking(cue.bookingId), event: "cue:updated", payload: { cue }, private: true }]);
}

export interface Notice {
  title: string;
  body: string;
  bookingId?: string;
  leadId?: string;
  priority?: NotificationPriority;
  category?: NotificationCategory | string;
  href?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Send a live `notify` toast AND persist a notification row in `public.notifications`
 * (which also broadcasts `notification:created` to each user's `<NotificationBell />`).
 */
export async function notifyUsers(userIds: Array<string | null | undefined>, notice: Notice): Promise<void> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return;
  const priority = inferNotificationPriority(notice);
  const toastPayload = {
    title: notice.title,
    body: notice.body,
    bookingId: notice.bookingId,
    leadId: notice.leadId,
    priority,
    category: notice.category,
    href: notice.href,
  };
  await Promise.all([
    createNotificationsForUsers(ids, { ...notice, priority }),
    broadcast(ids.map((id) => ({ topic: topics.user(id), event: "notify", payload: toastPayload, private: true }))),
  ]);
}

/**
 * Send a Tier-1 Non-PHI `notify` toast to Admins AND persist per-admin rows in `public.notifications`.
 */
export async function notifyAdmins(notice: Notice): Promise<void> {
  const priority = inferNotificationPriority(notice);
  const toastPayload = {
    title: notice.title,
    body: notice.body,
    bookingId: notice.bookingId,
    leadId: notice.leadId,
    priority,
    category: notice.category,
    href: notice.href,
  };
  await Promise.all([
    createNotificationsForAdmins({ ...notice, priority }),
    broadcast([{ topic: topics.admin, event: "notify", payload: toastPayload, private: true }]),
  ]);
}
