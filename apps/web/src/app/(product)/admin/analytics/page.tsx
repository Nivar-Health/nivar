import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { AnalyticsPage } from "../_components/analytics-page";

export const metadata: Metadata = { title: "Analytics" };

export default function AdminAnalyticsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <Skeleton className="h-12 w-72 rounded-xl" />
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-6">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-[14px]" />
            ))}
          </div>
          <Skeleton className="h-80 rounded-[14px]" />
        </div>
      }
    >
      <AnalyticsPage />
    </Suspense>
  );
}
