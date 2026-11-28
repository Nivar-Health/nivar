import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { UnifiedBookFlow } from "./_components/unified-book-flow";

export const metadata: Metadata = {
  title: "Book a Home Nurse Visit | Nivar Health",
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
