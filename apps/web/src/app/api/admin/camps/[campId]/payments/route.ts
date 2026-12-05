import { NextResponse, after } from "next/server";
import { z } from "zod";
import {
  CAMP_PAYMENT_METHOD_LABELS,
  type AdminCampRegistrationDto,
  type CampPaymentMethod,
  type CampPaymentReconciliationSummaryDto,
} from "@/lib/camp-types";
import { isCampReceiptAvailable } from "@/lib/receipt-pdf";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { emitCampUpdated } from "@/server/camp-notifications";
import { hasCampReceiptBeenIssued, issueCampPaymentReceipt } from "@/server/camp-receipt";
import {
  toAdminRegistrationDto,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampRow,
  type CampSlotRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { conflict, json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patchPaymentSchema = z.object({
  registrationId: z.string().uuid(),
  action: z.enum(["verify_bank", "unverify_bank", "record_payment"]),
  paymentMethod: z.enum(["upi", "bank_transfer", "cash", "card", "netbanking"]).optional(),
  paidAmount: z.coerce.number().int().min(0).max(500000).optional(),
  bankReferenceUtr: z.string().trim().max(100).optional(),
  paymentPayerName: z.string().trim().max(120).optional(),
  paymentNotes: z.string().trim().max(400).optional(),
  markBankVerified: z.boolean().optional(),
  waived: z.boolean().optional(),
});

function csvCell(val: unknown): string {
  let s = val == null ? "" : String(val);
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

async function loadPaymentsLedger(campId: string) {
  const sb = supabaseAdmin();
  const { data: campData, error: cErr } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
  if (cErr) throw cErr;
  if (!campData) throw notFound("Camp not found");
  const camp = campData as CampRow;

  const [{ data: societyData }, { data: regRows }, { data: slotRows }] = await Promise.all([
    sb.from("camp_societies").select("*").eq("id", camp.society_id).single(),
    sb
      .from("camp_registrations")
      .select("*")
      .eq("camp_id", campId)
      .not("status", "in", "(cancelled,no_show)")
      .order("created_at", { ascending: false })
      .limit(500),
    sb.from("camp_slots").select("*").eq("camp_id", campId),
  ]);

  const society = societyData as CampSocietyRow;
  const regs = (regRows ?? []) as CampRegistrationRow[];
  const slotById = new Map(((slotRows ?? []) as CampSlotRow[]).map((s) => [s.id, s]));

  const regIds = regs.map((r) => r.id);
  const itemsByReg = new Map<string, CampRegistrationItemRow[]>();
  if (regIds.length > 0) {
    const { data: itemRows } = await sb
      .from("camp_registration_items")
      .select("*")
      .in("registration_id", regIds)
      .order("created_at", { ascending: true });
    for (const item of (itemRows ?? []) as Array<CampRegistrationItemRow & { registration_id: string }>) {
      const list = itemsByReg.get(item.registration_id) ?? [];
      list.push(item);
      itemsByReg.set(item.registration_id, list);
    }
  }

  const dtos: AdminCampRegistrationDto[] = regs.map((r) =>
    toAdminRegistrationDto(r, {
      camp,
      societyName: society.name,
      slot: r.booked_slot_id ? (slotById.get(r.booked_slot_id) ?? null) : null,
      items: itemsByReg.get(r.id) ?? [],
      vitals: null,
      consultation: null,
      latestReport: null,
      labSample: null,
    }),
  );

  // Only billable / paid / waived / overridden registrations belong in the financial summary
  const summary: CampPaymentReconciliationSummaryDto = {
    totalBilled: 0,
    totalCollected: 0,
    bankVerifiedAmount: 0,
    bankVerifiedCount: 0,
    paidAwaitingBankAmount: 0,
    paidAwaitingBankCount: 0,
    unpaidAmount: 0,
    unpaidCount: 0,
    waivedCount: 0,
    byMethod: {
      upi: { count: 0, amount: 0, verifiedAmount: 0 },
      bank_transfer: { count: 0, amount: 0, verifiedAmount: 0 },
      cash: { count: 0, amount: 0, verifiedAmount: 0 },
      card: { count: 0, amount: 0, verifiedAmount: 0 },
      netbanking: { count: 0, amount: 0, verifiedAmount: 0 },
    },
  };

  for (const r of dtos) {
    if (r.paymentStatus === "waived") {
      summary.waivedCount += 1;
      continue;
    }
    summary.totalBilled += r.totalAmount;
    summary.totalCollected += r.paidAmount;
    if (r.balanceDue > 0) {
      summary.unpaidAmount += r.balanceDue;
      summary.unpaidCount += 1;
    }
    if (r.paidAmount > 0) {
      if (r.bankReceivedVerified) {
        summary.bankVerifiedAmount += r.paidAmount;
        summary.bankVerifiedCount += 1;
      } else {
        summary.paidAwaitingBankAmount += r.paidAmount;
        summary.paidAwaitingBankCount += 1;
      }
      const method: CampPaymentMethod = r.paymentMethod ?? "upi";
      const bucket = summary.byMethod[method];
      if (bucket) {
        bucket.count += 1;
        bucket.amount += r.paidAmount;
        if (r.bankReceivedVerified) bucket.verifiedAmount += r.paidAmount;
      }
    }
  }

  return { camp, society, summary, registrations: dtos };
}

/**
 * GET /api/admin/camps/[campId]/payments (ADMIN ONLY)
 * Returns live Bank Payment Reconciliation summary + filterable ledger rows, or CSV export (`?format=csv`).
 */
export const GET = withAuth<{ campId: string }>(
  async (req, { params }) => {
    if (!UUID_RE.test(params.campId)) throw notFound("Camp not found");
    const url = new URL(req.url);
    const statusFilter = (url.searchParams.get("status") || "all").toLowerCase();
    const methodFilter = (url.searchParams.get("method") || "all").toLowerCase();
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const format = (url.searchParams.get("format") || "json").toLowerCase();

    const { camp, summary, registrations } = await loadPaymentsLedger(params.campId);

    // Default ledger includes all residents with paid/billed/waived/custom-price activity (or matching search)
    let rows = registrations.filter(
      (r) =>
        r.totalAmount > 0 ||
        r.paidAmount > 0 ||
        r.paymentStatus === "waived" ||
        r.priceOverrideAmount !== null ||
        Boolean(q),
    );

    if (statusFilter === "unpaid") {
      rows = rows.filter((r) => r.balanceDue > 0 && r.paymentStatus !== "waived");
    } else if (statusFilter === "unverified") {
      rows = rows.filter((r) => r.paidAmount > 0 && !r.bankReceivedVerified);
    } else if (statusFilter === "verified") {
      rows = rows.filter((r) => r.paidAmount > 0 && r.bankReceivedVerified);
    } else if (statusFilter === "waived") {
      rows = rows.filter((r) => r.paymentStatus === "waived");
    }

    if (methodFilter !== "all") {
      rows = rows.filter((r) => r.paymentMethod === methodFilter);
    }

    if (q) {
      rows = rows.filter((r) => {
        const hay = [
          r.bookingCode,
          r.customerCode,
          r.patientName,
          r.phone,
          r.towerBlock,
          r.flatNumber,
          r.bankReferenceUtr ?? "",
          r.paymentPayerName ?? "",
          r.paymentNotes,
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      });
    }

    if (format === "csv") {
      const headers = [
        "Booking ID",
        "Customer ID",
        "Resident Name",
        "Phone",
        "Tower / Flat",
        "Tests & Packages",
        "Original (INR)",
        "Custom Override (INR)",
        "Final Payable (INR)",
        "Paid (INR)",
        "Balance Due (INR)",
        "Payment Status",
        "Payment Method",
        "Bank Received Verified",
        "Bank Verified At",
        "UTR / Bank Ref",
        "Payer Name",
        "Payment Notes",
        "Paid At",
      ];
      const lines = [headers.map(csvCell).join(",")];
      for (const r of rows) {
        const paidItems = r.items
          .filter((i) => i.itemType !== "free_vital")
          .map((i) => i.name)
          .join(" | ");
        lines.push(
          [
            r.bookingCode,
            r.customerCode,
            r.patientName,
            `+91 ${r.phone}`,
            [r.towerBlock, r.flatNumber].filter(Boolean).join(" "),
            paidItems || "Free Vitals Only",
            r.originalTotalAmount,
            r.priceOverrideAmount ?? "",
            r.totalAmount,
            r.paidAmount,
            r.balanceDue,
            r.paymentStatus,
            r.paymentMethod ? CAMP_PAYMENT_METHOD_LABELS[r.paymentMethod] : "",
            r.bankReceivedVerified ? "YES" : "NO",
            r.bankVerifiedAt ?? "",
            r.bankReferenceUtr ?? "",
            r.paymentPayerName ?? "",
            r.paymentNotes,
            r.paidAt ?? "",
          ]
            .map(csvCell)
            .join(","),
        );
      }
      const filename = `Nivar-Bank-Reconciliation-${camp.slug}-${camp.camp_date}.csv`;
      return new NextResponse(lines.join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    return json({
      summary,
      rows,
      totalRows: rows.length,
    });
  },
  { roles: ["admin"] },
);

/**
 * PATCH /api/admin/camps/[campId]/payments (ADMIN ONLY)
 * Fast 1-click bank reconciliation (`verify_bank` / `unverify_bank`) and payment recording (`record_payment`).
 *
 * Payment receipt: "Confirm in Bank ✓" (`verify_bank`, or `record_payment` with the bank-confirmed box ticked)
 * is the admin approving the collected payment. When a request moves the registration into
 * "paid in full + bank-confirmed", the resident gets one receipt (email + in-app notification) after the response.
 * Re-verifying, unverify → verify and note edits never resend: `issueCampPaymentReceipt` dedupes per registration.
 */
export const PATCH = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    if (!UUID_RE.test(params.campId)) throw notFound("Camp not found");
    const body = await parseBody(req, patchPaymentSchema);
    const sb = supabaseAdmin();

    const { data: regData } = await sb
      .from("camp_registrations")
      .select("*")
      .eq("id", body.registrationId)
      .eq("camp_id", params.campId)
      .maybeSingle();
    if (!regData) throw notFound("Camp registration not found");

    const reg = regData as CampRegistrationRow;
    if (reg.status === "cancelled" || reg.status === "no_show") {
      throw conflict("Cannot reconcile payments on a cancelled or no-show registration.", "invalid_state");
    }

    const receiptReadyBefore = isCampReceiptAvailable({
      paymentStatus: reg.payment_status,
      paidAmount: reg.paid_amount,
      bankReceivedVerified: reg.bank_received_verified,
    });

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      version: (reg.version ?? 1) + 1,
    };

    if (body.action === "verify_bank") {
      if (reg.paid_amount <= 0 && reg.total_amount > 0) {
        // Convenience: verifying bank receipt on an unpaid booking also marks full amount paid
        patch.paid_amount = reg.total_amount;
        patch.payment_status = "paid";
        patch.payment_method = body.paymentMethod ?? reg.payment_method ?? "upi";
        patch.paid_at = reg.paid_at ?? nowIso;
        patch.payment_collected_by = reg.payment_collected_by ?? user.id;
      } else if (body.paymentMethod) {
        patch.payment_method = body.paymentMethod;
      }
      patch.bank_received_verified = true;
      patch.bank_verified_at = nowIso;
      patch.bank_verified_by = user.id;
      if (body.bankReferenceUtr !== undefined) {
        patch.bank_reference_utr = body.bankReferenceUtr.trim() || null;
        patch.payment_reference = body.bankReferenceUtr.trim() || null;
      }
      if (body.paymentPayerName !== undefined) {
        patch.payment_payer_name = body.paymentPayerName.trim() || null;
      }
      if (body.paymentNotes !== undefined) {
        patch.payment_notes = body.paymentNotes.trim();
      }
    } else if (body.action === "unverify_bank") {
      patch.bank_received_verified = false;
      patch.bank_verified_at = null;
      patch.bank_verified_by = null;
      if (body.paymentNotes !== undefined) {
        patch.payment_notes = body.paymentNotes.trim();
      }
    } else {
      // action === "record_payment"
      patch.payment_collected_by = user.id;
      if (body.waived) {
        patch.payment_status = "waived";
        patch.paid_at = nowIso;
        patch.bank_received_verified = false;
        patch.bank_verified_at = null;
        patch.bank_verified_by = null;
      } else {
        const paid = Math.max(body.paidAmount ?? reg.total_amount, 0);
        patch.paid_amount = paid;
        patch.payment_status =
          reg.total_amount === 0
            ? "not_required"
            : paid >= reg.total_amount
              ? "paid"
              : paid > 0
                ? "partial"
                : "pending";
        patch.payment_method = body.paymentMethod ?? reg.payment_method ?? "upi";
        patch.paid_at = paid > 0 ? nowIso : null;
        if (body.markBankVerified !== undefined) {
          patch.bank_received_verified = body.markBankVerified;
          patch.bank_verified_at = body.markBankVerified ? nowIso : null;
          patch.bank_verified_by = body.markBankVerified ? user.id : null;
        }
      }
      if (body.bankReferenceUtr !== undefined) {
        patch.bank_reference_utr = body.bankReferenceUtr.trim() || null;
        patch.payment_reference = body.bankReferenceUtr.trim() || null;
      }
      if (body.paymentPayerName !== undefined) {
        patch.payment_payer_name = body.paymentPayerName.trim() || null;
      }
      if (body.paymentNotes !== undefined) {
        patch.payment_notes = body.paymentNotes.trim();
      }
    }

    // Optimistic version check: two admins approving the same payment at once cannot both see the
    // "not yet approved -> approved" transition (and so cannot both trigger a receipt).
    const { data: updRows, error: updErr } = await sb
      .from("camp_registrations")
      .update(patch)
      .eq("id", reg.id)
      .eq("camp_id", params.campId)
      .eq("version", reg.version ?? 1)
      .select("id");
    if (updErr) throw updErr;
    if (!updRows || updRows.length === 0) {
      throw conflict("This payment was just updated by someone else. Refresh and try again.", "version_conflict");
    }

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action:
        body.action === "verify_bank" || body.action === "unverify_bank"
          ? "CAMP_PAYMENT_BANK_VERIFIED"
          : "CAMP_PAYMENT_CAPTURED",
      resourceType: "camp_registration",
      resourceId: reg.id,
      metadata: {
        campId: params.campId,
        bookingCode: reg.booking_code,
        action: body.action,
        paymentMethod: patch.payment_method ?? reg.payment_method,
        paidAmount: patch.paid_amount ?? reg.paid_amount,
        bankReceivedVerified: patch.bank_received_verified ?? reg.bank_received_verified,
        bankReferenceUtr: patch.bank_reference_utr ?? reg.bank_reference_utr ?? null,
      },
    });

    void emitCampUpdated({
      campId: params.campId,
      registrationId: reg.id,
      bookingCode: reg.booking_code,
      status: reg.status,
      accountUserId: reg.account_user_id,
      reason: "payment_reconciled",
    });

    const ledger = await loadPaymentsLedger(params.campId);
    const updatedRow = ledger.registrations.find((r) => r.id === reg.id) ?? null;

    // Receipt only on the transition into "approved"; the issuer re-checks dedupe before sending.
    let receipt: "sending" | "already_sent" | "no_contact" | null = null;
    if (updatedRow && !receiptReadyBefore && isCampReceiptAvailable(updatedRow)) {
      if (await hasCampReceiptBeenIssued(updatedRow.id)) {
        receipt = "already_sent";
      } else if (!updatedRow.email && !updatedRow.accountUserId) {
        receipt = "no_contact";
      } else {
        receipt = "sending";
        const registration = updatedRow;
        after(async () => {
          await issueCampPaymentReceipt({ registration, actorId: user.id, actorRole: user.role });
        });
      }
    }

    return json({
      registration: updatedRow,
      summary: ledger.summary,
      receipt,
    });
  },
  { roles: ["admin"] },
);
