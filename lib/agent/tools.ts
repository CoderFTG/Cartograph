import "server-only";
import { createClient } from "@supabase/supabase-js";
import {
  buildParseResultFromRows,
  type RawEdgeRow,
  type RawFileRoleRow,
  type RawFileRow,
  type RawRouteRow,
} from "@/lib/analyses/queries";
import { serverEnv } from "@/lib/env/server";
import { computeFileDetail, computeRepoSummary } from "@/lib/graph/detail";
import {
  DEFAULT_WALK_DEPTH,
  walkGraph,
  type WalkDirection,
} from "@/lib/graph/walk";
import type { CoverageReport, ParseResult } from "@/lib/parser/types";

export type AgentToolName =
  | "summary"
  | "search_files"
  | "list_by_role"
  | "file_neighbors"
  | "walk"
  | "routes";

interface SnapshotPayload {
  error?: string;
  analysis: {
    id: string;
    status: string;
    adapter: string | null;
    coverage: CoverageReport | null;
    completed_at: string | null;
    created_at: string;
    repo_url: string;
  };
  files: RawFileRow[];
  file_roles: RawFileRoleRow[];
  edges: RawEdgeRow[];
  routes: RawRouteRow[];
}

const MAX_SNAPSHOT_ROWS = 5_000;
const SNAPSHOT_CACHE_TTL_MS = 5 * 60 * 1_000;
const SNAPSHOT_CACHE_MAX_ENTRIES = 4;

interface SnapshotCacheEntry {
  expiresAt: number;
  result: Promise<ParseResult | null>;
}

const snapshotCache = new Map<string, SnapshotCacheEntry>();

export type ToolExecutionResult =
  | { ok: true; data: unknown }
  | { ok: false; status: number; error: string };

export class AgentSnapshotLimitError extends Error {
  constructor() {
    super(
      `Analysis exceeds the agent snapshot limit of ${MAX_SNAPSHOT_ROWS} rows per collection.`,
    );
    this.name = "AgentSnapshotLimitError";
  }
}

/**
 * Loads a completed analysis snapshot after the API route verifies the scoped
 * agent credential. The RPC is available only to the server's service_role.
 */
async function loadAgentAnalysisParseResult(
  analysisId: string,
  organizationId: string,
): Promise<ParseResult | null> {
  const serviceRoleKey = serverEnv.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error(
      "Missing required server environment variable: SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  const supabase = createClient(
    serverEnv.NEXT_PUBLIC_SUPABASE_URL,
    serviceRoleKey,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const { data, error } = await supabase
    .rpc("get_agent_analysis_snapshot", {
      p_analysis_id: analysisId,
      p_organization_id: organizationId,
    })
    .maybeSingle<SnapshotPayload>();

  if (error) {
    throw new Error(`Failed loading agent analysis snapshot: ${error.message}`);
  }

  if (data?.error === "analysis_exceeds_agent_snapshot_limit") {
    throw new AgentSnapshotLimitError();
  }

  if (!data || !data.analysis) {
    return null;
  }

  return buildParseResultFromRows({
    rootDir: data.analysis.repo_url ?? "",
    parsedAt: data.analysis.completed_at ?? data.analysis.created_at,
    adapter: data.analysis.adapter ?? "fallback",
    coverage: data.analysis.coverage,
    fileRows: data.files ?? [],
    roleRows: data.file_roles ?? [],
    edgeRows: data.edges ?? [],
    routeRows: data.routes ?? [],
  });
}

export async function getAgentAnalysisParseResult(
  analysisId: string,
  organizationId: string,
): Promise<ParseResult | null> {
  const now = Date.now();
  for (const [key, entry] of snapshotCache) {
    if (entry.expiresAt <= now) snapshotCache.delete(key);
  }

  const cacheKey = JSON.stringify([organizationId, analysisId]);
  const cached = snapshotCache.get(cacheKey);
  if (cached) {
    snapshotCache.delete(cacheKey);
    snapshotCache.set(cacheKey, cached);
    return cached.result;
  }

  const entry: SnapshotCacheEntry = {
    expiresAt: now + SNAPSHOT_CACHE_TTL_MS,
    result: loadAgentAnalysisParseResult(analysisId, organizationId),
  };
  snapshotCache.set(cacheKey, entry);
  if (snapshotCache.size > SNAPSHOT_CACHE_MAX_ENTRIES) {
    const oldestKey = snapshotCache.keys().next().value;
    if (oldestKey) snapshotCache.delete(oldestKey);
  }

  try {
    const result = await entry.result;
    if (!result && snapshotCache.get(cacheKey) === entry) {
      snapshotCache.delete(cacheKey);
    }
    return result;
  } catch (error) {
    if (snapshotCache.get(cacheKey) === entry) {
      snapshotCache.delete(cacheKey);
    }
    throw error;
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function fileBrief(file: ParseResult["files"][number]) {
  return {
    path: file.path,
    folder: file.folder,
    role: file.role,
    lineCount: file.lineCount,
    fanIn: file.fanIn,
    fanOut: file.fanOut,
  };
}

/**
 * Executes one of the six read-only agent tools over a `ParseResult` using
 * the exact same graph functions that power the canvas.
 */
export function executeAgentTool(
  parseResult: ParseResult,
  tool: AgentToolName,
  args: Record<string, unknown>,
): ToolExecutionResult {
  switch (tool) {
    case "summary": {
      const summary = computeRepoSummary(parseResult);
      return {
        ok: true,
        data: {
          repoName: summary.repoName,
          framework: summary.framework,
          fileCount: summary.fileCount,
          importCount: summary.importCount,
          routeCount: summary.routeCount,
          unidentifiedCount: summary.unidentifiedCount,
          mostDependedOn: summary.mostDependedOn.slice(0, 15).map(fileBrief),
          startReadingFiles: summary.startReadingFiles
            .slice(0, 15)
            .map(fileBrief),
        },
      };
    }

    case "search_files": {
      if (typeof args.query !== "string" || args.query.trim().length === 0) {
        return { ok: false, status: 400, error: "query must be a non-empty string." };
      }
      const query = args.query.trim().toLowerCase();
      const limit = clampInt(args.limit, 50, 1, 100);
      const matches = parseResult.files
        .filter((f) => f.path.toLowerCase().includes(query))
        .slice(0, limit)
        .map(fileBrief);
      return {
        ok: true,
        data: {
          query: args.query.trim(),
          totalMatches: parseResult.files.filter((f) =>
            f.path.toLowerCase().includes(query),
          ).length,
          files: matches,
        },
      };
    }

    case "list_by_role": {
      if (typeof args.role !== "string" || args.role.trim().length === 0) {
        return { ok: false, status: 400, error: "role must be a non-empty string." };
      }
      const role = args.role.trim().toLowerCase();
      const limit = clampInt(args.limit, 100, 1, 200);
      const matching = parseResult.files
        .filter((f) => f.role.toLowerCase() === role)
        .sort((a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path));
      return {
        ok: true,
        data: {
          role: args.role.trim(),
          totalMatches: matching.length,
          files: matching.slice(0, limit).map(fileBrief),
        },
      };
    }

    case "file_neighbors": {
      if (typeof args.filePath !== "string" || args.filePath.trim().length === 0) {
        return {
          ok: false,
          status: 400,
          error: "filePath must be a non-empty string.",
        };
      }
      const filePath = args.filePath.trim();
      const filesByPath = new Map(parseResult.files.map((f) => [f.path, f]));
      const detail = computeFileDetail(filePath, filesByPath, parseResult.edges);
      if (!detail) {
        return {
          ok: true,
          data: {
            found: false,
            filePath,
            message: `File not found in analysis: ${filePath}`,
          },
        };
      }
      return {
        ok: true,
        data: {
          found: true,
          file: fileBrief(detail.file),
          dependencies: detail.dependencies,
          dependents: detail.dependents,
        },
      };
    }

    case "walk": {
      if (typeof args.startPath !== "string" || args.startPath.trim().length === 0) {
        return {
          ok: false,
          status: 400,
          error: "startPath must be a non-empty string.",
        };
      }
      const direction = args.direction as WalkDirection;
      if (direction !== "dependents" && direction !== "dependencies") {
        return {
          ok: false,
          status: 400,
          error: "direction must be 'dependents' or 'dependencies'.",
        };
      }
      const startPath = args.startPath.trim();
      const exists = parseResult.files.some((f) => f.path === startPath);
      if (!exists) {
        return {
          ok: true,
          data: {
            found: false,
            startPath,
            message: `File not found in analysis: ${startPath}`,
          },
        };
      }
      const maxDepth = clampInt(args.maxDepth, DEFAULT_WALK_DEPTH, 1, 10);
      const entries = walkGraph(startPath, parseResult.edges, direction, maxDepth);
      return {
        ok: true,
        data: {
          found: true,
          startPath,
          direction,
          maxDepth,
          entries,
        },
      };
    }

    case "routes": {
      const prefix =
        typeof args.pathPrefix === "string" ? args.pathPrefix.trim().toLowerCase() : "";
      const routes = prefix
        ? parseResult.routes.filter((r) => r.path.toLowerCase().startsWith(prefix))
        : parseResult.routes;
      return {
        ok: true,
        data: {
          totalRoutes: routes.length,
          routes,
        },
      };
    }
  }
}
