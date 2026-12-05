import type { Metadata } from "next";
import { SharedReportViewer } from "./_components/shared-report-viewer";

export const metadata: Metadata = {
  title: "Secure Clinical Report | Nivar Health",
  description: "DPDP-protected expiring clinical report viewer from Nivar Health.",
  robots: { index: false, follow: false },
};

export default async function SharedReportPage({ params }: PageProps<"/reports/shared/[token]">) {
  const { token } = await params;
  return (
    <div className="pt-[calc(5.25rem+env(safe-area-inset-top))] sm:pt-20">
      <SharedReportViewer token={token} />
    </div>
  );
}
