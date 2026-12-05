import type { AdminWhatsAppMessageDto, CampRegistrationStatus } from "@/lib/camp-types";
import { CAMP_STATUS_LABELS } from "@/lib/camp-types";
import { withAuth } from "@/server/auth";
import { badRequest, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { checkWhatsApp24hWindow, isWhatsAppSandboxMode, normalizePhone10 } from "@/server/whatsapp";

interface RawWhatsAppRow {
  id: string;
  direction: "inbound" | "outbound";
  wa_message_id: string | null;
  phone: string;
  message_type?: string | null;
  template_name: string | null;
  body_text?: string | null;
  body_preview: string;
  provider?: string | null;
  status: string;
  media_filename?: string | null;
  media_mime_type?: string | null;
  sent_by_admin_id?: string | null;
  read_by_admin_at?: string | null;
  camp_id?: string | null;
  camp_registration_id?: string | null;
  created_at: string;
}

const VALID_MSG_TYPES = new Set([
  "text",
  "template",
  "document",
  "image",
  "interactive",
  "button",
  "system",
  "audio",
  "video",
  "location",
  "unknown",
]);

function mapMessage(row: RawWhatsAppRow): AdminWhatsAppMessageDto {
  const rawType = (row.message_type || (row.template_name ? "template" : "text")).toLowerCase();
  const messageType = (
    VALID_MSG_TYPES.has(rawType) ? rawType : "text"
  ) as AdminWhatsAppMessageDto["messageType"];

  return {
    id: row.id,
    direction: row.direction,
    waMessageId: row.wa_message_id,
    phone: row.phone,
    messageType,
    templateName: row.template_name,
    bodyText: (row.body_text && row.body_text.trim()) || row.body_preview || "",
    bodyPreview: row.body_preview || "",
    provider: row.provider || "meta_cloud",
    status: row.status,
    mediaFilename: row.media_filename ?? null,
    mediaMimeType: row.media_mime_type ?? null,
    sentByAdminId: row.sent_by_admin_id ?? null,
    readByAdminAt: row.read_by_admin_at ?? null,
    campId: row.camp_id ?? null,
    campRegistrationId: row.camp_registration_id ?? null,
    createdAt: row.created_at,
  };
}

/**
 * GET /api/admin/whatsapp/threads/[phone]
 * Returns chronological message history, 24h Meta reply window status, linked resident profile,
 * latest Society Camp registration (with slot, tests, payment & report state), and recent bookings/leads.
 */
export const GET = withAuth<{ phone: string }>(
  async (_req, { params }) => {
    const phone10 = normalizePhone10(decodeURIComponent(params.phone));
    if (!phone10) {
      throw badRequest("Enter a valid 10-digit Indian mobile number.", "invalid_phone");
    }

    const sb = supabaseAdmin();

    const [msgsRes, windowStatus, profileRes, campRegRes, leadsRes] = await Promise.all([
      sb
        .from("whatsapp_messages")
        .select("*")
        .eq("phone", phone10)
        .order("created_at", { ascending: true })
        .limit(200),
      checkWhatsApp24hWindow(phone10),
      sb
        .from("profiles")
        .select("id, name, phone, email, customer_code, whatsapp_opt_in")
        .eq("phone", phone10)
        .eq("role", "customer")
        .maybeSingle(),
      sb
        .from("camp_registrations")
        .select(
          "id, camp_id, booked_slot_id, booking_code, customer_code, patient_name, patient_age, patient_gender, phone, email, tower_block, flat_number, status, is_walk_in, wants_pre_test_doctor_consult, free_cbc_granted, total_amount, paid_amount, payment_status, payment_method, actual_checkin_at, blood_drawn_at, lab_dispatched_at, report_uploaded_at, report_viewed_at, whatsapp_opt_in, created_at",
        )
        .eq("phone", phone10)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      sb
        .from("leads")
        .select("id, name, lead_type, status, area, created_at")
        .eq("phone", phone10)
        .order("created_at", { ascending: false })
        .limit(3),
    ]);

    if (msgsRes.error) throw msgsRes.error;
    const rawMsgs = (msgsRes.data ?? []) as RawWhatsAppRow[];
    const messages = rawMsgs.map(mapMessage);

    // Resolve admin sender names for outbound replies
    const adminIds = [...new Set(messages.map((m) => m.sentByAdminId).filter((v): v is string => Boolean(v)))];
    const adminNames: Record<string, string> = {};
    if (adminIds.length > 0) {
      const { data: admins } = await sb.from("profiles").select("id, name").in("id", adminIds);
      for (const a of (admins ?? []) as Array<{ id: string; name: string }>) {
        adminNames[a.id] = a.name;
      }
    }

    const profileRow = profileRes.data as {
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      customer_code: string | null;
      whatsapp_opt_in: boolean | null;
    } | null;

    // Fetch recent home-visit bookings if profile exists
    let recentBookings: Array<{ id: string; code: string; status: string; scheduledDate: string; slot: string }> = [];
    if (profileRow?.id) {
      const { data: bRows } = await sb
        .from("bookings")
        .select("id, code, status, scheduled_date, slot")
        .eq("customer_id", profileRow.id)
        .order("created_at", { ascending: false })
        .limit(3);
      recentBookings = ((bRows ?? []) as Array<{
        id: string;
        code: string;
        status: string;
        scheduled_date: string;
        slot: string;
      }>).map((b) => ({
        id: b.id,
        code: b.code,
        status: b.status,
        scheduledDate: b.scheduled_date,
        slot: b.slot,
      }));
    }

    // Enrich latest camp registration with camp meta, slot label, selected items, and report flag
    let campRegistration: Record<string, unknown> | null = null;
    const regRow = campRegRes.data as {
      id: string;
      camp_id: string;
      booked_slot_id: string | null;
      booking_code: string;
      customer_code: string;
      patient_name: string;
      patient_age: number;
      patient_gender: string;
      phone: string;
      email: string | null;
      tower_block: string;
      flat_number: string;
      status: CampRegistrationStatus;
      is_walk_in: boolean;
      wants_pre_test_doctor_consult: boolean;
      free_cbc_granted: boolean;
      total_amount: number;
      paid_amount: number;
      payment_status: string;
      payment_method: string | null;
      actual_checkin_at: string | null;
      blood_drawn_at: string | null;
      lab_dispatched_at: string | null;
      report_uploaded_at: string | null;
      report_viewed_at: string | null;
      whatsapp_opt_in: boolean;
      created_at: string;
    } | null;

    if (regRow) {
      const [campRes, slotRes, itemsRes, reportRes] = await Promise.all([
        sb
          .from("camps")
          .select("id, slug, title, venue, camp_date, end_time, society:camp_societies(name)")
          .eq("id", regRow.camp_id)
          .maybeSingle(),
        regRow.booked_slot_id
          ? sb.from("camp_slots").select("id, label, slot_date, start_time, end_time").eq("id", regRow.booked_slot_id).maybeSingle()
          : Promise.resolve({ data: null }),
        sb
          .from("camp_registration_items")
          .select("id, item_code_snapshot, item_name_snapshot, item_type_snapshot, unit_price_snapshot, added_via")
          .eq("registration_id", regRow.id)
          .order("created_at", { ascending: true }),
        sb
          .from("camp_reports")
          .select("id, version, display_filename, uploaded_at")
          .eq("registration_id", regRow.id)
          .order("version", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const campData = campRes.data as {
        id: string;
        slug: string;
        title: string;
        venue: string;
        camp_date: string;
        end_time: string;
        society?: { name?: string } | Array<{ name?: string }> | null;
      } | null;
      const societyObj = Array.isArray(campData?.society) ? campData?.society[0] : campData?.society;
      const slotData = slotRes.data as { id: string; label: string; slot_date: string; start_time: string; end_time: string } | null;
      const itemRows = (itemsRes.data ?? []) as Array<{
        id: string;
        item_code_snapshot: string;
        item_name_snapshot: string;
        item_type_snapshot: string;
        unit_price_snapshot: number;
        added_via: string;
      }>;
      const reportData = reportRes.data as {
        id: string;
        version: number;
        display_filename: string;
        uploaded_at: string;
      } | null;

      campRegistration = {
        id: regRow.id,
        campId: regRow.camp_id,
        campSlug: campData?.slug ?? "salarpuria-sanctity",
        campTitle: campData?.title ?? "Salarpuria Sanctity Health Camp",
        societyName: societyObj?.name ?? "Salarpuria Sanctity",
        venue: campData?.venue ?? "",
        campDate: campData?.camp_date ?? "",
        campEndTime: campData?.end_time ?? "17:00:00",
        bookingCode: regRow.booking_code,
        customerCode: regRow.customer_code,
        patientName: regRow.patient_name,
        patientAge: regRow.patient_age,
        patientGender: regRow.patient_gender,
        email: regRow.email,
        towerBlock: regRow.tower_block,
        flatNumber: regRow.flat_number,
        status: regRow.status,
        statusLabel: CAMP_STATUS_LABELS[regRow.status] ?? regRow.status,
        isWalkIn: regRow.is_walk_in,
        wantsPreTestDoctorConsult: regRow.wants_pre_test_doctor_consult,
        freeCbcGranted: regRow.free_cbc_granted,
        totalAmount: regRow.total_amount,
        paidAmount: regRow.paid_amount,
        paymentStatus: regRow.payment_status,
        paymentMethod: regRow.payment_method,
        bookedSlotLabel: slotData?.label ?? null,
        actualCheckinAt: regRow.actual_checkin_at,
        bloodDrawnAt: regRow.blood_drawn_at,
        labDispatchedAt: regRow.lab_dispatched_at,
        reportUploadedAt: regRow.report_uploaded_at,
        reportViewedAt: regRow.report_viewed_at,
        whatsappOptIn: regRow.whatsapp_opt_in,
        items: itemRows.map((i) => ({
          id: i.id,
          code: i.item_code_snapshot,
          name: i.item_name_snapshot,
          itemType: i.item_type_snapshot,
          unitPrice: i.unit_price_snapshot,
          addedVia: i.added_via,
        })),
        latestReport: reportData
          ? {
              id: reportData.id,
              version: reportData.version,
              displayFilename: reportData.display_filename,
              uploadedAt: reportData.uploaded_at,
            }
          : null,
      };
    }

    const recentLeads = ((leadsRes.data ?? []) as Array<{
      id: string;
      name: string;
      lead_type: string;
      status: string;
      area: string;
      created_at: string;
    }>).map((l) => ({
      id: l.id,
      name: l.name,
      leadType: l.lead_type,
      status: l.status,
      area: l.area,
      createdAt: l.created_at,
    }));

    return json({
      phone: phone10,
      sandboxMode: isWhatsAppSandboxMode(),
      window: windowStatus,
      messages,
      adminNames,
      profile: profileRow
        ? {
            id: profileRow.id,
            name: profileRow.name,
            phone: profileRow.phone,
            email: profileRow.email,
            customerCode: profileRow.customer_code,
            whatsappOptIn: profileRow.whatsapp_opt_in !== false,
          }
        : null,
      campRegistration,
      recentBookings,
      recentLeads,
    });
  },
  { roles: ["admin"] },
);
