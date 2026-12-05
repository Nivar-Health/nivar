import { CalendarCheck, Tent } from "lucide-react";
import { RequireRole } from "@/components/require-role";
import { StaffShell } from "@/components/staff-shell";

export default function NurseLayout({ children }: LayoutProps<"/nurse">) {
  return (
    <RequireRole role="nurse">
      <StaffShell
        roleLabel="Nurse"
        width="narrow"
        mobileNav="bottom"
        nav={[
          { href: "/nurse", label: "Today", icon: <CalendarCheck /> },
          { href: "/camp-desk", label: "Camp Desk", icon: <Tent /> },
        ]}
      >
        {children}
      </StaffShell>
    </RequireRole>
  );
}
