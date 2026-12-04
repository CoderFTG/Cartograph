import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import { Suspense } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import type { ActiveOrganizationContext } from "@/lib/auth/org";

export function WorkspaceShell({ org }: { org: ActiveOrganizationContext }) {
  return (
    <div className="h-dvh flex flex-col overflow-hidden bg-bg text-text">
      <header className="h-11 shrink-0 border-b border-border bg-surface px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono text-xs font-semibold tracking-tight text-text shrink-0">
            Cartograph
          </span>
          <span className="text-border-strong select-none">/</span>
          <div
            data-testid="server-org"
            className="flex items-center gap-1.5 min-w-0 font-mono text-xs"
          >
            <span className="truncate font-medium text-text">
              {org.orgName ?? "No active organization"}
            </span>
            {org.orgId ? (
              <span className="hidden sm:inline text-[11px] text-text-subtle">
                ({org.orgId})
              </span>
            ) : null}
          </div>
          <Suspense>
            <OrganizationSwitcher
              hidePersonal
              afterCreateOrganizationUrl="/workspace"
              afterSelectOrganizationUrl="/workspace"
            />
          </Suspense>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <ThemeToggle />
          <Suspense>
            <UserButton />
          </Suspense>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        <aside className="w-60 shrink-0 border-r border-border bg-surface flex flex-col">
          <div className="h-8 px-3 border-b border-border flex items-center">
            <span className="font-mono text-[11px] uppercase tracking-wider text-text-subtle">
              Explorer
            </span>
          </div>
          <div className="p-3 text-xs text-text-muted">
            No repository loaded.
          </div>
        </aside>

        <main className="flex-1 min-w-0 bg-bg flex items-center justify-center p-6">
          <div className="max-w-md w-full border border-border bg-surface p-4 rounded">
            <div className="font-mono text-[11px] uppercase tracking-wider text-text-subtle mb-1">
              Workspace
            </div>
            <h1 className="text-sm font-medium text-text">
              {org.orgName ?? "Organization required"}
            </h1>
            <p className="mt-1 font-mono text-[11px] text-text-muted break-all">
              {org.orgId
                ? `org: ${org.orgId}${org.orgRole ? ` · ${org.orgRole}` : ""}`
                : "Select or create an organization in the top bar."}
            </p>
          </div>
        </main>

        <aside className="w-72 shrink-0 border-l border-border bg-surface flex flex-col">
          <div className="h-8 px-3 border-b border-border flex items-center">
            <span className="font-mono text-[11px] uppercase tracking-wider text-text-subtle">
              Inspector
            </span>
          </div>
          <div className="p-3 text-xs text-text-muted">
            Select a file to inspect dependencies.
          </div>
        </aside>
      </div>
    </div>
  );
}
