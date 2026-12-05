import { NextResponse } from "next/server";
import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { notifyCampSamplesInLab } from "@/server/camp-notifications";
import {
  mapCampRpcError,
  toAdminLabBatchDto,
  toAdminLabSampleDto,
  type CampCatalogLabMappingRow,
  type CampLabBatchRow,
  type CampLabSampleRow,
  type CampRegistrationItemRow,
  type CampRegistrationRow,
  type CampRow,
  type CampSocietyRow,
} from "@/server/camp-service";
import { json, notFound } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const dispatchBatchSchema = z.object({
  sampleIds: z.array(z.string().uuid()).min(1, "Select at least one blood sample to dispatch"),
  pickupWindowLabel: z.string().trim().max(120).optional().default(""),
  courierName: z.string().trim().max(100).optional(),
  courierPhone: z.string().trim().max(24).optional(),
  partnerManifestRef: z.string().trim().max(100).optional(),
  sendPatientWhatsApp: z.boolean().optional().default(true),
});

function csvCell(val: unknown): string {
  const s = String(val ?? "");
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * GET /api/admin/camps/[campId]/lab-batches (ADMIN ONLY — STRICTLY INTERNAL QXL LAB OPS)
 * Returns pending unbatched blood samples formatted for QXL portal entry + dispatched 2-hr batch history.
 * Supports `?format=csv` (optional `&batchId=<uuid>` or pending queue by default) for 1-click QXL CSV export.
 */
export const GET = withAuth<{ campId: string }>(
  async (req, { params }) => {
    const campId = params.campId;
    if (!UUID_RE.test(campId)) throw notFound("Camp not found");

    const url = new URL(req.url);
    const format = url.searchParams.get("format");
    const batchIdFilter = url.searchParams.get("batchId");
    const sb = supabaseAdmin();

    const { data: campData } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
    if (!campData) throw notFound("Camp not found");
    const camp = campData as CampRow;

    const [{ data: batchRows, error: bErr }, { data: sampleRows, error: sErr }, { data: mapRows }] =
      await Promise.all([
        sb
          .from("camp_lab_batches")
          .select("*")
          .eq("camp_id", campId)
          .order("batch_number", { ascending: false }),
        sb
          .from("camp_lab_samples")
          .select("*")
          .eq("camp_id", campId)
          .order("drawn_at", { ascending: true }),
        sb
          .from("camp_catalog_lab_mappings")
          .select("*"),
      ]);
    if (bErr) throw bErr;
    if (sErr) throw sErr;

    const batches = (batchRows ?? []) as CampLabBatchRow[];
    const samples = (sampleRows ?? []) as CampLabSampleRow[];
    const batchCodeMap = new Map(batches.map((b) => [b.id, b.batch_code]));
    const mappingByCatalogId = new Map(((mapRows ?? []) as CampCatalogLabMappingRow[]).map((m) => [m.catalog_item_id, m]));

    const regIds = [...new Set(samples.map((s) => s.registration_id))];
    const [{ data: regRows }, { data: itemRows }] = await Promise.all([
      regIds.length > 0
        ? sb.from("camp_registrations").select("*").in("id", regIds)
        : Promise.resolve({ data: [] }),
      regIds.length > 0
        ? sb.from("camp_registration_items").select("*").in("registration_id", regIds)
        : Promise.resolve({ data: [] }),
    ]);

    const regMap = new Map(((regRows ?? []) as CampRegistrationRow[]).map((r) => [r.id, r]));
    const itemsByReg = new Map<string, Array<CampRegistrationItemRow & { registration_id: string }>>();
    for (const item of (itemRows ?? []) as Array<CampRegistrationItemRow & { registration_id: string }>) {
      const list = itemsByReg.get(item.registration_id) ?? [];
      list.push(item);
      itemsByReg.set(item.registration_id, list);
    }

    const enrichedSamples = samples.map((s) => {
      const reg = regMap.get(s.registration_id);
      const regItems = (itemsByReg.get(s.registration_id) ?? []).filter(
        (i) => i.item_type_snapshot !== "free_vital",
      );
      const qxlTests = regItems.map((i) => {
        const m = mappingByCatalogId.get(i.catalog_item_id);
        return {
          code: m?.qxl_test_code || i.item_code_snapshot,
          name: m?.qxl_test_name || i.item_name_snapshot,
        };
      });

      return {
        ...toAdminLabSampleDto(s, s.batch_id ? batchCodeMap.get(s.batch_id) ?? null : null),
        bookingCode: reg?.booking_code ?? "",
        customerCode: reg?.customer_code ?? "",
        patientName: reg?.patient_name ?? "",
        patientAge: reg?.patient_age ?? null,
        patientGender: reg?.patient_gender ?? "",
        phone: reg?.phone ?? "",
        towerBlock: reg?.tower_block ?? "",
        flatNumber: reg?.flat_number ?? "",
        registrationStatus: reg?.status ?? "blood_drawn",
        selectedTestNames: regItems.map((i) => i.item_name_snapshot),
        qxlTests,
      };
    });

    const pendingSamples = enrichedSamples.filter(
      (s) => !s.batchId && (s.sampleStatus === "drawn" || s.sampleStatus === "batched"),
    );

    if (format === "csv") {
      const exportRows =
        batchIdFilter && UUID_RE.test(batchIdFilter)
          ? enrichedSamples.filter((s) => s.batchId === batchIdFilter)
          : pendingSamples;

      const header = [
        "Booking ID",
        "Customer ID",
        "Patient Name",
        "Age",
        "Gender",
        "Mobile",
        "Tower/Flat",
        "Tube Barcode",
        "Tube Types",
        "QXL Test Codes",
        "Selected Tests / Packages",
        "QXL Portal Order Ref",
        "Drawn At (UTC)",
        "Batch Code",
      ];
      const lines = [
        header.map(csvCell).join(","),
        ...exportRows.map((row) =>
          [
            row.bookingCode,
            row.customerCode,
            row.patientName,
            row.patientAge ?? "",
            row.patientGender,
            row.phone,
            [row.towerBlock, row.flatNumber].filter(Boolean).join(" "),
            row.tubeId,
            row.tubeTypes.join(" | "),
            row.qxlTests.map((t) => t.code).join(" | ") || row.qxlTestCodes.join(" | "),
            row.selectedTestNames.join(" + "),
            row.qxlOrderRef ?? "",
            row.drawnAt,
            row.batchCode ?? "PENDING",
          ]
            .map(csvCell)
            .join(","),
        ),
      ];

      const suffix = batchIdFilter ? batchCodeMap.get(batchIdFilter) || "batch" : "pending-pickup";
      return new NextResponse(lines.join("\r\n"), {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="qxl-manifest-${camp.slug}-${suffix}.csv"`,
          "cache-control": "private, no-store",
        },
      });
    }

    return json({
      pendingSamples,
      allSamples: enrichedSamples,
      batches: batches.map(toAdminLabBatchDto),
    });
  },
  { roles: ["admin"] },
);

/**
 * POST /api/admin/camps/[campId]/lab-batches (ADMIN ONLY)
 * Atomically dispatches a 2-hour QXL courier pickup batch via `dispatch_camp_lab_batch` RPC
 * and sends strictly patient-safe "Samples Taken to Lab" notifications (ZERO QXL!).
 */
export const POST = withAuth<{ campId: string }>(
  async (req, { user, params }) => {
    const campId = params.campId;
    if (!UUID_RE.test(campId)) throw notFound("Camp not found");

    const body = await parseBody(req, dispatchBatchSchema);
    const sb = supabaseAdmin();

    const { data: campData } = await sb.from("camps").select("*").eq("id", campId).maybeSingle();
    if (!campData) throw notFound("Camp not found");
    const camp = campData as CampRow;
    const { data: societyData } = await sb.from("camp_societies").select("*").eq("id", camp.society_id).single();
    const society = societyData as CampSocietyRow;

    const { data: rpcRes, error: rpcErr } = await sb.rpc("dispatch_camp_lab_batch", {
      p_camp_id: campId,
      p_sample_ids: body.sampleIds,
      p_pickup_window_label: body.pickupWindowLabel,
      p_courier_name: body.courierName ?? null,
      p_courier_phone: body.courierPhone ?? null,
      p_partner_manifest_ref: body.partnerManifestRef ?? null,
      p_actor_id: user.id,
      p_actor_name: user.name || "Nivar Care Team",
    });

    if (rpcErr) {
      const mapped = mapCampRpcError(rpcErr);
      if (mapped) throw mapped;
      throw rpcErr;
    }

    const dispatched = rpcRes as {
      batchId: string;
      batchCode: string;
      batchNumber: number;
      sampleCount: number;
      dispatchedAt: string;
      registrationIds: string[];
    };

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "CAMP_LAB_BATCH_DISPATCHED",
      resourceType: "camp_lab_batch",
      resourceId: dispatched.batchId,
      metadata: {
        campId,
        batchCode: dispatched.batchCode,
        sampleCount: dispatched.sampleCount,
        partnerManifestRef: body.partnerManifestRef ?? null,
      },
    });

    // Notify all included residents with strictly ZERO-QXL copy
    if (dispatched.registrationIds.length > 0) {
      const { data: regs } = await sb
        .from("camp_registrations")
        .select("*")
        .in("id", dispatched.registrationIds);
      await Promise.allSettled(
        ((regs ?? []) as CampRegistrationRow[]).map((reg) =>
          notifyCampSamplesInLab({
            campId: camp.id,
            registrationId: reg.id,
            bookingCode: reg.booking_code,
            customerCode: reg.customer_code,
            patientName: reg.patient_name,
            phone: reg.phone,
            email: reg.email,
            accountUserId: reg.account_user_id,
            societyName: society.name,
            campTitle: camp.title,
            venue: camp.venue,
            campSlug: camp.slug,
            whatsappOptIn: reg.whatsapp_opt_in,
            sendWhatsApp: body.sendPatientWhatsApp,
            sentByAdminId: user.id,
          }),
        ),
      );
    }

    return json({ batch: dispatched }, 201);
  },
  { roles: ["admin"] },
);
