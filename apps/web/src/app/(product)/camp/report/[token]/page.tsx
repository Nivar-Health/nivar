import type { Metadata } from "next";
import { CampTokenReportViewer } from "./_components/camp-token-report-viewer";

export const metadata: Metadata = {
  title: "Secure Health Camp Report | Nivar Health",
  description: "DPDP-protected diagnostic report viewer from Nivar Health.",
  robots: { index: false, follow: false },
};

export default async function CampTokenReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <CampTokenReportViewer token={token} />;
}
