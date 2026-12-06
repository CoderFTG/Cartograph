import fs from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyFileRole, UNIDENTIFIED_ROLES } from "@/lib/ai/classify";
import { isAiConfigured } from "@/lib/ai/client";
import {
  DEFAULT_ADAPTERS,
  parseRepository,
  selectAdapter,
  walkRepository,
} from "@/lib/parser";
import { type FetchedRepository, fetchGitHubArchive } from "./github";
import {
  type PipelineStage,
  storeParseResult,
  updateAnalysisStage,
} from "./store";

export interface RunAnalysisPipelineInput {
  supabase: SupabaseClient;
  analysisId: string;
  organizationId: string;
  repoUrl: string;
}

export interface RunAnalysisPipelineResult {
  ok: boolean;
  commitSha?: string;
  fileCount?: number;
  edgeCount?: number;
  failedStage?: PipelineStage;
  errorMessage?: string;
}

/**
 * Executes the full fetch -> select -> parse -> store pipeline for a queued
 * analysis row. Any thrown error is caught at the top and recorded on the
 * analysis row with `status = 'failed'` and the stage where it failed.
 */
export async function runAnalysisPipeline(
  input: RunAnalysisPipelineInput,
): Promise<RunAnalysisPipelineResult> {
  const { supabase, analysisId, organizationId, repoUrl } = input;
  let currentStage: PipelineStage = "fetching";
  let fetched: FetchedRepository | null = null;

  try {
    currentStage = "fetching";
    await updateAnalysisStage(
      supabase,
      analysisId,
      "fetching",
      `Fetching archive for ${repoUrl}...`,
      { started_at: new Date().toISOString() },
    );

    fetched = await fetchGitHubArchive(repoUrl);

    const { data: analysisRow } = await supabase
      .from("analyses")
      .select("project_id")
      .eq("id", analysisId)
      .maybeSingle<{ project_id: string }>();

    if (analysisRow?.project_id) {
      await supabase
        .from("projects")
        .update({ default_branch: fetched.defaultBranch })
        .eq("id", analysisRow.project_id);
    }

    currentStage = "selecting";
    await updateAnalysisStage(
      supabase,
      analysisId,
      "selecting",
      `Selecting adapter and source files at ${fetched.commitSha.slice(0, 7)}...`,
      { commit_sha: fetched.commitSha },
    );

    const walkResult = walkRepository(fetched.repoDir);
    const adapter = selectAdapter(DEFAULT_ADAPTERS, {
      rootDir: fetched.repoDir,
      files: walkResult.sourceFiles.map((f) => f.path),
    });

    currentStage = "parsing";
    await updateAnalysisStage(
      supabase,
      analysisId,
      "parsing",
      `Parsing ${walkResult.sourceFiles.length} source files (${adapter.name})...`,
    );

    const parseResult = parseRepository(fetched.repoDir, {
      adapters: [adapter],
    });

    const aiClassifiedPaths = new Set<string>();
    if (isAiConfigured()) {
      const unidentified = parseResult.files
        .filter((f) => UNIDENTIFIED_ROLES.has(f.role))
        .slice(0, 30);

      if (unidentified.length > 0) {
        const importsByFile = new Map<string, string[]>();
        const importedByFile = new Map<string, string[]>();
        for (const edge of parseResult.edges) {
          const out = importsByFile.get(edge.from) ?? [];
          out.push(edge.to);
          importsByFile.set(edge.from, out);

          const inc = importedByFile.get(edge.to) ?? [];
          inc.push(edge.from);
          importedByFile.set(edge.to, inc);
        }

        const CONCURRENCY = 5;
        for (let i = 0; i < unidentified.length; i += CONCURRENCY) {
          const batch = unidentified.slice(i, i + CONCURRENCY);
          const repoDir = fetched.repoDir;
          await Promise.all(
            batch.map(async (file) => {
              try {
                const content = await fs.readFile(
                  path.join(repoDir, file.path),
                  "utf8",
                );
                const result = await classifyFileRole({
                  supabase,
                  organizationId,
                  analysisId,
                  fileId: null,
                  filePath: file.path,
                  contentHash: file.contentHash,
                  content,
                  imports: importsByFile.get(file.path) ?? [],
                  importedBy: importedByFile.get(file.path) ?? [],
                });
                if (result) {
                  file.role = result.role;
                  aiClassifiedPaths.add(file.path);
                }
              } catch {
                // Role classification is best-effort and must not fail parsing.
              }
            }),
          );
        }
      }
    }

    currentStage = "storing";
    await updateAnalysisStage(
      supabase,
      analysisId,
      "storing",
      `Storing ${parseResult.files.length} files and ${parseResult.edges.length} edges...`,
    );

    await storeParseResult(supabase, {
      analysisId,
      organizationId,
      commitSha: fetched.commitSha,
      parseResult,
      aiClassifiedPaths,
    });

    return {
      ok: true,
      commitSha: fetched.commitSha,
      fileCount: parseResult.files.length,
      edgeCount: parseResult.edges.length,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Analysis failed unexpectedly.";

    try {
      await updateAnalysisStage(
        supabase,
        analysisId,
        "failed",
        `Failed during ${currentStage}: ${message}`,
        {
          failed_stage: currentStage,
          error_message: message,
          completed_at: new Date().toISOString(),
        },
      );
    } catch (recordError) {
      console.error(
        `Failed to record failure state for analysis ${analysisId}:`,
        recordError,
      );
    }

    return {
      ok: false,
      commitSha: fetched?.commitSha,
      failedStage: currentStage,
      errorMessage: message,
    };
  } finally {
    if (fetched) {
      await fetched.cleanup();
    }
  }
}
