import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { DoctorDashboard } from "../_components/dashboard";

export const metadata: Metadata = { title: "Consults" };

function DashboardFallback() {
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-6">
      <Skeleton className="h-20 rounded-2xl" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-[112px] rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-2xl" />
    </div>
  );
}

export default function DoctorHomePage() {
  return (
    <Suspense fallback={<DashboardFallback />}>
      <DoctorDashboard />
    </Suspense>
  );
}
