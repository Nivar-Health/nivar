import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { campPilotMode } from "@/lib/features";
import { UnifiedBookFlow } from "./_components/unified-book-flow";

export const metadata: Metadata = campPilotMode
  ? {
      title: "Salarpuria Sanctity Health Camp & Home Visits",
      description:
        "Pre-register for Nivar Health's Salarpuria Sanctity society health camp (free vitals, 100 FCFS free CBC tests, free doctor consultation, subsidized NABL panels) or join the home nurse visit priority waitlist.",
      robots: { index: true, follow: true },
    }
  : {
      title: "Book a Home Nurse Visit",
      description:
        "Book a registered nurse home check-up, Smart ECG, or upload your prescription in HSR Layout, Bengaluru. Pay at visit or online, ₹0 travel fee.",
      robots: { index: true, follow: true },
    };

function BookPageFallback() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <Skeleton className="h-10 w-64 rounded-xl" />
      <Skeleton className="h-16 w-full rounded-2xl" />
      <div className="grid gap-6 lg:grid-cols-[1fr_21rem]">
        <div className="space-y-4">
          <Skeleton className="h-52 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
        </div>
        <Skeleton className="hidden h-72 rounded-2xl lg:block" />
      </div>
    </div>
  );
}

export default function UnifiedBookPage() {
  return (
    <Suspense fallback={<BookPageFallback />}>
      <UnifiedBookFlow />
    </Suspense>
  );
}
