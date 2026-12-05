import { Suspense } from "react";
import { TableSkeleton } from "@/app/(product)/admin/_components/admin-ui";
import { CampAdminShell } from "./_components/camp-admin-shell";

export const metadata = {
  title: "Society Health Camp Ops · Nivar Admin",
};

export default function AdminCampPage() {
  return (
    <Suspense fallback={<TableSkeleton rows={6} cols={5} />}>
      <CampAdminShell />
    </Suspense>
  );
}
