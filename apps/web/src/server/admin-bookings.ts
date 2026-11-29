import "server-only";
import crypto from "node:crypto";
import type { Booking, Gender, PaymentMode, Relation } from "@/lib/types";
import { scheduleLabel } from "@/lib/format";
import { writeAuditLog } from "./audit";
import {
  BOOKING_SELECT,
  areaCentroid,
  checkStaffSlotConflict,
  findActiveStaff,
  loadActiveServicesMap,
  upsertPatientForBooking,
} from "./bookings";
import { badRequest, conflict } from "./errors";
import { bookingToApi, type BookingRow, type PackageRow } from "./mappers";
import { emitBookingUpdated, notifyUsers } from "./realtime";
import { storageAdapter } from "./storage";
import { supabaseAdmin, supabaseAuthAdmin } from "./supabase";
import { addDays, todayIST } from "./time";
import { toE164 } from "./validate";
import { checkServiceability } from "./zones";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdminCreateBookingInput {
  actor: { id: string; role: "admin"; name?: string };
  customerId?: string;
  customerPhone?: string;
  customerName?: string;
  patient: { name: string; age: number; gender: Gender; relation: Relation };
  address: { label?: string; line1: string; area?: string; landmark?: string; city?: string; pincode?: string; lat?: number; lng?: number };
  packageId?: string | null;
  serviceCodes: string[];
  quotedAmount?: number;
  scheduledDate: string;
  slot: string;
  paymentMode?: PaymentMode;
  markPaid?: boolean;
  paymentMethod?: "upi" | "card" | "netbanking" | "cash";
  nurseId?: string | null;
  doctorId?: string | null;
  forceOverride?: boolean;
  prescriptionFileId?: string | null;
  notes?: string;
  leadId?: string;
}

/** Resolve an existing customer by id or phone, or provision a new customer auth+profile row. */
async function ensureCustomerId(params: {
  customerId?: string;
  customerPhone?: string;
  customerName?: string;
}): Promise<{ id: string; name: string; phone: string | null }> {
  const sb = supabaseAdmin();
  if (params.customerId) {
    const { data, error } = await sb.from("profiles").select("id, name, phone, role").eq("id", params.customerId).maybeSingle();
    if (error) throw error;
    if (!data) throw badRequest("Customer not found", "invalid_customer");
    return { id: data.id as string, name: (data.name as string) || "Customer", phone: (data.phone as string | null) ?? null };
  }
  if (!params.customerPhone) throw badRequest("Provide customerId or customerPhone", "validation_error");

  const { data: existing, error: selErr } = await sb
    .from("profiles")
    .select("id, name, phone, role")
    .eq("phone", params.customerPhone)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing) {
    return { id: existing.id as string, name: (existing.name as string) || params.customerName || "Customer", phone: params.customerPhone };
  }

  const name = (params.customerName || "Customer").trim();
  const { data: created, error: authErr } = await supabaseAuthAdmin().auth.admin.createUser({
    phone: toE164(params.customerPhone),
    phone_confirm: true,
    app_metadata: { role: "customer" },
    user_metadata: { name },
  });
  if (authErr || !created.user) throw badRequest(authErr?.message || "Could not create customer account", "customer_create_failed");

  await sb.from("profiles").upsert({ id: created.user.id, role: "customer", name, phone: params.customerPhone, is_active: true }, { onConflict: "id" });
  return { id: created.user.id, name, phone: params.customerPhone };
}

/** Shared service for `POST /api/admin/bookings` and `POST /api/admin/leads/[id]/convert`. */
export async function createAdminBooking(input: AdminCreateBookingInput): Promise<Booking> {
  const sb = supabaseAdmin();
  const today = todayIST();
  if (input.scheduledDate < today) throw badRequest("Pick today or a future date", "past_date");
  if (input.scheduledDate > addDays(today, 60)) throw badRequest("Bookings open up to 60 days ahead", "too_far");

  const customer = await ensureCustomerId({
    customerId: input.customerId,
    customerPhone: input.customerPhone,
    customerName: input.customerName ?? input.patient.name,
  });

  const servicesMap = await loadActiveServicesMap();
  const requestedCodes = input.serviceCodes.map((c) => c.toUpperCase());
  for (const code of requestedCodes) {
    if (!servicesMap.has(code)) throw badRequest(`Unknown service code "${code}"`, "invalid_service");
  }

  let pkg: PackageRow | null = null;
  if (input.packageId) {
    const column = UUID.test(input.packageId) ? "id" : "slug";
    const { data, error } = await sb.from("packages").select("*").eq(column, input.packageId).maybeSingle();
    if (error) throw error;
    pkg = (data as PackageRow | null) ?? null;
    if (!pkg) throw badRequest("Package not found", "invalid_package");
  }

  const codeSet = new Set<string>([...(pkg?.service_codes || []), ...requestedCodes]);
  const orderedCodes = [...servicesMap.values()].map((s) => s.code).filter((c) => codeSet.has(c));
  if (!orderedCodes.length) throw badRequest("Select a package or at least one service", "no_tests");

  const hasQuoteRequired = orderedCodes.some((c) => servicesMap.get(c)?.pricing_mode === "quote_required");
  const extras = orderedCodes.filter((c) => !pkg?.service_codes.includes(c));
  const catalogAmount = (pkg?.price || 0) + extras.reduce((sum, c) => sum + (servicesMap.get(c)?.price ?? 0), 0);
  const amount = typeof input.quotedAmount === "number" ? Math.round(input.quotedAmount) : catalogAmount;
  if (hasQuoteRequired && amount <= 0 && input.quotedAmount === undefined) {
    throw badRequest("Provide a quotedAmount for quote-on-Rx nursing services", "quote_required");
  }

  // Optional direct assignment
  let nurse = null;
  let doctor = null;
  if (input.nurseId || input.doctorId) {
    if (!input.nurseId || !input.doctorId) throw badRequest("Select both a nurse and a doctor to assign immediately", "validation_error");
    [nurse, doctor] = await Promise.all([findActiveStaff(input.nurseId, "nurse"), findActiveStaff(input.doctorId, "doctor")]);
    if (!nurse) throw badRequest("Select an active nurse", "invalid_nurse");
    if (!doctor) throw badRequest("Select an active doctor", "invalid_doctor");
    const conflicts = await checkStaffSlotConflict({
      bookingId: "00000000-0000-0000-0000-000000000000",
      scheduledDate: input.scheduledDate,
      slot: input.slot,
      nurseId: nurse.id,
      doctorId: doctor.id,
    });
    if (conflicts.length && !input.forceOverride) {
      throw conflict("Selected staff have a slot conflict", "slot_conflict", { conflicts });
    }
  }

  const zoneCheck = await checkServiceability({
    pincode: input.address.pincode,
    area: input.address.area,
    locality: input.address.area,
    lat: input.address.lat,
    lng: input.address.lng,
  });

  const patientId = await upsertPatientForBooking(customer.id, input.patient, customer.phone);
  const coords =
    typeof input.address.lat === "number" && typeof input.address.lng === "number"
      ? { lat: input.address.lat, lng: input.address.lng }
      : areaCentroid(input.address.area);

  const now = new Date();
  const paymentMode: PaymentMode = input.paymentMode ?? "pay_at_visit";
  const initialStatus = nurse && doctor ? "assigned" : "confirmed";
  const payment = input.markPaid
    ? {
        status: "paid" as const,
        method: input.paymentMethod ?? "upi",
        mode: paymentMode,
        txnId: `NVOPS${now.getTime().toString(36).toUpperCase()}`,
        paidAt: now.toISOString(),
        collectedBy: input.actor.name || "Nivar Ops",
      }
    : { status: "pending" as const, method: input.paymentMethod ?? "cash", mode: paymentMode };

  const timeline = [
    { status: "confirmed", at: now.toISOString(), by: input.actor.name || "Nivar Ops", note: input.leadId ? "Booking created from callback request" : "Booking created by Nivar Ops" },
    ...(nurse && doctor
      ? [{ status: "assigned", at: now.toISOString(), by: input.actor.name || "Nivar Ops", note: `${nurse.name} assigned as your nurse, ${doctor.name} as your doctor` }]
      : []),
  ];

  const { data: created, error } = await sb
    .from("bookings")
    .insert({
      customer_id: customer.id,
      patient_id: patientId,
      zone_id: zoneCheck.zone && UUID.test(zoneCheck.zone.id) ? zoneCheck.zone.id : null,
      patient: input.patient,
      address: {
        id: crypto.randomUUID(),
        label: input.address.label || "Home",
        line1: input.address.line1,
        area: input.address.area || "",
        landmark: input.address.landmark,
        city: input.address.city || "Bengaluru",
        pincode: input.address.pincode || "",
        ...coords,
      },
      package_id: pkg?.id ?? null,
      service_codes: orderedCodes,
      scheduled_date: input.scheduledDate,
      slot: input.slot,
      amount,
      payment_mode: paymentMode,
      payment,
      status: initialStatus,
      nurse_id: nurse?.id ?? null,
      doctor_id: doctor?.id ?? null,
      prescription_file_id: input.prescriptionFileId ?? null,
      notes: input.notes ?? "",
      sla_assign_due_at: initialStatus === "confirmed" ? new Date(now.getTime() + 15 * 60_000).toISOString() : null,
      timeline,
    })
    .select(BOOKING_SELECT)
    .single();
  if (error) throw error;

  const booking = bookingToApi(created as unknown as BookingRow);

  if (input.prescriptionFileId) {
    await storageAdapter.attachToBooking(input.prescriptionFileId, booking.id);
  }

  await emitBookingUpdated(booking);
  await Promise.all([
    writeAuditLog({
      actorId: input.actor.id,
      actorRole: "admin",
      action: input.leadId ? "LEAD_CONVERTED_TO_BOOKING" : "ADMIN_BOOKING_CREATED",
      resourceType: "booking",
      resourceId: booking.id,
      metadata: { code: booking.code, leadId: input.leadId ?? null, amount, paymentMode },
    }),
    nurse && doctor
      ? notifyUsers([nurse.id, doctor.id], {
          title: "New visit assigned",
          body: `${booking.code} · ${booking.patient.name} · ${scheduleLabel(booking.scheduledDate, booking.slot)}`,
          bookingId: booking.id,
        })
      : Promise.resolve(),
  ]);

  return booking;
}
