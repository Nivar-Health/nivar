import "server-only";
import type { Role } from "@/lib/types";
import { supabaseAdmin } from "./supabase";

export interface AuditLogInput {
  actorId?: string | null;
  actorRole: Role | "system" | "public" | "shared_link";
  action: string;
  resourceType: string;
  resourceId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Append-only compliance & operational audit log writer (DPDP Rules 2025 Rule 6).
 * Writes via service role into `public.audit_logs` (protected by immutable trigger).
 */
export async function writeAuditLog(entry: AuditLogInput): Promise<void> {
  try {
    const { error } = await supabaseAdmin().from("audit_logs").insert({
      actor_id: entry.actorId ?? null,
      actor_role: entry.actorRole,
      action: entry.action,
      resource_type: entry.resourceType,
      resource_id: entry.resourceId,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? {},
    });
    if (error) console.error("[audit] insert failed:", error.message, entry.action);
  } catch (err) {
    console.error("[audit] unexpected error:", err, entry.action);
  }
}
