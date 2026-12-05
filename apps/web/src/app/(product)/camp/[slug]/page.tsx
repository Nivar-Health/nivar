import { Suspense } from "react";
import type { Metadata } from "next";
import { Skeleton } from "@/components/ui/skeleton";
import { CampRegistrationFlow } from "./_components/camp-registration-flow";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const isSalarpuria = slug.toLowerCase() === "salarpuria-sanctity";
  return {
    title: isSalarpuria
      ? "Salarpuria Sanctity Health Camp · Pre-Register Free"
      : "Society Health Camp · Pre-Register Free",
    description: isSalarpuria
      ? "Pre-register for Nivar Health's Salarpuria Sanctity Society Health Camp: free vitals (SpO2, weight, BP, instant sugar), 100 FCFS free CBC blood tests, free live doctor consult & subsidized NABL lab panels."
      : "Pre-register for Nivar Health's society health camp: free basic vitals, free CBC blood tests (FCFS), free doctor consultation, and heavily subsidized NABL lab panels.",
    robots: { index: true, follow: true },
  };
}

function CampFallback() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <Skeleton className="h-56 w-full rounded-3xl" />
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

export default async function CampSlugPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <Suspense fallback={<CampFallback />}>
      <CampRegistrationFlow slug={slug} />
    </Suspense>
  );
}
