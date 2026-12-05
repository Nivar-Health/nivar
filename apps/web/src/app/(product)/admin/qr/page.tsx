import { Suspense } from "react";
import type { Metadata } from "next";
import { TableSkeleton } from "../_components/admin-ui";
import { QrManager } from "./_components/qr-manager";

export const metadata: Metadata = { title: "Banner QRs" };

export default function AdminQrPage() {
  return (
    <Suspense
      fallback={
        <div className="overflow-hidden rounded-[14px] border border-border bg-card">
          <TableSkeleton rows={6} cols={4} />
        </div>
      }
    >
      <QrManager />
    </Suspense>
  );
}
