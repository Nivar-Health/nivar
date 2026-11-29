import "server-only";
import type { AlertSeverity, Booking, BookingStatus, GeoPoint, Patient, Role } from "@/lib/types";
import { populated } from "@/lib/types";
import { STATUS_LABELS, assertTransition, canAccessBooking, customerNotice, defaultNote, idOf, roleLabel, type Via } from "./booking-status";
import { fireLifecycleEmail } from "./email";
import { conflict, forbidden, notFound } from "./errors";
import { bookingToApi, type BookingRow, type ProfileRow, type ServiceRow } from "./mappers";
import { emitBookingUpdated, notifyAdmins, notifyUsers } from "./realtime";
import { countsTowardSlotCapacity } from "./slots";
import { supabaseAdmin } from "./supabase";
import { fireWhatsAppTemplate } from "./whatsapp";

/** Select with customer, nurse and doctor embedded (public profile fields are picked in the mapper). */
export const BOOKING_SELECT =
  "*, customer:profiles!bookings_customer_id_fkey(*), nurse:profiles!bookings_nurse_id_fkey(*), doctor:profiles!bookings_doctor_id_fkey(*)";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Load a booking with people populated. Throws 404. */
export async function loadBooking(id: string): Promise<Booking> {
  if (!UUID.test(String(id))) throw notFound("Booking not found");
  const { data, error } = await supabaseAdmin().from("bookings").select(BOOKING_SELECT).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw notFound("Booking not found");
  return bookingToApi(data as unknown as BookingRow);
}

/** Re-read the booking, broadcast lite copy over Realtime and return the full JSON payload. */
export async function publishBooking(id: string): Promise<Booking> {
  const booking = await loadBooking(id);
  await emitBookingUpdated(booking);
  return booking;
}

type Actor = { id: string; role: Role; name?: string };

/** Column-level patch for a booking row (snake_case keys, JSON values). */
export type RowPatch = Partial<
  Pick<
    BookingRow,
    | "status"
    | "payment"
    | "payment_mode"
    | "payment_expires_at"
    | "prescription_file_id"
    | "patient_id"
    | "zone_id"
    | "scheduled_date"
    | "slot"
    | "nurse_id"
    | "doctor_id"
    | "nurse_location"
    | "vitals"
    | "ecg"
    | "stethoscope"
    | "report"
    | "rating"
    | "cancel_reason"
    | "follow_up_needed"
    | "highest_alert_severity"
    | "news2_score"
    | "telemed_consent"
    | "version"
    | "sla_assign_due_at"
    | "sla_arrival_due_at"
    | "sla_report_due_at"
    | "rescheduled_count"
  >
>;

/**
 * Atomically move a booking from its current status to `to`.
 * Validates against the status machine, appends a timeline entry and applies `set`.
 * The update is conditional on the status not having changed since it was read (no lost updates).
 */
export async function transition(
  booking: Booking,
  to: BookingStatus,
  {
    actor,
    via,
    note,
    set = {},
    noteContext = {},
  }: {
    actor: Actor;
    via: Via;
    note?: string;
    set?: RowPatch;
    noteContext?: { nurse?: { name?: string } | null; doctor?: { name?: string } | null; method?: string };
  },
): Promise<void> {
  assertTransition({ booking, to, user: actor, via });
  const now = new Date();
  const entry = {
    status: to,
    at: now.toISOString(),
    by: actor.name || roleLabel(actor.role),
    note: note?.trim() || defaultNote(to, { ...noteContext, actor }),
  };

  // Maintain stage SLA deadlines automatically
  const slaPatch: RowPatch = {};
  if (to === "confirmed" && !set.sla_assign_due_at) {
    slaPatch.sla_assign_due_at = new Date(now.getTime() + 15 * 60_000).toISOString();
  }
  if (to === "reporting" && !set.sla_report_due_at) {
    slaPatch.sla_report_due_at = new Date(now.getTime() + 30 * 60_000).toISOString();
  }

  const { data, error } = await supabaseAdmin()
    .from("bookings")
    .update({
      ...slaPatch,
      ...set,
      status: to,
      version: (booking.version ?? 1) + 1,
      timeline: [...(booking.timeline ?? []), entry],
    })
    .eq("id", booking.id)
    .eq("status", booking.status)
    .select("id");
  if (error) throw error;
  if (!data?.length) throw conflict("This booking was just updated by someone else. Please refresh and try again.", "stale");
}

/** Apply a patch only while the booking is in one of `statuses`; 409 `stale` otherwise. */
export async function guardedSet(booking: Booking, statuses: BookingStatus[], set: RowPatch, action: string): Promise<Booking> {
  const { data, error } = await supabaseAdmin()
    .from("bookings")
    .update({ ...set, version: (booking.version ?? 1) + 1 })
    .eq("id", booking.id)
    .in("status", statuses)
    .select("id");
  if (error) throw error;
  if (!data?.length) throw conflict(`${action} is no longer possible, the booking status changed`, "stale");
  return publishBooking(booking.id);
}

/**
 * Merge `set` into a booking JSON column and drop `unset` keys in one statement, only while the
 * booking is in one of `statuses`. Safe when several requests write the same column at once.
 */
export async function mergeJson(
  booking: Booking,
  column: "vitals" | "report",
  set: Record<string, unknown>,
  { unset = [], statuses, action }: { unset?: string[]; statuses: BookingStatus[]; action: string },
): Promise<Booking> {
  const { data, error } = await supabaseAdmin().rpc("merge_booking_json", {
    p_id: booking.id,
    p_column: column,
    p_set: set,
    p_unset: unset,
    p_statuses: statuses,
  });
  if (error) throw error;
  if (!data) throw conflict(`${action} is no longer possible, the booking status changed`, "stale");
  return publishBooking(booking.id);
}

/** Send notifications appropriate for a status change; `booking` is the populated payload. */
export async function notifyStatusChange(status: BookingStatus, booking: Booking, actor: Actor): Promise<void> {
  const customerId = idOf(booking.customer);
  const customer = populated(booking.customer);
  const nurse = populated(booking.nurse);
  const doctor = populated(booking.doctor);
  const notice = customerNotice(status, booking);
  const jobs: Promise<void>[] = [];
  const categoryForStatus =
    status === "consult" ? "consult" : status === "completed" ? "report" : "booking";
  const priorityForStatus = status === "consult" || status === "arrived" ? "action" : "info";

  if (notice && !(status === "cancelled" && actor.role === "customer")) {
    jobs.push(
      notifyUsers([customerId], {
        ...notice,
        bookingId: booking.id,
        priority: priorityForStatus,
        category: categoryForStatus,
        ...(status === "completed" ? { href: `/app/bookings/${booking.id}/report` } : {}),
      }),
    );
  }
  const doctorId = idOf(booking.doctor);
  const nurseId = idOf(booking.nurse);
  if (status === "consult" && doctorId) {
    jobs.push(
      notifyUsers([doctorId], {
        title: "Patient ready for consult",
        body: `${booking.patient?.name} (${booking.code}) is ready. Join the video consult.`,
        bookingId: booking.id,
        priority: "action",
        category: "consult",
      }),
    );
  }
  if (status === "reporting" && nurseId && actor.role !== "nurse") {
    jobs.push(
      notifyUsers([nurseId], {
        title: "Consult ended",
        body: `${booking.code}: the doctor is preparing the report.`,
        bookingId: booking.id,
        priority: "info",
        category: "booking",
      }),
    );
  }
  if (status === "cancelled") {
    jobs.push(
      notifyUsers([nurseId, doctorId], {
        title: "Visit cancelled",
        body: `${booking.code} for ${booking.patient?.name} was cancelled.`,
        bookingId: booking.id,
        priority: "action",
        category: "booking",
      }),
    );
    if (actor.role === "customer") {
      jobs.push(
        notifyAdmins({
          title: "Booking cancelled",
          body: `${booking.code} was cancelled by the customer.`,
          bookingId: booking.id,
          priority: "action",
          category: "booking",
        }),
      );
    }
    fireLifecycleEmail({
      templateKey: "booking_cancelled",
      toEmail: customer?.email,
      recipientUserId: customerId,
      bookingId: booking.id,
      idempotencyKey: `email:cancelled:${booking.id}`,
      vars: {
        firstName: (customer?.name || booking.patient.name).split(" ")[0],
        bookingCode: booking.code,
        bookingId: booking.id,
        refunded: booking.payment?.status === "refunded",
        amount: booking.amount,
      },
    });
  }

  // Zero-PHI WhatsApp visit milestone alerts (non-blocking)
  if (status === "en_route") {
    fireWhatsAppTemplate({
      templateName: "nivar_nurse_en_route",
      phone10: customer?.phone,
      bodyParams: [nurse?.name || "Your Nivar nurse", booking.code, "20"],
      buttonUrlParam: booking.id,
      recipientUserId: customerId,
      bookingId: booking.id,
      idempotencyKey: `wa:en_route:${booking.id}`,
    });
  } else if (status === "arrived") {
    fireWhatsAppTemplate({
      templateName: "nivar_nurse_arrived",
      phone10: customer?.phone,
      bodyParams: [nurse?.name || "Your Nivar nurse", booking.code],
      recipientUserId: customerId,
      bookingId: booking.id,
      idempotencyKey: `wa:arrived:${booking.id}`,
    });
  } else if (status === "consult") {
    fireWhatsAppTemplate({
      templateName: "nivar_consult_starting",
      phone10: customer?.phone,
      bodyParams: [doctor?.name || "Your Nivar doctor", booking.code],
      buttonUrlParam: booking.id,
      recipientUserId: customerId,
      bookingId: booking.id,
      idempotencyKey: `wa:consult:${booking.id}`,
    });
  }

  await Promise.all(jobs);
}

/** Shared cancel logic for POST /cancel and POST /status { status: "cancelled" }. */
export async function cancelBooking(bookingId: string, actor: Actor, reason?: string): Promise<Booking> {
  const booking = await loadBooking(bookingId);
  const set: RowPatch = {};
  const trimmed = reason?.trim();
  if (trimmed) set.cancel_reason = trimmed;
  if (booking.payment?.status === "paid") set.payment = { ...booking.payment, status: "refunded" };
  const note = trimmed ? `${defaultNote("cancelled", { actor })}: ${trimmed}` : undefined;
  await transition(booking, "cancelled", { actor, via: "cancel", note, set });
  const payload = await publishBooking(booking.id);
  await notifyStatusChange("cancelled", payload, actor);
  return payload;
}

// ---------------------------------------------------------------------------
// Shared helpers for the /api/bookings route handlers
// ---------------------------------------------------------------------------

export const RELATIONS = ["self", "parent", "spouse", "child", "other"] as const;
export const PAYMENT_METHODS = ["upi", "card", "netbanking", "cash"] as const;
export const PAYMENT_MODES = ["prepaid", "pay_at_visit"] as const;
export const MAX_CONCURRENT_PAY_AT_VISIT = 2;
export const PREPAID_HOLD_MINUTES = 15;

/** Load active services map dynamically from DB (removes hardcoded 7-item restriction). */
export async function loadActiveServicesMap(): Promise<Map<string, ServiceRow>> {
  const { data, error } = await supabaseAdmin()
    .from("services")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  const map = new Map<string, ServiceRow>();
  for (const s of (data ?? []) as ServiceRow[]) map.set(s.code, s);
  return map;
}

/** Upsert a normalized `public.patients` row for a booking and return its id. */
export async function upsertPatientForBooking(
  accountUserId: string,
  patient: Patient,
  phone?: string | null,
): Promise<string> {
  const sb = supabaseAdmin();
  const normalizedName = patient.name.trim();
  const { data: existing, error: selErr } = await sb
    .from("patients")
    .select("id")
    .eq("account_user_id", accountUserId)
    .eq("relation", patient.relation)
    .ilike("full_name", normalizedName)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing?.id) {
    await sb
      .from("patients")
      .update({ age: patient.age, gender: patient.gender, ...(phone ? { phone } : {}) })
      .eq("id", existing.id);
    return existing.id as string;
  }

  const { data: created, error: insErr } = await sb
    .from("patients")
    .insert({
      account_user_id: accountUserId,
      full_name: normalizedName,
      age: patient.age,
      gender: patient.gender,
      relation: patient.relation,
      phone: phone ?? null,
    })
    .select("id")
    .single();
  if (insErr) throw insErr;
  return created.id as string;
}

/** Check if a nurse or doctor already has an active visit in the same date + slot (Bug #5 fix). */
export async function checkStaffSlotConflict(params: {
  bookingId: string;
  scheduledDate: string;
  slot: string;
  nurseId: string;
  doctorId: string;
}): Promise<Array<{ role: "nurse" | "doctor"; staffId: string; bookingId: string; code: string; status: string }>> {
  const { data, error } = await supabaseAdmin()
    .from("bookings")
    .select("id, code, status, nurse_id, doctor_id, payment_expires_at")
    .eq("scheduled_date", params.scheduledDate)
    .eq("slot", params.slot)
    .neq("id", params.bookingId)
    .in("status", ["assigned", "en_route", "arrived", "testing", "consult", "reporting"]);
  if (error) throw error;

  const conflicts: Array<{ role: "nurse" | "doctor"; staffId: string; bookingId: string; code: string; status: string }> = [];
  for (const row of (data ?? []) as Array<{
    id: string;
    code: string;
    status: string;
    nurse_id: string | null;
    doctor_id: string | null;
    payment_expires_at?: string | null;
  }>) {
    if (!countsTowardSlotCapacity(row)) continue;
    if (row.nurse_id === params.nurseId) {
      conflicts.push({ role: "nurse", staffId: params.nurseId, bookingId: row.id, code: row.code, status: row.status });
    }
    if (row.doctor_id === params.doctorId) {
      conflicts.push({ role: "doctor", staffId: params.doctorId, bookingId: row.id, code: row.code, status: row.status });
    }
  }
  return conflicts;
}

/** Load a booking and ensure `user` may see it (403 `not_assigned` otherwise). */
export async function loadForUser(user: Actor, id: string): Promise<Booking> {
  const booking = await loadBooking(id);
  if (!canAccessBooking(user, booking)) throw forbidden("You do not have access to this booking", "not_assigned");
  return booking;
}

/** The actor must be the nurse or doctor assigned to the booking. */
export function assertAssigned(booking: Booking, user: Actor, role: "nurse" | "doctor"): void {
  const ref = role === "nurse" ? booking.nurse : booking.doctor;
  if (user.role !== role || idOf(ref) !== user.id) {
    throw forbidden(`Only the assigned ${role} can do this`, "not_assigned");
  }
}

/** 409 `invalid_state` unless the booking is in one of `statuses`. */
export function assertStatusIn(booking: Booking, statuses: BookingStatus[], what: string): void {
  if (!statuses.includes(booking.status)) {
    throw conflict(
      `${what} is only possible while the booking is ${statuses.map((s) => STATUS_LABELS[s].toLowerCase()).join(", ")} (currently ${STATUS_LABELS[booking.status].toLowerCase()})`,
      "invalid_state",
    );
  }
}

/** Fetch an active staff member of a given role, or null. */
export async function findActiveStaff(id: string, role: "nurse" | "doctor"): Promise<ProfileRow | null> {
  const { data, error } = await supabaseAdmin()
    .from("profiles")
    .select("*")
    .eq("id", id)
    .eq("role", role)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  return (data as ProfileRow | null) ?? null;
}

export interface ListFilter {
  customerId?: string;
  nurseId?: string;
  doctorId?: string;
  zoneId?: string;
  statuses?: BookingStatus[] | null;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  severity?: AlertSeverity;
  search?: string;
  page?: number;
  limit?: number;
}

/** List bookings with people populated + exact server count & pagination (fixes 1,000-row cap). */
export async function findBookingsPaginated(
  filter: ListFilter,
  { lite = true } = {},
): Promise<{ bookings: Booking[]; total: number; page: number; limit: number }> {
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 200);
  const page = Math.max(filter.page ?? 1, 1);
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  let q = supabaseAdmin().from("bookings").select(BOOKING_SELECT, { count: "exact" });
  if (filter.customerId) q = q.eq("customer_id", filter.customerId);
  if (filter.nurseId) q = q.eq("nurse_id", filter.nurseId);
  if (filter.doctorId) q = q.eq("doctor_id", filter.doctorId);
  if (filter.zoneId) q = q.eq("zone_id", filter.zoneId);
  if (filter.statuses) q = q.in("status", filter.statuses);
  if (filter.date) q = q.eq("scheduled_date", filter.date);
  if (filter.dateFrom) q = q.gte("scheduled_date", filter.dateFrom);
  if (filter.dateTo) q = q.lte("scheduled_date", filter.dateTo);
  if (filter.severity) q = q.eq("highest_alert_severity", filter.severity);
  if (filter.search) {
    const term = filter.search.replace(/[,%()]/g, "").trim();
    if (term) {
      const orParts = [
        `code.ilike.%${term}%`,
        `patient->>name.ilike.%${term}%`,
        `address->>area.ilike.%${term}%`,
      ];
      const digits = term.replace(/\D/g, "");
      if (digits.length >= 3) {
        const { data: matchedProfiles } = await supabaseAdmin()
          .from("profiles")
          .select("id")
          .ilike("phone", `%${digits}%`)
          .limit(50);
        const custIds = ((matchedProfiles ?? []) as Array<{ id: string }>).map((p) => p.id);
        if (custIds.length) {
          orParts.push(`customer_id.in.(${custIds.join(",")})`);
        }
      }
      q = q.or(orParts.join(","));
    }
  }

  const { data, count, error } = await q
    .order("scheduled_date", { ascending: true })
    .order("slot", { ascending: true })
    .order("created_at", { ascending: true })
    .range(from, to);
  if (error) throw error;
  return {
    bookings: ((data ?? []) as unknown as BookingRow[]).map((row) => bookingToApi(row, { lite })),
    total: count ?? 0,
    page,
    limit,
  };
}

/** Backwards-compatible wrapper returning array of bookings. */
export async function findBookings(filter: ListFilter, { lite = true } = {}): Promise<Booking[]> {
  const { bookings } = await findBookingsPaginated({ ...filter, limit: filter.limit ?? 200 }, { lite });
  return bookings;
}

// Bangalore neighbourhood centroids (real coordinates), used as a geocode fallback for addresses
// that arrive without coordinates.
export const BANGALORE_CENTER: GeoPoint = { lat: 12.9716, lng: 77.5946 };

export const AREAS: Record<string, GeoPoint & { pincode: string }> = {
  Indiranagar: { lat: 12.9719, lng: 77.6412, pincode: "560038" },
  Koramangala: { lat: 12.9352, lng: 77.6245, pincode: "560034" },
  "HSR Layout": { lat: 12.9121, lng: 77.6446, pincode: "560102" },
  Whitefield: { lat: 12.9698, lng: 77.75, pincode: "560066" },
  Jayanagar: { lat: 12.9308, lng: 77.5838, pincode: "560041" },
  "JP Nagar": { lat: 12.9063, lng: 77.5857, pincode: "560078" },
  Malleshwaram: { lat: 13.0035, lng: 77.571, pincode: "560003" },
  "BTM Layout": { lat: 12.9166, lng: 77.6101, pincode: "560076" },
  Bellandur: { lat: 12.9257, lng: 77.6764, pincode: "560103" },
  Hebbal: { lat: 13.0358, lng: 77.597, pincode: "560024" },
};

const norm = (s: unknown) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");

/** Best-effort centroid for an area name, falling back to the city centre. */
export function areaCentroid(area: unknown): GeoPoint {
  const a = norm(area);
  const key = Object.keys(AREAS).find((k) => norm(k) === a || (a && a.includes(norm(k))));
  return key ? { lat: AREAS[key].lat, lng: AREAS[key].lng } : { ...BANGALORE_CENTER };
}
