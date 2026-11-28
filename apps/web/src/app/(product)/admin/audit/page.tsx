import { Suspense } from "react";
import type { Metadata } from "next";
import { TableSkeleton } from "../_components/admin-ui";
import { AuditLogsPage } from "../_components/audit-page";

export const metadata: Metadata = { title: "Audit Log" };

export default function AdminAuditPage() {
  return (
    <Suspense
      fallback={
        <div className="overflow-hidden rounded-[14px] border border-border bg-card">
          <TableSkeleton rows={10} cols={5} />
        </div>
      }
    >
      <AuditLogsPage />
    </Suspense>
  );
}
