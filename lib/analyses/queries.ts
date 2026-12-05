import "server-only";
import type {
  CoverageReport,
  EdgeKind,
  ParseResult,
  ParsedEdge,
  ParsedFile,
  ParsedRoute,
} from "@/lib/parser/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  IN_PROGRESS_STATUSES,
  type AnalysisDetail,
  type AnalysisStatus,
  type DashboardAnalysis,
} from "./types";

export {
  IN_PROGRESS_STATUSES,
  type AnalysisDetail,
  type AnalysisStatus,
  type DashboardAnalysis,
};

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

export interface DashboardAnalysesResult {
  analyses: DashboardAnalysis[];
  error: string | null;
}

interface RawAnalysisRow {
  id: string;
  status: AnalysisStatus;
  stage_message: string | null;
  failed_stage: string | null;
  commit_sha: string | null;
  file_count: number;
  edge_count: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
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
      "id, status, stage_message, failed_stage, commit_sha, file_count, edge_count, error_message, started_at, completed_at, updated_at, created_at, projects(id, name, repo_url, default_branch)",
    )
    .order("created_at", { ascending: false })
    .limit(50)
    .returns<RawAnalysisRow[]>();

  if (error) {
    return { analyses: [], error: error.message };
  }

  const nowMs = Date.now();
  const analyses: DashboardAnalysis[] = (data ?? []).map((row) => {
    const rawProject = Array.isArray(row.projects)
      ? (row.projects[0] ?? null)
      : row.projects;
    const updatedAt = row.updated_at || row.started_at || row.created_at;

    return {
      id: row.id,
      status: row.status,
      stageMessage: row.stage_message,
      failedStage: row.failed_stage,
      commitSha: row.commit_sha,
      fileCount: row.file_count,
      edgeCount: row.edge_count,
      errorMessage: row.error_message,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      updatedAt,
      createdAt: row.created_at,
      isStale: isAnalysisStale(row.status, updatedAt, nowMs),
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

interface RawAnalysisDetailRow extends RawAnalysisRow {
  adapter: string | null;
  coverage: CoverageReport | null;
}

/**
 * Fetches a single analysis record by ID (RLS enforces org ownership).
 */
export async function getAnalysisById(
  analysisId: string,
): Promise<AnalysisDetail | null> {
  const supabase = createServerSupabaseClient();

  const { data, error } = await supabase
    .from("analyses")
    .select(
      "id, status, stage_message, failed_stage, commit_sha, adapter, file_count, edge_count, error_message, coverage, started_at, completed_at, updated_at, created_at, projects(id, name, repo_url, default_branch)",
    )
    .eq("id", analysisId)
    .maybeSingle<RawAnalysisDetailRow>();

  if (error || !data) {
    return null;
  }

  const rawProject = Array.isArray(data.projects)
    ? (data.projects[0] ?? null)
    : data.projects;
  const updatedAt = data.updated_at || data.started_at || data.created_at;

  return {
    id: data.id,
    status: data.status,
    stageMessage: data.stage_message,
    failedStage: data.failed_stage,
    commitSha: data.commit_sha,
    adapter: data.adapter,
    fileCount: data.file_count,
    edgeCount: data.edge_count,
    errorMessage: data.error_message,
    coverage: data.coverage,
    startedAt: data.started_at,
    completedAt: data.completed_at,
    updatedAt,
    createdAt: data.created_at,
    isStale: isAnalysisStale(data.status, updatedAt),
    project: rawProject
      ? {
          id: rawProject.id,
          name: rawProject.name,
          repoUrl: rawProject.repo_url,
          defaultBranch: rawProject.default_branch,
        }
      : null,
  };
}

interface RawFileRow {
  id: string;
  path: string;
  folder: string;
  extension: string;
  line_count: number;
  content_hash: string;
  fan_in: number;
  fan_out: number;
}

interface RawFileRoleRow {
  file_id: string;
  role: string;
}

interface RawEdgeRow {
  source_file_id: string;
  target_file_id: string | null;
  kind: EdgeKind;
  resolved: boolean;
}

interface RawRouteRow {
  file_id: string;
  method: string;
  path: string;
}

const EMPTY_COVERAGE: CoverageReport = {
  files: {
    found: 0,
    parsed: 0,
    skipped: 0,
    skippedByReason: {},
    skippedExamples: [],
    skippedDirectories: [],
  },
  imports: {
    total: 0,
    resolved: 0,
    external: 0,
    excluded: 0,
    unresolved: 0,
    byKind: {
      import: { total: 0, resolved: 0, external: 0, excluded: 0, unresolved: 0 },
      "re-export": {
        total: 0,
        resolved: 0,
        external: 0,
        excluded: 0,
        unresolved: 0,
      },
      "dynamic-import": {
        total: 0,
        resolved: 0,
        external: 0,
        excluded: 0,
        unresolved: 0,
      },
      require: {
        total: 0,
        resolved: 0,
        external: 0,
        excluded: 0,
        unresolved: 0,
      },
    },
    externalByReason: {},
    excludedByReason: {},
    unresolvedByReason: {},
    unresolvedExamples: [],
  },
  warnings: [],
};

/**
 * Reconstructs a `ParseResult` from stored Postgres rows for a completed analysis.
 */
export async function getAnalysisParseResult(
  analysis: AnalysisDetail,
): Promise<ParseResult> {
  const supabase = createServerSupabaseClient();

  const [filesRes, rolesRes, edgesRes, routesRes] = await Promise.all([
    supabase
      .from("files")
      .select(
        "id, path, folder, extension, line_count, content_hash, fan_in, fan_out",
      )
      .eq("analysis_id", analysis.id)
      .order("path", { ascending: true })
      .limit(10000)
      .returns<RawFileRow[]>(),
    supabase
      .from("file_roles")
      .select("file_id, role")
      .eq("analysis_id", analysis.id)
      .limit(10000)
      .returns<RawFileRoleRow[]>(),
    supabase
      .from("edges")
      .select("source_file_id, target_file_id, kind, resolved")
      .eq("analysis_id", analysis.id)
      .eq("resolved", true)
      .limit(50000)
      .returns<RawEdgeRow[]>(),
    supabase
      .from("routes")
      .select("file_id, method, path")
      .eq("analysis_id", analysis.id)
      .order("path", { ascending: true })
      .limit(10000)
      .returns<RawRouteRow[]>(),
  ]);

  if (filesRes.error) {
    throw new Error(`Failed loading files: ${filesRes.error.message}`);
  }
  if (rolesRes.error) {
    throw new Error(`Failed loading file roles: ${rolesRes.error.message}`);
  }
  if (edgesRes.error) {
    throw new Error(`Failed loading edges: ${edgesRes.error.message}`);
  }
  if (routesRes.error) {
    throw new Error(`Failed loading routes: ${routesRes.error.message}`);
  }

  const roleByFileId = new Map<string, string>();
  for (const r of rolesRes.data ?? []) {
    roleByFileId.set(r.file_id, r.role);
  }

  const pathByFileId = new Map<string, string>();
  const folderSet = new Set<string>();

  const files: ParsedFile[] = (filesRes.data ?? []).map((row) => {
    pathByFileId.set(row.id, row.path);
    folderSet.add(row.folder);
    return {
      path: row.path,
      folder: row.folder,
      extension: row.extension,
      lineCount: row.line_count,
      contentHash: row.content_hash,
      role: roleByFileId.get(row.id) ?? "module",
      fanIn: row.fan_in,
      fanOut: row.fan_out,
    };
  });

  const edges: ParsedEdge[] = [];
  for (const row of edgesRes.data ?? []) {
    if (!row.target_file_id) {
      continue;
    }
    const from = pathByFileId.get(row.source_file_id);
    const to = pathByFileId.get(row.target_file_id);
    if (!from || !to) {
      continue;
    }
    edges.push({ from, to, kind: row.kind });
  }

  const routes: ParsedRoute[] = [];
  for (const row of routesRes.data ?? []) {
    const filePath = pathByFileId.get(row.file_id);
    if (!filePath) {
      continue;
    }
    routes.push({ method: row.method, path: row.path, filePath });
  }
  routes.sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.method.localeCompare(b.method) ||
      a.filePath.localeCompare(b.filePath),
  );

  return {
    schemaVersion: 1,
    rootDir: analysis.project?.repoUrl ?? "",
    parsedAt: analysis.completedAt ?? analysis.createdAt,
    adapter: analysis.adapter ?? "fallback",
    folders: Array.from(folderSet).sort(),
    files,
    edges,
    routes,
    coverage: analysis.coverage ?? EMPTY_COVERAGE,
  };
}
