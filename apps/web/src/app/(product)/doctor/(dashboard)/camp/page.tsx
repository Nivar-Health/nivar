import type { Metadata } from "next";
import { CampDoctorWorkspace } from "../../_components/camp-doctor-workspace";

export const metadata: Metadata = {
  title: "Health Camp Prescriptions · Nivar Doctor",
  description: "Review health camp patient vitals, ECGs, lab reports, launch Google Meet consultations, and sign digital prescriptions.",
};

export default function DoctorCampPage() {
  return <CampDoctorWorkspace />;
}
