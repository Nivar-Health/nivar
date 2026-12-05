import { withAuth } from "@/server/auth";
import { badRequest, json } from "@/server/errors";
import { supabaseAdmin } from "@/server/supabase";
import { normalizePhone10 } from "@/server/whatsapp";

/**
 * PATCH /api/admin/whatsapp/threads/[phone]/read
 * Marks all unread inbound WhatsApp messages for the phone thread as read by admin.
 */
export const PATCH = withAuth<{ phone: string }>(
  async (_req, { params }) => {
    const phone10 = normalizePhone10(decodeURIComponent(params.phone));
    if (!phone10) {
      throw badRequest("Enter a valid 10-digit Indian mobile number.", "invalid_phone");
    }

    const sb = supabaseAdmin();
    const nowIso = new Date().toISOString();

    const { data: updated, error } = await sb
      .from("whatsapp_messages")
      .update({ read_by_admin_at: nowIso })
      .eq("phone", phone10)
      .eq("direction", "inbound")
      .is("read_by_admin_at", null)
      .select("id");
    if (error) throw error;

    const { count: remainingUnread } = await sb
      .from("whatsapp_messages")
      .select("id", { count: "exact", head: true })
      .eq("direction", "inbound")
      .is("read_by_admin_at", null);

    return json({
      ok: true,
      phone: phone10,
      markedCount: (updated ?? []).length,
      totalUnread: remainingUnread ?? 0,
      readAt: nowIso,
    });
  },
  { roles: ["admin"] },
);
