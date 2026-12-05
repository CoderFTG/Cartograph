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
