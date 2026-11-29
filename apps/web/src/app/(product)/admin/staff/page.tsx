import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { StaffPage } from "../_components/staff-page";

export const metadata: Metadata = { title: "Staff" };

export default function AdminStaffPage() {
  return (
    <Suspense
      fallback={
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-56 rounded-[14px]" />
          ))}
        </div>
      }
    >
      <StaffPage />
    </Suspense>
  );
}
