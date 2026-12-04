import { Suspense } from "react";
import { WorkspaceShell } from "@/components/workspace-shell";
import { requireActiveOrganization } from "@/lib/auth/org";

async function WorkspaceContent() {
  const org = await requireActiveOrganization();
  return <WorkspaceShell org={org} />;
}

export default function WorkspacePage() {
  return (
    <Suspense>
      <WorkspaceContent />
    </Suspense>
  );
}
