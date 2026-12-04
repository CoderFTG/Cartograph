import type {
  AnalysisStatus,
  DashboardAnalysis,
} from "@/lib/analyses/queries";

const STATUS_STYLE: Record<
  AnalysisStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  completed: {
    label: "completed",
    dotClass: "bg-incoming",
    textClass: "text-incoming",
  },
  parsing: {
    label: "parsing",
    dotClass: "bg-accent",
    textClass: "text-accent",
  },
  cloning: {
    label: "cloning",
    dotClass: "bg-accent",
    textClass: "text-accent",
  },
  queued: {
    label: "queued",
    dotClass: "bg-text-subtle",
    textClass: "text-text-muted",
  },
  failed: {
    label: "failed",
    dotClass: "bg-outgoing",
    textClass: "text-outgoing",
  },
};

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function AnalysesDashboard({
  analyses,
  error,
  hasActiveOrg,
}: {
  analyses: DashboardAnalysis[];
  error: string | null;
  hasActiveOrg: boolean;
}) {
  if (!hasActiveOrg) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <div className="max-w-md w-full border border-border bg-surface p-4 rounded">
          <div className="font-mono text-[11px] uppercase tracking-wider text-text-subtle mb-1">
            Organization required
          </div>
          <p className="text-xs text-text-muted">
            Select or create an organization in the top bar to view its
            analyses.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="h-8 shrink-0 px-3 border-b border-border bg-surface flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-text-subtle">
            Analyses
          </span>
          <span className="font-mono text-[11px] text-text-muted">
            {analyses.length}
          </span>
        </div>
      </div>

      {error ? (
        <div className="p-4">
          <div className="border border-outgoing/40 bg-surface p-3 rounded">
            <div className="font-mono text-[11px] uppercase tracking-wider text-outgoing mb-1">
              Query error
            </div>
            <p className="font-mono text-xs text-text-muted break-all">
              {error}
            </p>
          </div>
        </div>
      ) : analyses.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-sm w-full border border-border bg-surface p-4 rounded">
            <div className="font-mono text-[11px] uppercase tracking-wider text-text-subtle mb-1">
              No analyses yet
            </div>
            <p className="text-xs text-text-muted">
              This organization has not run any repository analyses yet.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 bg-surface border-b border-border">
              <tr className="font-mono text-[11px] uppercase tracking-wider text-text-subtle">
                <th className="py-1.5 px-3 font-medium">Repository</th>
                <th className="py-1.5 px-3 font-medium">State</th>
                <th className="py-1.5 px-3 font-medium">Commit</th>
                <th className="py-1.5 px-3 font-medium text-right">Files</th>
                <th className="py-1.5 px-3 font-medium text-right">Edges</th>
                <th className="py-1.5 px-3 font-medium text-right">Started</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-xs">
              {analyses.map((analysis) => {
                const statusInfo = STATUS_STYLE[analysis.status];
                return (
                  <tr
                    key={analysis.id}
                    className="hover:bg-surface-muted/60 align-top"
                  >
                    <td className="py-2 px-3 min-w-0">
                      <div className="font-mono text-xs text-text font-medium truncate">
                        {analysis.project?.name ?? "Unknown repository"}
                      </div>
                      {analysis.project?.repoUrl ? (
                        <div className="font-mono text-[11px] text-text-subtle truncate">
                          {analysis.project.repoUrl}
                        </div>
                      ) : null}
                      {analysis.status === "failed" && analysis.errorMessage ? (
                        <div className="mt-1 font-mono text-[11px] text-outgoing">
                          {analysis.errorMessage}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${statusInfo.textClass}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${statusInfo.dotClass}`}
                        />
                        {statusInfo.label}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-text-muted whitespace-nowrap">
                      {analysis.commitSha ?? "—"}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-text-muted text-right whitespace-nowrap">
                      {analysis.fileCount}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-text-muted text-right whitespace-nowrap">
                      {analysis.edgeCount}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-text-subtle text-right whitespace-nowrap">
                      {formatTimestamp(analysis.startedAt ?? analysis.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
