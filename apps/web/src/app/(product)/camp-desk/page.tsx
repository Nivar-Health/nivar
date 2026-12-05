"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Tent } from "lucide-react";
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from "@/app/(product)/admin/_components/admin-ui";
import { CampDeskTab } from "@/app/(product)/admin/camp/_components/camp-desk-tab";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { CampPublicDto } from "@/lib/camp-types";

function CampDeskInner() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialRegId = searchParams.get("registrationId");

  const [camps, setCamps] = useState<CampPublicDto[]>([]);
  const [campId, setCampId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ camps: CampPublicDto[] }>("/admin/camps");
      const list = res.camps ?? [];
      setCamps(list);
      setCampId((prev) => (prev && list.some((c) => c.id === prev) ? prev : list[0]?.id ?? ""));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const activeCamp = camps.find((c) => c.id === campId) ?? null;
  const staffRole: "admin" | "nurse" | "doctor" =
    user?.role === "admin" || user?.role === "doctor" ? user.role : "nurse";

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B6E75]">
            <Tent className="size-3.5" />
            Canopy Clinical Desk
          </span>
        }
        title={activeCamp ? activeCamp.title : "Canopy Check-In & Clinical Desk"}
        description={
          activeCamp
            ? `${activeCamp.society.name} · ${activeCamp.venue}`
            : "Verify resident passes, record free basic vitals, conduct pre-test doctor consults, and log blood draws."
        }
        actions={
          camps.length > 1 ? (
            <select
              aria-label="Select health camp"
              value={campId}
              onChange={(e) => setCampId(e.target.value)}
              className="h-9 rounded-lg border border-border bg-card px-3 text-xs font-semibold outline-none focus-ring"
            >
              {camps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.society.name} ({c.campDate})
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !activeCamp ? (
        <EmptyState
          icon={<Tent />}
          title="No active society health camps"
          body="Once an admin opens a society health camp, residents and slots will appear here."
        />
      ) : (
        <CampDeskTab campId={activeCamp.id} role={staffRole} initialRegistrationId={initialRegId} />
      )}
    </div>
  );
}

export default function CampDeskPage() {
  return (
    <Suspense fallback={<TableSkeleton rows={6} cols={5} />}>
      <CampDeskInner />
    </Suspense>
  );
}
