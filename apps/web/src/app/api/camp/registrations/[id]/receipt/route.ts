import {
  buildCampReceiptData,
  campReceiptFilename,
  generateCampReceiptPdf,
  isCampReceiptAvailable,
} from "@/lib/receipt-pdf";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { notFound } from "@/server/errors";
import { assertUserCanAccessCampRegistration, loadSinglePatientRegistration } from "@/app/api/camp/_lib";

/**
 * GET /api/camp/registrations/[id]/receipt
 * Payment receipt PDF for a Health Camp registration: the resident who owns it, or camp staff (admin / desk).
 * 404 until the payment is approved (paid in full and confirmed in Nivar's bank); waived / ₹0 passes have none.
 * Serves `Nivar-Receipt-<BOOKING_CODE>.pdf` with `private, no-store`; `?download=1` forces an attachment.
 */
export const GET = withAuth<{ id: string }>(async (req, { user, params }) => {
  const { row, dto } = await loadSinglePatientRegistration(params.id);
  assertUserCanAccessCampRegistration(user, row);

  if (!isCampReceiptAvailable(dto)) {
    throw notFound("Receipt not available yet");
  }

  const receipt = buildCampReceiptData({
    ...dto,
    bankVerifiedAt: row.bank_verified_at ?? null,
    bankReferenceUtr: row.bank_reference_utr ?? row.payment_reference ?? null,
    paymentPayerName: row.payment_payer_name ?? null,
  });
  const bytes = generateCampReceiptPdf(receipt);
  const filename = campReceiptFilename(row.booking_code);
  const isAttachment = req.nextUrl.searchParams.get("download") === "1";

  void writeAuditLog({
    actorId: user.id,
    actorRole: user.role,
    action: "CAMP_PAYMENT_RECEIPT_DOWNLOADED",
    resourceType: "camp_registration",
    resourceId: row.id,
    metadata: {
      campId: row.camp_id,
      bookingCode: row.booking_code,
      receiptNo: receipt.receiptNo,
      disposition: isAttachment ? "attachment" : "inline",
    },
  });

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${isAttachment ? "attachment" : "inline"}; filename="${filename}"`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
});
