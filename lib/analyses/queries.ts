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
  STALE_RUN_THRESHOLD_MS,
  isAnalysisInProgress,
  isAnalysisStale,
  type AnalysisDetail,
  type AnalysisStatus,
  type DashboardAnalysis,
} from "./types";

export {
  IN_PROGRESS_STATUSES,
  STALE_RUN_THRESHOLD_MS,
  isAnalysisInProgress,
  isAnalysisStale,
  type AnalysisDetail,
  type AnalysisStatus,
  type DashboardAnalysis,
};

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

export interface RawFileRow {
  id: string;
  path: string;
  folder: string;
  extension: string;
  line_count: number;
  content_hash: string;
  fan_in: number;
  fan_out: number;
}

export interface RawFileRoleRow {
  file_id: string;
  role: string;
}

export interface RawEdgeRow {
  source_file_id: string;
  target_file_id: string | null;
  kind: EdgeKind;
  resolved: boolean;
}

export interface RawRouteRow {
  file_id: string;
  method: string;
  path: string;
}

export interface ParseResultBuildInput {
  rootDir: string;
  parsedAt: string;
  adapter: string;
  coverage: CoverageReport | null;
  fileRows: RawFileRow[];
  roleRows: RawFileRoleRow[];
  edgeRows: RawEdgeRow[];
  routeRows: RawRouteRow[];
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

const QUERY_PAGE_SIZE = 1000;

async function fetchAllAnalysisRows<T>(
  label: string,
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const to = from + QUERY_PAGE_SIZE - 1;
    const { data, error } = await fetchPage(from, to);
    if (error) {
      throw new Error(`Failed loading ${label}: ${error.message}`);
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length < QUERY_PAGE_SIZE) {
      return rows;
    }
    from += QUERY_PAGE_SIZE;
  }
}

/**
 * Reconstructs a `ParseResult` from raw Postgres rows.
 */
export function buildParseResultFromRows(
  input: ParseResultBuildInput,
): ParseResult {
  const roleByFileId = new Map<string, string>();
  for (const r of input.roleRows) {
    roleByFileId.set(r.file_id, r.role);
  }

  const pathByFileId = new Map<string, string>();
  const folderSet = new Set<string>();

  const files: ParsedFile[] = input.fileRows.map((row) => {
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
  for (const row of input.edgeRows) {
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
  for (const row of input.routeRows) {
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
    rootDir: input.rootDir,
    parsedAt: input.parsedAt,
    adapter: input.adapter,
    folders: Array.from(folderSet).sort(),
    files,
    edges,
    routes,
    coverage: input.coverage ?? EMPTY_COVERAGE,
  };
}

/**
 * Reconstructs a `ParseResult` from stored Postgres rows for a completed analysis.
 */
export async function getAnalysisParseResult(
  analysis: AnalysisDetail,
): Promise<ParseResult> {
  const supabase = createServerSupabaseClient();

  const [fileRows, roleRows, edgeRows, routeRows] = await Promise.all([
    fetchAllAnalysisRows<RawFileRow>("files", (from, to) =>
      supabase
        .from("files")
        .select(
          "id, path, folder, extension, line_count, content_hash, fan_in, fan_out",
        )
        .eq("analysis_id", analysis.id)
        .order("path", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
        .returns<RawFileRow[]>(),
    ),
    fetchAllAnalysisRows<RawFileRoleRow>("file roles", (from, to) =>
      supabase
        .from("file_roles")
        .select("file_id, role")
        .eq("analysis_id", analysis.id)
        .order("id", { ascending: true })
        .range(from, to)
        .returns<RawFileRoleRow[]>(),
    ),
    fetchAllAnalysisRows<RawEdgeRow>("edges", (from, to) =>
      supabase
        .from("edges")
        .select("source_file_id, target_file_id, kind, resolved")
        .eq("analysis_id", analysis.id)
        .eq("resolved", true)
        .order("id", { ascending: true })
        .range(from, to)
        .returns<RawEdgeRow[]>(),
    ),
    fetchAllAnalysisRows<RawRouteRow>("routes", (from, to) =>
      supabase
        .from("routes")
        .select("file_id, method, path")
        .eq("analysis_id", analysis.id)
        .order("path", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
        .returns<RawRouteRow[]>(),
    ),
  ]);

  return buildParseResultFromRows({
    rootDir: analysis.project?.repoUrl ?? "",
    parsedAt: analysis.completedAt ?? analysis.createdAt,
    adapter: analysis.adapter ?? "fallback",
    coverage: analysis.coverage,
    fileRows,
    roleRows,
    edgeRows,
    routeRows,
  });
}
