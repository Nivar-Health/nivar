import { Suspense } from "react";
import type { Metadata } from "next";
import { TableSkeleton } from "../_components/admin-ui";
import { CustomersPage } from "../_components/people-pages";

export const metadata: Metadata = { title: "Customers" };

export default function AdminCustomersPage() {
  return (
    <Suspense
      fallback={
        <div className="overflow-hidden rounded-[14px] border border-border bg-card">
          <TableSkeleton rows={8} cols={6} />
        </div>
      }
    >
      <CustomersPage />
    </Suspense>
  );
}
