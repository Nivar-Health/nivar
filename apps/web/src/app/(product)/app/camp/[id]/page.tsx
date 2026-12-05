import type { Metadata } from "next";
import { CampPassView } from "./_components/camp-pass-view";

export const metadata: Metadata = {
  title: "Digital Camp Pass",
};

export default async function PatientCampPassPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampPassView key={id} id={id} />;
}
