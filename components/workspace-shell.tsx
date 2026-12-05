import type { ReactNode } from "react";
import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { Suspense } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import type { ActiveOrganizationContext } from "@/lib/auth/org";

export function WorkspaceShell({
  org,
  leftRail,
  rightPane,
  children,
}: {
  org?: ActiveOrganizationContext;
  leftRail?: ReactNode;
  rightPane?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="h-dvh flex flex-col overflow-hidden bg-bg text-text">
      <header className="h-11 shrink-0 border-b border-border bg-surface px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href="/workspace"
            className="font-mono text-xs font-semibold tracking-tight text-text hover:text-accent shrink-0"
          >
            Cartograph
          </Link>
          <span className="text-border-strong select-none">/</span>
          {org ? (
            <>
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
            </>
          ) : (
            <span className="font-mono text-xs text-text-muted">preview</span>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <ThemeToggle />
          {org ? (
            <Suspense>
              <UserButton />
            </Suspense>
          ) : null}
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        <aside className="w-56 shrink-0 border-r border-border bg-surface flex flex-col min-h-0">
          <div className="h-8 px-3 border-b border-border flex items-center shrink-0">
            <span className="font-mono text-[11px] uppercase tracking-wider text-text-subtle">
              Categories
            </span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {leftRail ?? (
              <div className="p-3 text-xs text-text-muted">
                No repository loaded.
              </div>
            )}
          </div>
        </aside>

        <main className="flex-1 min-w-0 min-h-0 bg-bg relative">
          {children}
        </main>

        <aside className="w-[340px] shrink-0 border-l border-border bg-surface flex flex-col min-h-0">
          <div className="h-8 px-3 border-b border-border flex items-center shrink-0">
            <span className="font-mono text-[11px] uppercase tracking-wider text-text-subtle">
              Inspector
            </span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {rightPane ?? null}
          </div>
        </aside>
      </div>
    </div>
  );
}
