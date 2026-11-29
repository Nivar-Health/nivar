import {
  BarChart3,
  ClipboardList,
  Contact,
  FileSearch,
  LayoutDashboard,
  Map,
  MapPinned,
  PackageOpen,
  PhoneIncoming,
  UsersRound,
} from "lucide-react";
import { OpsRibbon } from "@/components/ops/ops-ribbon";
import { RequireRole } from "@/components/require-role";
import { StaffShell } from "@/components/staff-shell";

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <RequireRole role="admin">
      <StaffShell
        roleLabel="Admin Ops"
        width="wide"
        nav={[
          { href: "/admin", label: "Dispatch", icon: <LayoutDashboard /> },
          { href: "/admin/analytics", label: "Analytics", icon: <BarChart3 /> },
          { href: "/admin/callbacks", label: "Callbacks & Rx", icon: <PhoneIncoming /> },
          { href: "/admin/bookings", label: "Bookings", icon: <ClipboardList /> },
          { href: "/admin/map", label: "Fleet Map", icon: <Map /> },
          { href: "/admin/staff", label: "Staff", icon: <UsersRound /> },
          { href: "/admin/packages", label: "Services", icon: <PackageOpen /> },
          { href: "/admin/zones", label: "Zones", icon: <MapPinned /> },
          { href: "/admin/customers", label: "Customers", icon: <Contact /> },
          { href: "/admin/audit", label: "Audit Log", icon: <FileSearch /> },
        ]}
      >
        <OpsRibbon />
        {children}
      </StaffShell>
    </RequireRole>
  );
}
