"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import {
  submitRepositoryAction,
  type SubmitRepoState,
} from "@/app/workspace/actions";
import {
  IN_PROGRESS_STATUSES,
  TERMINAL_STATUSES,
  isAnalysisStale,
  type AnalysisStatus,
  type DashboardAnalysis,
} from "@/lib/analyses/types";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

const STATUS_STYLE: Record<
  AnalysisStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  completed: {
    label: "completed",
    dotClass: "bg-incoming",
    textClass: "text-incoming",
  },
  queued: {
    label: "queued",
    dotClass: "bg-text-subtle",
    textClass: "text-text-muted",
  },
  fetching: {
    label: "fetching",
    dotClass: "bg-accent",
    textClass: "text-accent",
  },
  selecting: {
    label: "selecting",
    dotClass: "bg-accent",
    textClass: "text-accent",
  },
  parsing: {
    label: "parsing",
    dotClass: "bg-accent",
    textClass: "text-accent",
  },
  storing: {
    label: "storing",
    dotClass: "bg-accent",
    textClass: "text-accent",
  },
  failed: {
    label: "failed",
    dotClass: "bg-outgoing",
    textClass: "text-outgoing",
  },
};

interface StageBroadcastPayload {
  stage?: AnalysisStatus;
  message?: string;
  failed_stage?: string | null;
  error_message?: string | null;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  })} UTC`;
}

const INITIAL_FORM_STATE: SubmitRepoState = { error: null };

export function AnalysesDashboard({
  analyses: initialAnalyses,
  error,
  hasActiveOrg,
}: {
  analyses: DashboardAnalysis[];
  error: string | null;
  hasActiveOrg: boolean;
}) {
  const { getToken } = useAuth();
  const router = useRouter();
  const [liveUpdates, setLiveUpdates] = useState<
    Record<string, Partial<DashboardAnalysis>>
  >({});
  const [nowMs, setNowMs] = useState<number | null>(null);
  const [formState, formAction, isPending] = useActionState(
    submitRepositoryAction,
    INITIAL_FORM_STATE,
  );

  const analyses = initialAnalyses.map((row) => {
    if (TERMINAL_STATUSES.has(row.status)) {
      return row;
    }
    const patch = liveUpdates[row.id];
    const merged = patch ? { ...row, ...patch } : row;
    return {
      ...merged,
      isStale:
        nowMs === null
          ? merged.isStale
          : isAnalysisStale(merged.status, merged.updatedAt, nowMs),
    };
  });

  const activeIdsKey = analyses
    .filter((a) => IN_PROGRESS_STATUSES.has(a.status))
    .map((a) => a.id)
    .join(",");

  useEffect(() => {
    if (!activeIdsKey) {
      return;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [activeIdsKey]);

  useEffect(() => {
    if (!hasActiveOrg || !activeIdsKey) {
      return;
    }

    const activeIds = activeIdsKey.split(",").filter(Boolean);
    const supabase = createBrowserSupabaseClient(() => getToken());
    let cancelled = false;
    const channels: Array<ReturnType<typeof supabase.channel>> = [];

    void (async () => {
      const token = await getToken();
      if (cancelled || !token) {
        return;
      }
      await supabase.realtime.setAuth(token);
      if (cancelled) {
        return;
      }

      for (const id of activeIds) {
        const channel = supabase
          .channel(`analysis:${id}`, { config: { private: true } })
          .on("broadcast", { event: "stage" }, (msg) => {
            const payload = (msg.payload ?? {}) as StageBroadcastPayload;
            const nextStage = payload.stage;
            if (!nextStage) {
              return;
            }

            setLiveUpdates((prev) => ({
              ...prev,
              [id]: {
                status: nextStage,
                stageMessage: payload.message ?? prev[id]?.stageMessage ?? null,
                failedStage:
                  payload.failed_stage ?? prev[id]?.failedStage ?? null,
                errorMessage:
                  payload.error_message ?? prev[id]?.errorMessage ?? null,
                updatedAt: new Date().toISOString(),
                isStale: false,
              },
            }));

            if (nextStage === "completed" || nextStage === "failed") {
              router.refresh();
            }
          })
          .subscribe();

        channels.push(channel);
      }
    })();

    return () => {
      cancelled = true;
      for (const channel of channels) {
        void supabase.removeChannel(channel);
      }
    };
  }, [activeIdsKey, getToken, hasActiveOrg, router]);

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
      <div className="shrink-0 px-3 py-2 border-b border-border bg-surface flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] uppercase tracking-wider text-text-subtle">
              Analyses
            </span>
            <span className="font-mono text-[11px] text-text-muted">
              {analyses.length}
            </span>
          </div>

          <form
            action={formAction}
            className="flex items-center gap-1.5 flex-1 max-w-xl justify-end"
          >
            <input
              type="text"
              name="repoUrl"
              required
              disabled={isPending}
              placeholder="https://github.com/owner/repo"
              aria-label="GitHub repository URL"
              className="flex-1 min-w-0 h-7 px-2.5 rounded border border-border bg-bg font-mono text-xs text-text placeholder:text-text-subtle focus:outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={isPending}
              className="h-7 px-3 rounded border border-border bg-surface-muted hover:bg-border/40 font-mono text-[11px] font-medium text-text disabled:opacity-50 shrink-0 cursor-pointer"
            >
              {isPending ? "Starting…" : "Analyse"}
            </button>
          </form>
        </div>

        {formState.error ? (
          <div className="font-mono text-[11px] text-outgoing text-right">
            {formState.error}
          </div>
        ) : null}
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
              Paste a public GitHub repository URL above to generate its
              dependency map.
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
                const href = `/workspace/analyses/${analysis.id}`;

                return (
                  <tr
                    key={analysis.id}
                    className="hover:bg-surface-muted/60 align-top"
                  >
                    <td className="py-2 px-3 min-w-0">
                      <Link
                        href={href}
                        className="font-mono text-xs text-text font-medium hover:text-accent truncate block"
                      >
                        {analysis.project?.name ?? "Unknown repository"}
                      </Link>
                      {analysis.project?.repoUrl ? (
                        <div className="font-mono text-[11px] text-text-subtle truncate">
                          {analysis.project.repoUrl}
                        </div>
                      ) : null}
                      {analysis.status === "failed" && analysis.errorMessage ? (
                        <div className="mt-1 font-mono text-[11px] text-outgoing">
                          {analysis.failedStage
                            ? `[${analysis.failedStage}] `
                            : ""}
                          {analysis.errorMessage}
                        </div>
                      ) : analysis.stageMessage &&
                        IN_PROGRESS_STATUSES.has(analysis.status) ? (
                        <div className="mt-1 font-mono text-[11px] text-text-muted truncate">
                          {analysis.stageMessage}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {analysis.isStale ? (
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-outgoing">
                          <span className="h-1.5 w-1.5 rounded-full bg-outgoing" />
                          stale ({statusInfo.label})
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${statusInfo.textClass}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${statusInfo.dotClass}`}
                          />
                          {statusInfo.label}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11px] text-text-muted whitespace-nowrap">
                      {analysis.commitSha
                        ? analysis.commitSha.slice(0, 7)
                        : "—"}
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
