import type { Metadata } from "next";
import { CampReportViewer } from "./_components/camp-report-viewer";

export const metadata: Metadata = {
  title: "Health Camp Report",
};

export default async function PatientCampReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampReportViewer key={id} id={id} />;
}
