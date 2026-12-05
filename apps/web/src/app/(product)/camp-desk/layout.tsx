"use client";

import type { ReactNode } from "react";
import { CalendarCheck, LayoutDashboard, Stethoscope, Tent } from "lucide-react";
import { RequireRole } from "@/components/require-role";
import { StaffShell } from "@/components/staff-shell";
import { useAuth } from "@/lib/auth";

function CanopyDeskShellInner({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const role = user?.role;

  const nav =
    role === "admin"
      ? [
          { href: "/admin", label: "Admin Ops", icon: <LayoutDashboard /> },
          { href: "/admin/camp", label: "Full Camp Ops", icon: <Tent /> },
          { href: "/camp-desk", label: "Canopy Desk", icon: <Tent /> },
        ]
      : role === "doctor"
        ? [
            { href: "/doctor", label: "Consults", icon: <Stethoscope /> },
            { href: "/camp-desk", label: "Camp Desk", icon: <Tent /> },
          ]
        : [
            { href: "/nurse", label: "Today", icon: <CalendarCheck /> },
            { href: "/camp-desk", label: "Camp Desk", icon: <Tent /> },
          ];

  return (
    <StaffShell
      roleLabel={role === "doctor" ? "Camp Doctor" : role === "admin" ? "Camp Desk" : "Camp Nurse"}
      width="wide"
      nav={nav}
    >
      {children}
    </StaffShell>
  );
}

export default function CampDeskLayout({ children }: { children: ReactNode }) {
  return (
    <RequireRole role={["admin", "nurse", "doctor"]}>
      <CanopyDeskShellInner>{children}</CanopyDeskShellInner>
    </RequireRole>
  );
}
