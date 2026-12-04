import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type AnalysisStatus =
  | "queued"
  | "cloning"
  | "parsing"
  | "completed"
  | "failed";

export interface DashboardAnalysis {
  id: string;
  status: AnalysisStatus;
  commitSha: string | null;
  fileCount: number;
  edgeCount: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  project: {
    id: string;
    name: string;
    repoUrl: string;
    defaultBranch: string;
  } | null;
}

export interface DashboardAnalysesResult {
  analyses: DashboardAnalysis[];
  error: string | null;
}

interface RawAnalysisRow {
  id: string;
  status: AnalysisStatus;
  commit_sha: string | null;
  file_count: number;
  edge_count: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  projects:
    | {
        id: string;
        name: string;
        repo_url: string;
        default_branch: string;
      }
    | Array<{
        id: string;
        name: string;
        repo_url: string;
        default_branch: string;
      }>
    | null;
}

/**
 * Fetches analyses visible to the active Clerk session token.
 * Intentionally contains no organization_id filter: row-level security
 * enforces tenant isolation in Postgres using the token's org claim.
 */
export async function listDashboardAnalyses(): Promise<DashboardAnalysesResult> {
  const supabase = createServerSupabaseClient();

  const { data, error } = await supabase
    .from("analyses")
    .select(
      "id, status, commit_sha, file_count, edge_count, error_message, started_at, completed_at, created_at, projects(id, name, repo_url, default_branch)",
    )
    .order("created_at", { ascending: false })
    .limit(50)
    .returns<RawAnalysisRow[]>();

  if (error) {
    return { analyses: [], error: error.message };
  }

  const analyses: DashboardAnalysis[] = (data ?? []).map((row) => {
    const rawProject = Array.isArray(row.projects)
      ? (row.projects[0] ?? null)
      : row.projects;

    return {
      id: row.id,
      status: row.status,
      commitSha: row.commit_sha,
      fileCount: row.file_count,
      edgeCount: row.edge_count,
      errorMessage: row.error_message,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      createdAt: row.created_at,
      project: rawProject
        ? {
            id: rawProject.id,
            name: rawProject.name,
            repoUrl: rawProject.repo_url,
            defaultBranch: rawProject.default_branch,
          }
        : null,
    };
  });

  return { analyses, error: null };
}
