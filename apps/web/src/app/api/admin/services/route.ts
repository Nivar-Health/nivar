import { z } from "zod";
import { writeAuditLog } from "@/server/audit";
import { withAuth } from "@/server/auth";
import { json } from "@/server/errors";
import { serviceToApi, type ServiceRow } from "@/server/mappers";
import { supabaseAdmin } from "@/server/supabase";
import { parseBody } from "@/server/validate";
import { rethrowDuplicate } from "../_lib";

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,32}$/, "Code must be 2–32 uppercase letters, digits, or underscores"),
  name: z.string().trim().min(2).max(120),
  shortName: z.string().trim().min(1).max(40),
  description: z.string().trim().max(2000).optional().default(""),
  price: z.number().min(0),
  durationMin: z.number().int().min(1).max(240).optional().default(15),
  requiresDevice: z.enum(["ecg", "stethoscope"]).nullable().optional().default(null),
  icon: z.string().trim().max(40).optional().default("activity"),
  category: z.enum(["vital", "diagnostic", "nursing", "lab", "consult"]).optional().default("diagnostic"),
  pricingMode: z.enum(["fixed", "quote_required"]).optional().default("fixed"),
  requiresRx: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().optional(),
});

export const POST = withAuth(
  async (req, { user }) => {
    const b = await parseBody(req, createSchema);
    const sb = supabaseAdmin();
    let sortOrder = b.sortOrder;
    if (sortOrder === undefined) {
      const { count } = await sb.from("services").select("code", { count: "exact", head: true });
      sortOrder = (count ?? 0) + 1;
    }

    const { data, error } = await sb
      .from("services")
      .insert({
        code: b.code,
        name: b.name,
        short_name: b.shortName,
        description: b.description,
        price: b.price,
        duration_min: b.durationMin,
        requires_device: b.requiresDevice,
        icon: b.icon,
        category: b.category,
        pricing_mode: b.pricingMode,
        requires_rx: b.requiresRx,
        is_active: b.isActive,
        sort_order: sortOrder,
      })
      .select("*")
      .single();
    if (error) rethrowDuplicate(error, "service code");

    const service = serviceToApi(data as ServiceRow);
    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "SERVICE_CREATED",
      resourceType: "service",
      resourceId: service.code,
      metadata: { price: service.price, category: service.category, pricingMode: service.pricingMode },
    });
    return json({ service }, 201);
  },
  { roles: ["admin"] },
);
