import crypto from "node:crypto";
import { z } from "zod";
import { scheduleLabel } from "@/lib/format";
import type { AlertSeverity, BookingStatus } from "@/lib/types";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { ACTIVE_STATUSES, BOOKING_STATUSES, PAST_STATUSES } from "@/server/booking-status";
import {
  BOOKING_SELECT,
  MAX_CONCURRENT_PAY_AT_VISIT,
  PAYMENT_MODES,
  PREPAID_HOLD_MINUTES,
  RELATIONS,
  areaCentroid,
  findBookingsPaginated,
  loadActiveServicesMap,
  upsertPatientForBooking,
  type ListFilter,
} from "@/server/bookings";
import { badRequest, conflict, json, tooManyRequests, unprocessable } from "@/server/errors";
import { bookingToApi, type BookingRow, type PackageRow } from "@/server/mappers";
import { maskBookingForAdmin } from "@/server/phi-masking";
import { emitBookingUpdated, notifyAdmins } from "@/server/realtime";
import { fireLifecycleEmail } from "@/server/email";
import { fireWhatsAppTemplate } from "@/server/whatsapp";
import { SLOT_CAPACITY, countsTowardSlotCapacity, slotAvailability } from "@/server/slots";
import { storageAdapter } from "@/server/storage";
import { supabaseAdmin } from "@/server/supabase";
import { EXPRESS_SLOT, addDays, isSlotPast, todayIST } from "@/server/time";
import { addressInputSchema, dateSchema, genderSchema, parseBody, parseQuery, slotSchema, uuidSchema } from "@/server/validate";
import { checkServiceability } from "@/server/zones";

const MAX_ADVANCE_DAYS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------- create ----------

const createSchema = z
  .object({
    patient: z.object({
      name: z.string().trim().min(1, "Patient name is required").max(80),
      age: z.coerce.number().int().min(0).max(120),
      gender: genderSchema,
      relation: z.enum(RELATIONS).optional().default("self"),
    }),
    address: addressInputSchema,
    packageId: z.string().trim().min(1).max(64).optional().nullable(),
    serviceCodes: z.array(z.string().trim().min(1).max(40)).optional().default([]),
    scheduledDate: dateSchema,
    slot: slotSchema,
    paymentMode: z.enum(PAYMENT_MODES).optional(),
    prescriptionFileId: uuidSchema.optional().nullable(),
    notes: z.string().trim().max(2000).optional().default(""),
  })
  .refine((b) => b.packageId || b.serviceCodes.length > 0, {
    message: "Choose a package or at least one test",
    path: ["serviceCodes"],
  });

export const POST = withAuth(
  async (req, { user }) => {
    const body = await parseBody(req, createSchema);
    const onlinePaymentOn = process.env.NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT === "true";
    if (!onlinePaymentOn && body.paymentMode === "prepaid") {
      throw badRequest(
        "Online payment is not enabled yet. Please choose Pay at Visit (UPI QR or Cash at home).",
        "online_payment_disabled",
      );
    }
    const paymentMode = body.paymentMode ?? (onlinePaymentOn ? "prepaid" : "pay_at_visit");
    const sb = supabaseAdmin();
    const today = todayIST();
    if (body.scheduledDate < today) throw badRequest("Pick today or a future date", "past_date");
    if (body.scheduledDate > addDays(today, MAX_ADVANCE_DAYS)) {
      throw badRequest(`Bookings open up to ${MAX_ADVANCE_DAYS} days ahead`, "too_far");
    }

    // 1. Hyperlocal HSR Layout / border-zone serviceability enforcement (Tweak #1)
    const zoneCheck = await checkServiceability({
      pincode: body.address.pincode,
      area: body.address.area,
      locality: body.address.area,
      lat: body.address.lat,
      lng: body.address.lng,
    });
    if (!zoneCheck.serviceable || !zoneCheck.zone) {
      throw unprocessable(zoneCheck.reason, "out_of_service_area", {
        mode: zoneCheck.mode,
        zone: zoneCheck.zone,
        approvedLocalities: zoneCheck.approvedLocalities,
        distanceKm: zoneCheck.distanceKm,
      });
    }

    // 2. Slot validation (excludes expired pending_payment holds; enforces express operating hours)
    if (body.slot === EXPRESS_SLOT) {
      if (body.scheduledDate !== today) {
        throw badRequest("Express visits are only available for today", "express_today_only");
      }
      const todaySlots = await slotAvailability(today);
      const express = todaySlots.find((s) => s.slot === EXPRESS_SLOT);
      if (!express?.available) {
        throw conflict(express?.reason || "Express visits are currently unavailable", "slot_unavailable");
      }
    } else {
      if (isSlotPast(body.scheduledDate, body.slot)) {
        throw conflict("That slot has already started, please pick a later one", "slot_unavailable");
      }
      const { data: existingInSlot, error } = await sb
        .from("bookings")
        .select("id, status, payment_expires_at")
        .eq("scheduled_date", body.scheduledDate)
        .eq("slot", body.slot)
        .neq("status", "cancelled");
      if (error) throw error;
      const activeCount = ((existingInSlot ?? []) as Array<{ status: string; payment_expires_at?: string | null }>).filter((r) =>
        countsTowardSlotCapacity(r),
      ).length;
      if (activeCount >= SLOT_CAPACITY) {
        throw conflict("That slot just filled up, please pick another", "slot_unavailable");
      }
    }

    // 3. Dynamic active service validation + reject quote_required services from self-serve checkout
    const servicesMap = await loadActiveServicesMap();
    const requestedCodes = body.serviceCodes.map((c) => c.toUpperCase());
    for (const code of requestedCodes) {
      const svc = servicesMap.get(code);
      if (!svc) throw badRequest(`Unknown or unavailable service "${code}"`, "invalid_service");
      if (svc.pricing_mode === "quote_required") {
        throw badRequest(
          `${svc.name} requires a prescription review and upfront quote before confirmation. Submit via the Prescription Quote flow.`,
          "quote_required_service",
          { serviceCode: code },
        );
      }
    }

    let pkg: PackageRow | null = null;
    if (body.packageId) {
      const column = UUID.test(body.packageId) ? "id" : "slug";
      const { data, error } = await sb.from("packages").select("*").eq(column, body.packageId).eq("is_active", true).maybeSingle();
      if (error) throw error;
      pkg = (data as PackageRow | null) ?? null;
      if (!pkg) throw badRequest("That package is no longer available. Please pick it again.", "invalid_package");
    }

    const codeSet = new Set<string>([...(pkg?.service_codes || []), ...requestedCodes]);
    const orderedCodes = [...servicesMap.values()].map((s) => s.code).filter((c) => codeSet.has(c));
    if (!orderedCodes.length) throw badRequest("Choose at least one test", "no_tests");

    const extras = orderedCodes.filter((c) => !pkg?.service_codes.includes(c));
    const amount = (pkg?.price || 0) + extras.reduce((sum, c) => sum + (servicesMap.get(c)?.price ?? 0), 0);

    // 4. Tweak #2: Pay-at-Visit concurrent unpaid cap (max 2 active unpaid pay_at_visit bookings per customer)
    if (paymentMode === "pay_at_visit") {
      const { data: unpaidPav, error: pavErr } = await sb
        .from("bookings")
        .select("id, payment")
        .eq("customer_id", user.id)
        .eq("payment_mode", "pay_at_visit")
        .not("status", "in", "(completed,cancelled)");
      if (pavErr) throw pavErr;
      const activeUnpaid = ((unpaidPav ?? []) as Array<{ payment?: { status?: string } }>).filter(
        (b) => b.payment?.status !== "paid",
      ).length;
      if (activeUnpaid >= MAX_CONCURRENT_PAY_AT_VISIT) {
        throw tooManyRequests(
          onlinePaymentOn
            ? `You can have at most ${MAX_CONCURRENT_PAY_AT_VISIT} active unpaid Pay-at-Visit bookings at once. Please complete payment on an existing booking or choose prepaid checkout.`
            : `You already have ${MAX_CONCURRENT_PAY_AT_VISIT} active Pay-at-Visit bookings. Complete or cancel an existing visit in My Visits, or message our Bengaluru care desk if you're booking for another family member.`,
          "pay_at_visit_limit",
        );
      }
    }

    // 5. Optional prescription attachment validation
    if (body.prescriptionFileId) {
      await storageAdapter.getFile(body.prescriptionFileId);
    }

    // 6. Upsert normalized patient record
    const patientId = await upsertPatientForBooking(user.id, body.patient, user.phone);

    const { id: addressId, ...addr } = body.address;
    const coords =
      typeof addr.lat === "number" && typeof addr.lng === "number"
        ? { lat: addr.lat, lng: addr.lng }
        : areaCentroid(addr.area);

    const now = new Date();
    const isPayAtVisit = paymentMode === "pay_at_visit";
    const initialStatus: BookingStatus = isPayAtVisit ? "confirmed" : "pending_payment";
    const paymentExpiresAt = isPayAtVisit ? null : new Date(now.getTime() + PREPAID_HOLD_MINUTES * 60_000).toISOString();
    const slaAssignDueAt = isPayAtVisit ? new Date(now.getTime() + 15 * 60_000).toISOString() : null;
    const timeline = isPayAtVisit
      ? [
          { status: "pending_payment", at: now.toISOString(), by: user.name || "Customer", note: "Booking placed" },
          { status: "confirmed", at: now.toISOString(), by: user.name || "Customer", note: "Booking confirmed (Pay at visit)" },
        ]
      : [{ status: "pending_payment", at: now.toISOString(), by: user.name || "Customer", note: "Booking placed" }];

    const { data: created, error: insertError } = await sb
      .from("bookings")
      .insert({
        customer_id: user.id,
        patient_id: patientId,
        zone_id: UUID.test(zoneCheck.zone.id) ? zoneCheck.zone.id : null,
        patient: body.patient,
        address: { ...addr, ...coords, id: addressId || crypto.randomUUID() },
        package_id: pkg?.id ?? null,
        service_codes: orderedCodes,
        scheduled_date: body.scheduledDate,
        slot: body.slot,
        amount,
        notes: body.notes,
        status: initialStatus,
        payment_mode: paymentMode,
        payment_expires_at: paymentExpiresAt,
        prescription_file_id: body.prescriptionFileId ?? null,
        sla_assign_due_at: slaAssignDueAt,
        payment: isPayAtVisit
          ? { status: "pending", method: "cash", mode: "pay_at_visit" }
          : { status: "pending", mode: "prepaid" },
        timeline,
      })
      .select(BOOKING_SELECT)
      .single();
    if (insertError) throw insertError;

    const payload = bookingToApi(created as unknown as BookingRow);

    if (body.prescriptionFileId) {
      await storageAdapter.attachToBooking(body.prescriptionFileId, payload.id);
    }

    await emitBookingUpdated(payload);
    if (isPayAtVisit) {
      const when = scheduleLabel(payload.scheduledDate, payload.slot);
      await Promise.all([
        notifyAdmins({
          title: "New Pay-at-Visit booking",
          body: `${payload.code} · ${payload.patient.name} · ${when}. Needs a care team.`,
          bookingId: payload.id,
          priority: "action",
          category: "booking",
        }),
        writeAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: "BOOKING_CREATED_PAY_AT_VISIT",
          resourceType: "booking",
          resourceId: payload.id,
          metadata: { code: payload.code, zoneSlug: zoneCheck.zone.slug, amount },
        }),
      ]);
      fireLifecycleEmail({
        templateKey: "booking_confirmed",
        toEmail: user.email,
        recipientUserId: user.id,
        bookingId: payload.id,
        idempotencyKey: `email:confirmed:${payload.id}`,
        vars: {
          firstName: (user.name || payload.patient.name).split(" ")[0],
          bookingCode: payload.code,
          bookingId: payload.id,
          scheduleLabel: when,
          area: payload.address.area || payload.address.city,
          amount: payload.amount,
          paymentStatusLabel: "Pay at visit",
        },
      });
      if (user.whatsappOptIn !== false) {
        fireWhatsAppTemplate({
          templateName: "nivar_booking_confirmed",
          phone10: user.phone,
          bodyParams: [
            (user.name || "there").split(" ")[0],
            payload.code,
            payload.patient.name.split(" ")[0],
            payload.scheduledDate,
            payload.slot,
            String(payload.amount),
            "Pay at visit",
          ],
          buttonUrlParam: payload.id,
          recipientUserId: user.id,
          bookingId: payload.id,
          idempotencyKey: `wa:confirmed:${payload.id}`,
        });
      }
    }

    return json({ booking: payload }, 201);
  },
  { roles: ["customer"] },
);

// ---------- list ----------

const listSchema = z.object({
  status: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : []))
    .refine((arr) => arr.every((s) => (BOOKING_STATUSES as string[]).includes(s)), "Unknown status"),
  date: dateSchema.optional(),
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
  scope: z.enum(["active", "past"]).optional(),
  zoneId: uuidSchema.optional(),
  nurseId: uuidSchema.optional(),
  doctorId: uuidSchema.optional(),
  severity: z.enum(["none", "warning", "critical"]).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const GET = withAuth(async (req, { user }) => {
  const q = parseQuery(req, listSchema);
  const filter: ListFilter = {
    page: q.page,
    limit: q.limit,
    search: q.search,
    zoneId: q.zoneId,
    date: q.date,
    dateFrom: q.dateFrom,
    dateTo: q.dateTo,
    severity: q.severity as AlertSeverity | undefined,
  };

  if (user.role === "customer") filter.customerId = user.id;
  else if (user.role === "nurse") filter.nurseId = user.id;
  else if (user.role === "doctor") filter.doctorId = user.id;
  else if (user.role === "admin") {
    if (q.nurseId) filter.nurseId = q.nurseId;
    if (q.doctorId) filter.doctorId = q.doctorId;
  }

  let statuses: BookingStatus[] | null = q.status.length ? (q.status as BookingStatus[]) : null;
  if (q.scope) {
    const scoped = q.scope === "active" ? ACTIVE_STATUSES : PAST_STATUSES;
    statuses = statuses ? statuses.filter((s) => scoped.includes(s)) : scoped;
  }
  if (statuses) filter.statuses = statuses;

  const { bookings, total, page, limit } = await findBookingsPaginated(filter);

  if (user.role === "admin") {
    // Attach unresolved alert counts and mask Tier 2 clinical PHI by default (Decision D6)
    const ids = bookings.map((b) => b.id);
    const openAlertCounts: Record<string, number> = {};
    if (ids.length) {
      const { data: alertRows } = await supabaseAdmin()
        .from("clinical_alerts")
        .select("booking_id")
        .in("booking_id", ids)
        .is("resolved_at", null);
      for (const r of (alertRows ?? []) as Array<{ booking_id: string }>) {
        openAlertCounts[r.booking_id] = (openAlertCounts[r.booking_id] || 0) + 1;
      }
    }
    return json({
      bookings: bookings.map((b) => maskBookingForAdmin(b, { activeAlertsCount: openAlertCounts[b.id] ?? 0 })),
      total,
      page,
      limit,
    });
  }

  return json({ bookings, total, page, limit });
});
