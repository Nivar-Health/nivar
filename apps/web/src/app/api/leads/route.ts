import { z } from "zod";
import { badRequest, errorResponse, json, tooManyRequests } from "@/server/errors";
import { leadToApi, type LeadRow } from "@/server/mappers";
import { emitLeadUpdated, notifyAdmins } from "@/server/realtime";
import { checkSlidingRateLimit, clientIpFromRequest, storageAdapter } from "@/server/storage";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody, phoneSchema, uuidSchema } from "@/server/validate";
import { fireWhatsAppTemplate } from "@/server/whatsapp";

const LEAD_TYPES = ["callback", "rx_quote", "waitlist", "nri"] as const;

const leadSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  phone: phoneSchema,
  email: z.string().trim().email("Enter a valid email address").max(160).or(z.literal("")).optional(),
  city: z.string().trim().min(1, "City is required").max(80).optional().default("Bengaluru"),
  message: z.string().trim().max(1000).optional(),
  leadType: z.enum(LEAD_TYPES).optional().default("callback"),
  serviceCategory: z.string().trim().max(80).optional(),
  whoFor: z.string().trim().max(60).optional(),
  preferredLanguage: z.string().trim().max(40).optional(),
  area: z.string().trim().max(120).optional(),
  pincode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Pincode must be 6 digits")
    .or(z.literal(""))
    .optional(),
  prescriptionFileId: uuidSchema.optional().nullable(),
  /** The form's hidden field. People never see it; scripts that fill every field do. */
  website: z.string().max(200).optional(),
});

/**
 * POST /api/leads: landing page callback, Rx quote request, waitlist, or NRI inquiry.
 * Persists via service role (anon direct INSERT policy removed), links optional Rx upload,
 * sets 30-min callback SLA, and broadcasts `lead:updated` to the Admin Callbacks Desk.
 */
export async function POST(req: Request) {
  try {
    const ip = clientIpFromRequest(req);
    const rl = checkSlidingRateLimit(`lead:${ip}`, { limit: 20, windowMs: 15 * 60 * 1000 });
    if (!rl.allowed) {
      throw tooManyRequests("Too many requests. Please wait a minute and try again.", "rate_limited");
    }

    const body = await parseBody(req, leadSchema);
    if (body.website?.trim()) throw badRequest("We could not send this request.", "validation_error");

    if (body.prescriptionFileId) {
      // Ensure uploaded file exists and has not expired
      await storageAdapter.getFile(body.prescriptionFileId);
    }

    const slaDueAt = new Date(Date.now() + 30 * 60_000).toISOString();
    const initialStatus = body.leadType === "waitlist" ? "outside_area" : "new";

    const { data, error } = await supabaseAdmin()
      .from("leads")
      .insert({
        name: body.name,
        phone: body.phone,
        email: body.email?.trim() ? body.email.trim().toLowerCase() : null,
        city: body.city,
        message: body.message ?? "",
        status: initialStatus,
        lead_type: body.leadType,
        service_category: body.serviceCategory ?? null,
        who_for: body.whoFor ?? null,
        preferred_language: body.preferredLanguage ?? null,
        area: body.area ?? null,
        pincode: body.pincode || null,
        prescription_file_id: body.prescriptionFileId ?? null,
        sla_due_at: slaDueAt,
      })
      .select("*")
      .single();
    if (error) throw error;

    const lead = leadToApi(data as LeadRow);
    if (body.prescriptionFileId) {
      await storageAdapter.attachToLead(body.prescriptionFileId, lead.id);
    }

    const leadLabel =
      lead.leadType === "rx_quote"
        ? "Rx quote"
        : lead.leadType === "nri"
          ? "NRI care"
          : lead.leadType === "waitlist"
            ? "waitlist"
            : "callback";

    await Promise.all([
      emitLeadUpdated(lead),
      notifyAdmins({
        title: `New ${leadLabel} request`,
        body: `${lead.name} (${lead.area || lead.pincode || lead.city}). 30-min callback SLA started.`,
        leadId: lead.id,
        priority: lead.leadType === "waitlist" ? "info" : "action",
        category: "lead",
        href: "/admin/callbacks?status=new",
        metadata: { leadType: lead.leadType, pincode: lead.pincode ?? null },
      }),
    ]);

    if (lead.leadType !== "waitlist") {
      fireWhatsAppTemplate({
        templateName: "nivar_lead_received",
        phone10: lead.phone,
        bodyParams: [lead.name.split(" ")[0] || "there", leadLabel, lead.id.slice(0, 8).toUpperCase()],
        leadId: lead.id,
        idempotencyKey: `wa:lead:${lead.id}`,
        previewText: `Received ${leadLabel} request from ${lead.name}`,
      });
    }

    return json({ ok: true, lead }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
