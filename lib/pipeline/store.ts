import type { SupabaseClient } from "@supabase/supabase-js";
import type { CoverageReport, ParseResult } from "@/lib/parser";

export type PipelineStage = "fetching" | "selecting" | "parsing" | "storing";

export type PipelineStatus =
  | "queued"
  | PipelineStage
  | "completed"
  | "failed";

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ".ts": "typescript",
  ".tsx": "tsx",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "javascript",
  ".jsx": "jsx",
  ".mjs": "javascript",
  ".cjs": "javascript",
};

const BATCH_SIZE = 500;

function extensionToLanguage(extension: string): string {
  return EXTENSION_LANGUAGE_MAP[extension.toLowerCase()] ?? "unknown";
}

async function insertInBatches(
  supabase: SupabaseClient,
  table: "file_roles" | "edges" | "routes",
  rows: Array<Record<string, unknown>>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.from(table).insert(batch);
    if (error) {
      throw new Error(`Failed inserting into ${table}: ${error.message}`);
    }
  }
}

export interface AnalysisStagePatch {
  commit_sha?: string | null;
  failed_stage?: PipelineStage | null;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

/**
 * Updates an analysis row's status and stage_message, which triggers the
 * database Realtime broadcast to subscribers on `analysis:<id>`.
 */
export async function updateAnalysisStage(
  supabase: SupabaseClient,
  analysisId: string,
  status: PipelineStatus,
  stageMessage: string,
  patch: AnalysisStagePatch = {},
): Promise<void> {
  const { error } = await supabase
    .from("analyses")
    .update({
      status,
      stage_message: stageMessage,
      ...patch,
    })
    .eq("id", analysisId);

  if (error) {
    throw new Error(
      `Failed updating analysis ${analysisId} to ${status}: ${error.message}`,
    );
  }
}

export interface StoreParseResultInput {
  analysisId: string;
  organizationId: string;
  commitSha: string;
  parseResult: ParseResult;
  aiClassifiedPaths?: ReadonlySet<string>;
}

/**
 * Persists parsed files, roles, resolved edges, coverage report, and final
 * completion metadata for an analysis.
 */
export async function storeParseResult(
  supabase: SupabaseClient,
  input: StoreParseResultInput,
): Promise<void> {
  const {
    analysisId,
    organizationId,
    commitSha,
    parseResult,
    aiClassifiedPaths,
  } = input;

  const fileRows = parseResult.files.map((file) => ({
    organization_id: organizationId,
    analysis_id: analysisId,
    path: file.path,
    language: extensionToLanguage(file.extension),
    parsed: true,
    skip_reason: null,
    folder: file.folder,
    extension: file.extension,
    line_count: file.lineCount,
    content_hash: file.contentHash,
    fan_in: file.fanIn,
    fan_out: file.fanOut,
  }));

  const fileIdByPath = new Map<string, string>();

  for (let i = 0; i < fileRows.length; i += BATCH_SIZE) {
    const batch = fileRows.slice(i, i + BATCH_SIZE);
    const { data, error } = await supabase
      .from("files")
      .insert(batch)
      .select("id, path")
      .returns<Array<{ id: string; path: string }>>();

    if (error) {
      throw new Error(`Failed inserting into files: ${error.message}`);
    }

    for (const row of data ?? []) {
      fileIdByPath.set(row.path, row.id);
    }
  }

  const roleRows = parseResult.files.flatMap((file) => {
    const fileId = fileIdByPath.get(file.path);
    if (!fileId) {
      return [];
    }
    return [
      {
        organization_id: organizationId,
        analysis_id: analysisId,
        file_id: fileId,
        role: file.role,
        source: aiClassifiedPaths?.has(file.path) ? "ai" : parseResult.adapter,
      },
    ];
  });

  if (roleRows.length > 0) {
    await insertInBatches(supabase, "file_roles", roleRows);
  }

  const edgeRows = parseResult.edges.flatMap((edge) => {
    const sourceFileId = fileIdByPath.get(edge.from);
    const targetFileId = fileIdByPath.get(edge.to);
    if (!sourceFileId || !targetFileId) {
      return [];
    }
    return [
      {
        organization_id: organizationId,
        analysis_id: analysisId,
        source_file_id: sourceFileId,
        target_file_id: targetFileId,
        specifier: edge.to,
        kind: edge.kind,
        resolved: true,
        unresolved_reason: null,
      },
    ];
  });

  if (edgeRows.length > 0) {
    await insertInBatches(supabase, "edges", edgeRows);
  }

  const routeRows = parseResult.routes.flatMap((route) => {
    const fileId = fileIdByPath.get(route.filePath);
    if (!fileId) {
      return [];
    }
    return [
      {
        organization_id: organizationId,
        analysis_id: analysisId,
        file_id: fileId,
        method: route.method,
        path: route.path,
      },
    ];
  });

  if (routeRows.length > 0) {
    await insertInBatches(supabase, "routes", routeRows);
  }

  const coverage: CoverageReport = parseResult.coverage;
  const { error: completeError } = await supabase
    .from("analyses")
    .update({
      status: "completed",
      stage_message: `Completed: ${parseResult.files.length} files, ${parseResult.edges.length} edges`,
      commit_sha: commitSha,
      adapter: parseResult.adapter,
      file_count: parseResult.files.length,
      edge_count: parseResult.edges.length,
      coverage,
      failed_stage: null,
      error_message: null,
      completed_at: new Date().toISOString(),
    })
    .eq("id", analysisId);

  if (completeError) {
    throw new Error(
      `Failed finalizing analysis ${analysisId}: ${completeError.message}`,
    );
  }
}
