import type { Metadata } from "next";
import Link from "next/link";
import { Activity, ArrowRight, ClipboardCheck } from "lucide-react";
import { TodayView } from "./_components/today-view";

export const metadata: Metadata = { title: "Today's visits" };

export default function NurseHomePage() {
  return (
    <div className="space-y-4">
      <Link
        href="/camp-desk"
        className="group flex flex-col gap-3 rounded-2xl border border-[#0B6E75]/35 bg-gradient-to-r from-[#013A48] via-[#014C5E] to-[#0B6E75] p-4 text-white shadow-soft transition-transform hover:-translate-y-0.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-[#AEE8DB]">
            <Activity className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#1E9563] px-2 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                <span className="size-1.5 rounded-full bg-white" />
                Live Camp Desk
              </span>
              <span className="text-xs font-medium text-[#D6F2EE]">Salarpuria Sanctity Health Camp</span>
            </div>
            <h2 className="mt-1 font-display text-base font-semibold tracking-tight text-white">
              Live Canopy Vitals &amp; Check-In Desk
            </h2>
            <p className="mt-0.5 text-xs text-[#D6F2EE]/90">
              Record Free 5-Parameter Vitals (BP, SpO₂, Instant Sugar, Weight, Height &amp; BMI) for Vitals-Only &amp; lab residents, verify QR passes, and register walk-ins.
            </p>
          </div>
        </div>
        <div className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-[#013A48] shadow-sm transition-colors group-hover:bg-[#E4EFF2] sm:self-center">
          <ClipboardCheck className="size-4 text-[#0B6E75]" />
          Open Camp Desk
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
        </div>
      </Link>

      <TodayView />
    </div>
  );
}
