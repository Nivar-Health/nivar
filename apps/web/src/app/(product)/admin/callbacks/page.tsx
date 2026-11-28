import { Suspense } from "react";
import type { Metadata } from "next";
import { TableSkeleton } from "../_components/admin-ui";
import { CallbacksPage } from "../_components/callbacks-page";

export const metadata: Metadata = { title: "Callbacks & Rx" };

export default function AdminCallbacksPage() {
  return (
    <Suspense
      fallback={
        <div className="overflow-hidden rounded-[14px] border border-border bg-card">
          <TableSkeleton rows={8} cols={5} />
        </div>
      }
    >
      <CallbacksPage />
    </Suspense>
  );
}
