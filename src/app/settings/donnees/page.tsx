import { requireUser } from "@/lib/dal";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { PrivacyPanel } from "@/components/account/privacy-panel";

export default async function PersonalDataPage() {
  const user = await requireUser();
  return (
    <DashboardShell role={user.role} title="Mes données">
      <PrivacyPanel canDelete={user.role !== "ADMIN"} />
    </DashboardShell>
  );
}
