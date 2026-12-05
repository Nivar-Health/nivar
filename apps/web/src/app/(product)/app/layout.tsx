import { AppShell } from "@/components/app-shell";
import { RequireRole } from "@/components/require-role";
import { NamePrompt } from "./_components/name-prompt";

/**
 * Authenticated patient portal layout (`/app/*`).
 * Uses `AppShell` (backed by `AdaptivePatientShell`) so the top navigation bar stays 100%
 * consistent when moving between `/app/*`, `/camp/*`, and `/book`.
 */
export default function PatientLayout({ children }: LayoutProps<"/app">) {
  return (
    <RequireRole role="customer">
      <AppShell>
        {children}
        <NamePrompt />
      </AppShell>
    </RequireRole>
  );
}
