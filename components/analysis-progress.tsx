"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  IN_PROGRESS_STATUSES,
  TERMINAL_STATUSES,
  isAnalysisStale,
  type AnalysisDetail,
  type AnalysisStatus,
} from "@/lib/analyses/types";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

const PIPELINE_STAGES: Array<{ key: AnalysisStatus; label: string }> = [
  { key: "fetching", label: "fetch" },
  { key: "selecting", label: "select" },
  { key: "parsing", label: "parse" },
  { key: "storing", label: "store" },
];

interface StageBroadcastPayload {
  stage?: AnalysisStatus;
  message?: string;
  failed_stage?: string | null;
  error_message?: string | null;
}

export function AnalysisProgress({
  initialAnalysis,
}: {
  initialAnalysis: AnalysisDetail;
}) {
  const { getToken } = useAuth();
  const router = useRouter();
  const [liveUpdate, setLiveUpdate] = useState<{
    status: AnalysisStatus;
    stageMessage: string;
    failedStage: string | null;
    errorMessage: string | null;
    updatedAt: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const status = TERMINAL_STATUSES.has(initialAnalysis.status)
    ? initialAnalysis.status
    : (liveUpdate?.status ?? initialAnalysis.status);
  const stageMessage =
    liveUpdate?.stageMessage ??
    initialAnalysis.stageMessage ??
    "Waiting to start…";
  const failedStage =
    liveUpdate !== null ? liveUpdate.failedStage : initialAnalysis.failedStage;
  const errorMessage =
    liveUpdate !== null
      ? liveUpdate.errorMessage
      : initialAnalysis.errorMessage;
  const lastUpdatedAt = liveUpdate?.updatedAt ?? initialAnalysis.updatedAt;
  const isStale =
    nowMs === null
      ? liveUpdate !== null
        ? false
        : initialAnalysis.isStale
      : isAnalysisStale(status, lastUpdatedAt, nowMs);

  useEffect(() => {
    if (!IN_PROGRESS_STATUSES.has(status)) {
      return;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [status]);

  useEffect(() => {
    if (!IN_PROGRESS_STATUSES.has(initialAnalysis.status)) {
      return;
    }

    const supabase = createBrowserSupabaseClient(() => getToken());
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    void (async () => {
      const token = await getToken();
      if (cancelled || !token) {
        return;
      }
      await supabase.realtime.setAuth(token);
      if (cancelled) {
        return;
      }

      channel = supabase
        .channel(`analysis:${initialAnalysis.id}`, {
          config: { private: true },
        })
        .on("broadcast", { event: "stage" }, (msg) => {
          const payload = (msg.payload ?? {}) as StageBroadcastPayload;
          if (!payload.stage) {
            return;
          }

          setLiveUpdate({
            status: payload.stage,
            stageMessage:
              payload.message ??
              initialAnalysis.stageMessage ??
              "Working…",
            failedStage: payload.failed_stage ?? null,
            errorMessage: payload.error_message ?? null,
            updatedAt: new Date().toISOString(),
          });

          if (payload.stage === "completed") {
            router.refresh();
          }
        })
        .subscribe(async (subStatus) => {
          if (subStatus !== "SUBSCRIBED" || cancelled) {
            return;
          }

          const { data } = await supabase
            .from("analyses")
            .select(
              "status, stage_message, failed_stage, error_message, updated_at",
            )
            .eq("id", initialAnalysis.id)
            .maybeSingle<{
              status: AnalysisStatus;
              stage_message: string | null;
              failed_stage: string | null;
              error_message: string | null;
              updated_at: string;
            }>();

          if (cancelled || !data) {
            return;
          }

          setLiveUpdate((prev) => {
            const prevUpdated = prev?.updatedAt ?? initialAnalysis.updatedAt;
            if (
              TERMINAL_STATUSES.has(data.status) ||
              new Date(data.updated_at).getTime() >=
                new Date(prevUpdated).getTime()
            ) {
              return {
                status: data.status,
                stageMessage:
                  data.stage_message ??
                  initialAnalysis.stageMessage ??
                  "Working…",
                failedStage: data.failed_stage,
                errorMessage: data.error_message,
                updatedAt: data.updated_at,
              };
            }
            return prev;
          });

          if (data.status === "completed") {
            router.refresh();
          }
        });
    })();

    return () => {
      cancelled = true;
      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [
    getToken,
    initialAnalysis.id,
    initialAnalysis.stageMessage,
    initialAnalysis.status,
    initialAnalysis.updatedAt,
    router,
  ]);

  const activeIndex = PIPELINE_STAGES.findIndex((s) => s.key === status);
  const failedIndex = failedStage
    ? PIPELINE_STAGES.findIndex((s) => s.key === failedStage)
    : -1;

  return (
    <div className="h-full flex items-center justify-center p-6">
      <div className="max-w-lg w-full border border-border bg-surface rounded p-4 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-xs font-medium text-text truncate">
              {initialAnalysis.project?.name ?? "Repository analysis"}
            </div>
            {initialAnalysis.project?.repoUrl ? (
              <div className="font-mono text-[11px] text-text-subtle truncate">
                {initialAnalysis.project.repoUrl}
              </div>
            ) : null}
          </div>
          <Link
            href="/workspace"
            className="font-mono text-[11px] text-accent hover:underline shrink-0"
          >
            ← All analyses
          </Link>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {PIPELINE_STAGES.map((stage, idx) => {
            const isFailedHere = status === "failed" && idx === failedIndex;
            const isDone =
              status === "completed" ||
              (activeIndex !== -1 && idx < activeIndex) ||
              (status === "failed" && failedIndex !== -1 && idx < failedIndex);
            const isCurrent = status === stage.key;

            let borderClass = "border-border text-text-subtle";
            if (isFailedHere) {
              borderClass = "border-outgoing text-outgoing bg-outgoing/5";
            } else if (isCurrent) {
              borderClass = "border-accent text-accent bg-accent/5";
            } else if (isDone) {
              borderClass = "border-incoming/50 text-incoming";
            }

            return (
              <div
                key={stage.key}
                className={`border rounded px-2 py-1.5 font-mono text-[11px] flex items-center justify-between ${borderClass}`}
              >
                <span>{stage.label}</span>
                <span>
                  {isFailedHere
                    ? "×"
                    : isDone
                      ? "✓"
                      : isCurrent
                        ? "…"
                        : ""}
                </span>
              </div>
            );
          })}
        </div>

        {status === "failed" ? (
          <div className="border border-outgoing/40 bg-bg rounded p-3 space-y-1">
            <div className="font-mono text-[11px] uppercase tracking-wider text-outgoing">
              Failed{failedStage ? ` in ${failedStage}` : ""}
            </div>
            <p className="font-mono text-xs text-text break-words">
              {errorMessage ?? stageMessage}
            </p>
          </div>
        ) : (
          <div className="border border-border bg-bg rounded p-3 space-y-1">
            <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-text-subtle">
              <span>Stage: {status}</span>
              {isStale ? (
                <span className="text-outgoing">stale</span>
              ) : null}
            </div>
            <p className="font-mono text-xs text-text-muted break-words">
              {stageMessage}
            </p>
            {isStale ? (
              <p className="font-mono text-[11px] text-outgoing pt-1">
                No stage update received in over 5 minutes. This run may have
                stopped before completing.
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
