import type { CampFreeCbcMode, CampPublicDto, CampPublicMetadata } from "@/lib/camp-types";
import { errorResponse, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";

interface PublicCampSummaryViewRow {
  id: string;
  slug: string;
  booking_code_prefix: string;
  title: string;
  subtitle: string;
  mission_statement: string;
  venue: string;
  camp_date: string;
  date_tbd: boolean;
  start_time: string;
  end_time: string;
  slot_interval_minutes: number;
  default_slot_capacity: number;
  free_cbc_quota: number;
  free_cbc_claimed_count: number;
  free_cbc_remaining: number;
  free_cbc_mode?: CampFreeCbcMode | null;
  one_free_cbc_per_phone: boolean;
  allow_multi_family_members: boolean;
  pre_test_consult_enabled: boolean;
  pre_test_consult_label: string;
  pricing_status: CampPublicDto["pricingStatus"];
  pricing_banner_note: string;
  status: CampPublicDto["status"];
  is_featured_pilot: boolean;
  public_metadata: CampPublicMetadata | null;
  society_id: string;
  society_slug: string;
  society_code: string;
  society_name: string;
  society_locality: string;
  society_city: string;
  society_pincode: string;
  society_towers: string[] | null;
  total_slots: number;
  available_slots: number;
}

/**
 * GET /api/camp
 * Public list of active society health camps (strictly public fields from `v_camp_public_summary`).
 */
export async function GET() {
  try {
    const { data, error } = await supabaseAdmin()
      .from("v_camp_public_summary")
      .select("*")
      .in("status", ["open", "live", "paused"])
      .order("is_featured_pilot", { ascending: false })
      .order("camp_date", { ascending: true });

    if (error) throw error;

    const camps: CampPublicDto[] = ((data ?? []) as unknown as PublicCampSummaryViewRow[]).map((row) => ({
      id: row.id,
      slug: row.slug,
      bookingCodePrefix: row.booking_code_prefix,
      title: row.title,
      subtitle: row.subtitle,
      missionStatement: row.mission_statement,
      venue: row.venue,
      campDate: row.camp_date,
      dateTbd: row.date_tbd,
      startTime: row.start_time,
      endTime: row.end_time,
      slotIntervalMinutes: row.slot_interval_minutes,
      defaultSlotCapacity: row.default_slot_capacity,
      freeCbcQuota: row.free_cbc_quota,
      freeCbcClaimedCount: row.free_cbc_claimed_count,
      freeCbcRemaining: row.free_cbc_remaining,
      freeCbcMode: row.free_cbc_mode === "unlimited" ? "unlimited" : "capped_fcfs",
      oneFreeCbcPerPhone: row.one_free_cbc_per_phone,
      allowMultiFamilyMembers: row.allow_multi_family_members,
      preTestConsultEnabled: row.pre_test_consult_enabled,
      preTestConsultLabel: row.pre_test_consult_label,
      pricingStatus: row.pricing_status,
      pricingBannerNote: row.pricing_banner_note,
      status: row.status,
      isFeaturedPilot: row.is_featured_pilot,
      publicMetadata: row.public_metadata ?? {},
      society: {
        id: row.society_id,
        slug: row.society_slug,
        code: row.society_code,
        name: row.society_name,
        locality: row.society_locality,
        city: row.society_city,
        pincode: row.society_pincode,
        towers: Array.isArray(row.society_towers) ? row.society_towers : [],
      },
      totalSlots: row.total_slots,
      availableSlots: row.available_slots,
    }));

    return json({ camps });
  } catch (err) {
    return errorResponse(err);
  }
}
