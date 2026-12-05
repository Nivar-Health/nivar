import type { Metadata } from "next";
import { CampDoctorWorkspace } from "../../_components/camp-doctor-workspace";

export const metadata: Metadata = {
  title: "Health Camp Prescriptions · Nivar Doctor",
  description: "Review health camp patient vitals, ECGs and lab reports, and sign digital prescriptions during the consultation.",
};

export default function DoctorCampPage() {
  return <CampDoctorWorkspace />;
}
