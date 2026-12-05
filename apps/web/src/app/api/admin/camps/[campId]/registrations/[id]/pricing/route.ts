import { after } from "next/server";
import { z } from "zod";
import { isCampReceiptAvailable } from "@/lib/receipt-pdf";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import { issueCampPaymentReceipt } from "@/server/camp-receipt";
import {
  mapCampRpcError,
  toAdminLabSampleDto,
  toAdminRegistrationDto,
  type CampConsultationRow,
  type CampLabSampleRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampReportRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
  type CampVitalsRow,
} from "@/server/camp-service";
import { badRequest, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pricingOverrideSchema = z.object({
  clearOverride: z.boolean().optional().default(false),
  overrideTotalAmount: z.coerce.number().int().min(0).max(500000).nullable().optional(),
  itemOverrides: z
    .array(
      z.object({
        itemId: z.string().uuid().optional(),
        catalogItemId: z.string().uuid().optional(),
        customUnitPrice: z.coerce.number().int().min(0).max(200000).nullable(),
      }),
    )
    .max(40)
    .optional(),
  reason: z.string().trim().max(300).optional().default(""),
  payment: z
    .object({
      method: z.enum(["upi", "bank_transfer", "cash", "card", "netbanking"]).optional(),
      paidAmount: z.coerce.number().int().min(0).max(500000).optional(),
      paymentReference: z.string().trim().max(100).optional(),
      bankReferenceUtr: z.string().trim().max(100).optional(),
      paymentPayerName: z.string().trim().max(120).optional(),
      paymentNotes: z.string().trim().max(400).optional(),
      bankReceivedVerified: z.boolean().optional(),
      waived: z.boolean().optional(),
    })
    .optional(),
});

/**
 * PATCH /api/admin/camps/[campId]/registrations/[id]/pricing (ADMIN ONLY)
 * Allows an admin to apply a per-user custom final total OR per-item price override
 * (or reset back to catalog prices) even after booking, with a required reason and
 * immutable `CAMP_PRICE_OVERRIDDEN` audit trail.
 */
export const PATCH = withAuth<{ campId: string; id: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId) || !UUID_RE.test(params.id)) {
      throw notFound("Camp registration not found");
    }

    const body = await parseBody(req, pricingOverrideSchema);
    const sb = supabaseAdmin();

    const [{ data: campData }, { data: beforeRegData }] = await Promise.all([
      sb.from("camps").select("*").eq("id", params.campId).maybeSingle(),
      sb
        .from("camp_registrations")
        .select("*")
        .eq("id", params.id)
        .eq("camp_id", params.campId)
        .maybeSingle(),
    ]);
    if (!campData || !beforeRegData) throw notFound("Camp registration not found");

    const camp = campData as CampRow;
    const beforeReg = beforeRegData as CampRegistrationRow;

    const hasTotal = body.overrideTotalAmount !== undefined && body.overrideTotalAmount !== null;
    const hasItems = Array.isArray(body.itemOverrides) && body.itemOverrides.length > 0;
    const hasPricingMutation = body.clearOverride || hasTotal || hasItems;
    const hasPaymentMutation = Boolean(body.payment);

    if (!hasPricingMutation && !hasPaymentMutation) {
      throw badRequest(
        "Provide a custom total amount, line-item price overrides, clearOverride: true, or desk payment details.",
        "invalid_price_override",
      );
    }

    if (hasPricingMutation && !body.clearOverride && !body.reason.trim()) {
      throw badRequest("Enter a short reason for this custom price adjustment.", "reason_required");
    }

    let rpcRes: unknown = null;
    if (hasPricingMutation) {
      const { data, error: rpcErr } = await sb.rpc("override_camp_registration_price", {
        p_registration_id: beforeReg.id,
        p_override_total_amount: body.clearOverride ? null : (body.overrideTotalAmount ?? null),
        p_item_overrides: body.clearOverride ? null : (hasItems ? body.itemOverrides : null),
        p_reason: body.clearOverride ? "" : body.reason.trim(),
        p_actor_id: user.id,
      });
      if (rpcErr) {
        const mapped = mapCampRpcError(rpcErr);
        if (mapped) throw mapped;
        throw rpcErr;
      }
      rpcRes = data;
    }

    // The desk's "Confirmed received in Nivar Bank" box approves a payment too: same receipt rule as the
    // Payments tab (paid in full + bank-confirmed, sent once; issueCampPaymentReceipt dedupes).
    const receiptReadyBefore = isCampReceiptAvailable({
      paymentStatus: beforeReg.payment_status,
      paidAmount: beforeReg.paid_amount,
      bankReceivedVerified: beforeReg.bank_received_verified,
    });

    if (body.payment) {
      const { data: latestForPay } = await sb
        .from("camp_registrations")
        .select("total_amount, paid_amount, paid_at, version")
        .eq("id", beforeReg.id)
        .single();
      const latestTotal = Number((latestForPay as { total_amount?: number } | null)?.total_amount ?? beforeReg.total_amount);
      const nowIso = new Date().toISOString();
      const payPatch: Record<string, unknown> = {
        payment_collected_by: user.id,
        version: Number((latestForPay as { version?: number } | null)?.version ?? beforeReg.version) + 1,
      };
      if (body.payment.waived) {
        payPatch.payment_status = "waived";
        payPatch.paid_at = nowIso;
      } else if (body.payment.paidAmount !== undefined) {
        const paid = Math.max(body.payment.paidAmount, 0);
        payPatch.paid_amount = paid;
        payPatch.payment_status =
          latestTotal === 0 ? "not_required" : paid >= latestTotal ? "paid" : paid > 0 ? "partial" : "pending";
        if (body.payment.method) payPatch.payment_method = body.payment.method;
        payPatch.paid_at = paid > 0 ? nowIso : (latestForPay as { paid_at?: string | null } | null)?.paid_at ?? null;
      } else if (body.payment.method) {
        payPatch.payment_method = body.payment.method;
      }

      const utrVal = (body.payment.bankReferenceUtr ?? body.payment.paymentReference)?.trim();
      if (utrVal !== undefined) {
        payPatch.bank_reference_utr = utrVal || null;
        payPatch.payment_reference = utrVal || null;
      }
      if (body.payment.paymentPayerName !== undefined) {
        payPatch.payment_payer_name = body.payment.paymentPayerName.trim() || null;
      }
      if (body.payment.paymentNotes !== undefined) {
        payPatch.payment_notes = body.payment.paymentNotes.trim();
      }
      if (body.payment.bankReceivedVerified !== undefined) {
        payPatch.bank_received_verified = body.payment.bankReceivedVerified;
        payPatch.bank_verified_at = body.payment.bankReceivedVerified ? nowIso : null;
        payPatch.bank_verified_by = body.payment.bankReceivedVerified ? user.id : null;
      }

      const { error: payErr } = await sb.from("camp_registrations").update(payPatch).eq("id", beforeReg.id);
      if (payErr) throw payErr;
    }

    const [
      { data: updatedRegData },
      { data: societyData },
      { data: slotData },
      { data: itemRows },
      { data: vitalsData },
      { data: consultData },
      { data: reportData },
      { data: sampleData },
    ] = await Promise.all([
      sb.from("camp_registrations").select("*").eq("id", beforeReg.id).single(),
      sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
      beforeReg.booked_slot_id
        ? sb.from("camp_slots").select("*").eq("id", beforeReg.booked_slot_id).maybeSingle()
        : Promise.resolve({ data: null }),
      sb.from("camp_registration_items").select("*").eq("registration_id", beforeReg.id).order("created_at", { ascending: true }),
      sb.from("camp_vitals").select("*").eq("registration_id", beforeReg.id).maybeSingle(),
      sb.from("camp_consultations").select("*").eq("registration_id", beforeReg.id).maybeSingle(),
      sb.from("camp_reports").select("*").eq("registration_id", beforeReg.id).eq("is_latest", true).maybeSingle(),
      sb.from("camp_lab_samples").select("*").eq("registration_id", beforeReg.id).maybeSingle(),
    ]);

    const updatedReg = updatedRegData as CampRegistrationRow;
    const society = societyData as CampSocietyRow;
    const sampleRow = (sampleData as CampLabSampleRow | null) ?? null;

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: hasPricingMutation
        ? "CAMP_PRICE_OVERRIDDEN"
        : body.payment?.bankReceivedVerified !== undefined
          ? "CAMP_PAYMENT_BANK_VERIFIED"
          : "CAMP_PAYMENT_CAPTURED",
      resourceType: "camp_registration",
      resourceId: updatedReg.id,
      metadata: {
        campId: camp.id,
        bookingCode: updatedReg.booking_code,
        cleared: body.clearOverride,
        beforeTotalAmount: beforeReg.total_amount,
        afterTotalAmount: updatedReg.total_amount,
        originalTotalAmount: updatedReg.original_total_amount ?? updatedReg.initial_amount + updatedReg.addon_amount,
        overrideTotalAmount: body.clearOverride ? null : (body.overrideTotalAmount ?? null),
        itemOverridesCount: hasItems ? body.itemOverrides?.length : 0,
        paidAmount: updatedReg.paid_amount,
        paymentStatus: updatedReg.payment_status,
        paymentMethod: updatedReg.payment_method,
        bankReceivedVerified: Boolean(updatedReg.bank_received_verified),
        bankReferenceUtr: updatedReg.bank_reference_utr ?? null,
        reason: hasPricingMutation
          ? body.clearOverride
            ? "Reset to catalog price"
            : body.reason.trim()
          : "Desk payment / bank reconciliation updated",
      },
    });

    void emitCampUpdated({
      campId: camp.id,
      registrationId: updatedReg.id,
      bookingCode: updatedReg.booking_code,
      status: updatedReg.status,
      accountUserId: updatedReg.account_user_id,
      reason: "price_overridden",
    });

    const registrationDto = toAdminRegistrationDto(updatedReg, {
      camp,
      societyName: society.name,
      slot: (slotData as CampSlotRow | null) ?? null,
      items: (itemRows ?? []) as CampRegistrationItemRow[],
      vitals: (vitalsData as CampVitalsRow | null) ?? null,
      consultation: (consultData as CampConsultationRow | null) ?? null,
      latestReport: (reportData as CampReportRow | null) ?? null,
      labSample: sampleRow ? toAdminLabSampleDto(sampleRow, null) : null,
    });

    if (!receiptReadyBefore && isCampReceiptAvailable(registrationDto)) {
      after(async () => {
        await issueCampPaymentReceipt({ registration: registrationDto, actorId: user.id, actorRole: user.role });
      });
    }

    return json({
      registration: registrationDto,
      pricing: rpcRes,
    });
  },
  { roles: ["admin"] },
);
