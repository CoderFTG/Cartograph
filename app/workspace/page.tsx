import { Suspense } from "react";
import { AnalysesDashboard } from "@/components/analyses-dashboard";
import { WorkspaceShell } from "@/components/workspace-shell";
import { listDashboardAnalyses } from "@/lib/analyses/queries";
import { requireActiveOrganization } from "@/lib/auth/org";

async function WorkspaceContent() {
  const org = await requireActiveOrganization();
  const { analyses, error } = await listDashboardAnalyses();

  return (
    <WorkspaceShell org={org}>
      <AnalysesDashboard
        analyses={analyses}
        error={error}
        hasActiveOrg={Boolean(org.orgId)}
      />
    </WorkspaceShell>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense>
      <WorkspaceContent />
    </Suspense>
  );
}
