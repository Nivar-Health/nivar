import { Suspense } from "react";
import type { Metadata } from "next";
import { TableSkeleton } from "../_components/admin-ui";
import { WhatsAppConsole } from "./_components/whatsapp-console";

export const metadata: Metadata = { title: "WhatsApp Inbox" };

export default function AdminWhatsAppPage() {
  return (
    <Suspense
      fallback={
        <div className="overflow-hidden rounded-[14px] border border-border bg-card">
          <TableSkeleton rows={8} cols={4} />
        </div>
      }
    >
      <WhatsAppConsole />
    </Suspense>
  );
}
