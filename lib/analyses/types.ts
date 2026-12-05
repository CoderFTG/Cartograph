import type { CoverageReport } from "@/lib/parser/types";

export type AnalysisStatus =
  | "queued"
  | "fetching"
  | "selecting"
  | "parsing"
  | "storing"
  | "completed"
  | "failed";

export const IN_PROGRESS_STATUSES: ReadonlySet<AnalysisStatus> = new Set([
  "queued",
  "fetching",
  "selecting",
  "parsing",
  "storing",
]);

export const TERMINAL_STATUSES: ReadonlySet<AnalysisStatus> = new Set([
  "completed",
  "failed",
]);

/** Unfinished runs with no update for 5 minutes are surfaced as stale. */
export const STALE_RUN_THRESHOLD_MS = 5 * 60 * 1000;

export function isAnalysisInProgress(status: AnalysisStatus): boolean {
  return IN_PROGRESS_STATUSES.has(status);
}

export function isAnalysisStale(
  status: AnalysisStatus,
  updatedAt: string,
  nowMs: number = Date.now(),
): boolean {
  if (!isAnalysisInProgress(status)) {
    return false;
  }
  const updatedMs = new Date(updatedAt).getTime();
  if (Number.isNaN(updatedMs)) {
    return false;
  }
  return nowMs - updatedMs > STALE_RUN_THRESHOLD_MS;
}

export interface DashboardAnalysis {
  id: string;
  status: AnalysisStatus;
  stageMessage: string | null;
  failedStage: string | null;
  commitSha: string | null;
  fileCount: number;
  edgeCount: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  createdAt: string;
  isStale: boolean;
  project: {
    id: string;
    name: string;
    repoUrl: string;
    defaultBranch: string;
  } | null;
}

export interface AnalysisDetail {
  id: string;
  status: AnalysisStatus;
  stageMessage: string | null;
  failedStage: string | null;
  commitSha: string | null;
  adapter: string | null;
  fileCount: number;
  edgeCount: number;
  errorMessage: string | null;
  coverage: CoverageReport | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  createdAt: string;
  isStale: boolean;
  project: {
    id: string;
    name: string;
    repoUrl: string;
    defaultBranch: string;
  } | null;
}
