import "./load-env";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Run } from "langsmith";
import { evaluate, type EvaluationResult } from "langsmith/evaluation";
import { getLangSmithClient } from "@/lib/ai/client";
import { findAbsentFileReferences } from "@/lib/ai/explain";
import { serverEnv } from "@/lib/env/server";

export const INVENTED_PATHS_FEEDBACK_KEY = "no_invented_paths";
export const INVENTED_PATHS_DATASET_NAME = "cartograph-invented-paths";

export interface InventedPathCheckResult {
  passed: boolean;
  score: number;
  inventedPaths: string[];
  allowedCount: number;
}

/**
 * Deterministic set-membership check: every path-shaped token in `summary`
 * must belong to `allowedPaths` (the exact paths handed to the model).
 */
export function checkInventedPaths(
  summary: string,
  allowedPaths: Iterable<string>,
): InventedPathCheckResult {
  const allowedSet = new Set<string>();
  for (const p of allowedPaths) {
    if (typeof p === "string" && p.length > 0) {
      allowedSet.add(p.replace(/^\.\//, "").replace(/^\/+/, ""));
    }
  }

  const inventedPaths = findAbsentFileReferences(summary, allowedSet);
  const passed = inventedPaths.length === 0;
  return {
    passed,
    score: passed ? 1 : 0,
    inventedPaths,
    allowedCount: allowedSet.size,
  };
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function extractAllowedPathsFromInputs(
  runName: string,
  inputs: Record<string, unknown>,
): string[] | null {
  if (runName === "explain_file") {
    const filePath =
      typeof inputs.filePath === "string" ? [inputs.filePath] : [];
    const imports = asStringArray(inputs.imports);
    const importedBy = asStringArray(inputs.importedBy);
    return [...filePath, ...imports, ...importedBy];
  }

  if (runName === "explain_folder") {
    const files = Array.isArray(inputs.files)
      ? inputs.files
          .filter(
            (f): f is { path: string; fanIn?: unknown } =>
              Boolean(f) &&
              typeof f === "object" &&
              typeof (f as { path?: unknown }).path === "string",
          )
          .map((f) => ({
            path: f.path,
            fanIn: typeof f.fanIn === "number" ? f.fanIn : 0,
          }))
          .sort((a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path))
          .slice(0, 60)
          .map((f) => f.path)
      : [];
    const incomingFrom = asStringArray(inputs.incomingFrom).slice(0, 30);
    const outgoingTo = asStringArray(inputs.outgoingTo).slice(0, 30);
    return [...files, ...incomingFrom, ...outgoingTo];
  }

  if (Array.isArray(inputs.allowedPaths)) {
    return asStringArray(inputs.allowedPaths);
  }

  return null;
}

function extractTargetLabel(inputs: Record<string, unknown>): string {
  if (typeof inputs.filePath === "string") return inputs.filePath;
  if (typeof inputs.folderId === "string") {
    return inputs.folderId === "." ? "(root)" : inputs.folderId;
  }
  return "(unknown target)";
}

function extractSummaryFromOutputs(
  outputs: Record<string, unknown> | undefined,
): string | null {
  if (!outputs) return null;
  if (typeof outputs.summary === "string") return outputs.summary;
  if (typeof outputs.output === "string") return outputs.output;
  return null;
}

async function runLiveEvaluation(options: {
  limit: number;
  dryRun: boolean;
}): Promise<void> {
  const client = getLangSmithClient();
  if (!client) {
    throw new Error(
      "Missing LANGSMITH_API_KEY in .env.local. Live evaluation requires LangSmith.",
    );
  }

  const runs: Run[] = [];
  for await (const run of client.listRuns({
    projectName: serverEnv.LANGSMITH_PROJECT,
    isRoot: true,
    filter: 'or(eq(name, "explain_file"), eq(name, "explain_folder"))',
    limit: options.limit,
  })) {
    runs.push(run);
  }

  if (runs.length === 0) {
    console.log(
      `No recent explain_file or explain_folder runs found in project "${serverEnv.LANGSMITH_PROJECT}".`,
    );
    return;
  }

  let checked = 0;
  let passedCount = 0;
  const failures: Array<{
    runId: string;
    target: string;
    name: string;
    inventedPaths: string[];
    runUrl: string;
  }> = [];

  for (const run of runs) {
    const inputs = (run.inputs ?? {}) as Record<string, unknown>;
    const summary = extractSummaryFromOutputs(
      run.outputs as Record<string, unknown> | undefined,
    );
    const allowedPaths = extractAllowedPathsFromInputs(run.name, inputs);

    if (!summary || !allowedPaths) {
      continue;
    }

    const result = checkInventedPaths(summary, allowedPaths);
    checked += 1;
    if (result.passed) {
      passedCount += 1;
    } else {
      let runUrl = run.id;
      try {
        runUrl = await client.getRunUrl({ run });
      } catch {
        // Fallback to run.id if URL resolution fails.
      }
      failures.push({
        runId: run.id,
        target: extractTargetLabel(inputs),
        name: run.name,
        inventedPaths: result.inventedPaths,
        runUrl,
      });
    }

    if (!options.dryRun) {
      await client.createFeedback(run.id, INVENTED_PATHS_FEEDBACK_KEY, {
        score: result.score,
        value: result.passed ? "pass" : "fail",
        comment: result.passed
          ? `All path tokens matched the ${result.allowedCount} allowed paths.`
          : `Invented paths: ${result.inventedPaths.join(", ")}`,
      });
    }
  }

  if (checked === 0) {
    console.log(
      `Found ${runs.length} runs, but none had completed outputs to check.`,
    );
    return;
  }

  const pct = ((passedCount / checked) * 100).toFixed(1);
  console.log(
    `Invented-path check (live): ${passedCount}/${checked} passed (${pct}%)${options.dryRun ? " [dry-run]" : " [feedback posted to LangSmith]"}`,
  );

  if (failures.length > 0) {
    console.log("\nFlagged failures:");
    for (const f of failures) {
      console.log(
        `  - [${f.name}] ${f.target} -> invented: ${f.inventedPaths.join(", ")} (${f.runUrl})`,
      );
    }
    process.exitCode = 1;
  }
}

async function runSpliceCheck(splicedPath: string): Promise<void> {
  const client = getLangSmithClient();
  let targetLabel = "lib/ai/client.ts";
  let allowedPaths = ["lib/ai/client.ts", "lib/env/server.ts"];
  let baseSummary =
    "This module constructs the single traced OpenAI client using `lib/env/server.ts`.";

  if (client) {
    for await (const run of client.listRuns({
      projectName: serverEnv.LANGSMITH_PROJECT,
      isRoot: true,
      filter: 'or(eq(name, "explain_file"), eq(name, "explain_folder"))',
      limit: 5,
    })) {
      const inputs = (run.inputs ?? {}) as Record<string, unknown>;
      const summary = extractSummaryFromOutputs(
        run.outputs as Record<string, unknown> | undefined,
      );
      const allowed = extractAllowedPathsFromInputs(run.name, inputs);
      if (summary && allowed) {
        targetLabel = extractTargetLabel(inputs);
        allowedPaths = allowed;
        baseSummary = summary;
        break;
      }
    }
  }

  const splicedSummary = `${baseSummary}\n\nIt also delegates formatting to \`${splicedPath}\`.`;
  const result = checkInventedPaths(splicedSummary, allowedPaths);

  console.log(`Splice test on: ${targetLabel}`);
  console.log(`Spliced token:  ${splicedPath}`);
  console.log(`Passed:         ${result.passed}`);
  console.log(`Score:          ${result.score}`);
  console.log(
    `Caught paths:   ${result.inventedPaths.length > 0 ? result.inventedPaths.join(", ") : "none"}`,
  );

  if (result.passed) {
    console.error("ERROR: Spliced invented path was NOT caught!");
    process.exitCode = 1;
  }
}

async function runDatasetEvaluation(): Promise<void> {
  const client = getLangSmithClient();
  if (!client) {
    throw new Error(
      "Missing LANGSMITH_API_KEY in .env.local. Dataset evaluation requires LangSmith.",
    );
  }

  const hasDataset = await client.hasDataset({
    datasetName: INVENTED_PATHS_DATASET_NAME,
  });

  let needsPopulate = !hasDataset;
  let datasetId: string | undefined;

  if (hasDataset) {
    const existing = await client.readDataset({
      datasetName: INVENTED_PATHS_DATASET_NAME,
    });
    datasetId = existing.id;
    needsPopulate = (existing.example_count ?? 0) === 0;
  }

  if (needsPopulate) {
    const targetDataset = datasetId
      ? { id: datasetId }
      : await client.createDataset(INVENTED_PATHS_DATASET_NAME, {
          description:
            "Deterministic set-membership check for invented file paths in explanations.",
        });

    await client.createExamples({
      datasetId: targetDataset.id,
      inputs: [
        {
          summary:
            "`lib/ai/client.ts` reads configuration from `lib/env/server.ts` and exports `getAiClient`.",
          allowedPaths: ["lib/ai/client.ts", "lib/env/server.ts"],
        },
        {
          summary:
            "`app/(auth)/login/page.tsx` renders the sign-in form and delegates to `lib/ai/client.ts`.",
          allowedPaths: ["app/(auth)/login/page.tsx", "lib/ai/client.ts"],
        },
        {
          summary:
            "`lib/ai/client.ts` reads configuration from `lib/env/server.ts` and `lib/ai/nonexistent-helper.ts`.",
          allowedPaths: ["lib/ai/client.ts", "lib/env/server.ts"],
        },
        {
          summary:
            "This route calls `app/(ghost)/missing/page.tsx` and `app/api/[id]/route.mts`.",
          allowedPaths: ["lib/ai/client.ts"],
        },
      ],
      outputs: [
        { expectedNoInventedPaths: true },
        { expectedNoInventedPaths: true },
        { expectedNoInventedPaths: false },
        { expectedNoInventedPaths: false },
      ],
    });
  }

  const results = await evaluate(
    (inputs: { summary: string; allowedPaths: string[] }) => ({
      summary: inputs.summary,
      allowedPaths: inputs.allowedPaths,
    }),
    {
      data: INVENTED_PATHS_DATASET_NAME,
      client,
      experimentPrefix: "invented-paths-deterministic",
      evaluators: [
        ({
          inputs,
          outputs,
        }: {
          inputs: Record<string, unknown>;
          outputs: Record<string, unknown>;
        }): EvaluationResult => {
          const summary =
            typeof outputs.summary === "string" ? outputs.summary : "";
          const allowed = asStringArray(inputs.allowedPaths);
          const check = checkInventedPaths(summary, allowed);
          return {
            key: INVENTED_PATHS_FEEDBACK_KEY,
            score: check.score,
            value: check.passed ? "pass" : "fail",
            comment: check.passed
              ? "No invented paths."
              : `Invented: ${check.inventedPaths.join(", ")}`,
          };
        },
      ],
    },
  );

  let total = 0;
  let passed = 0;
  for (const row of results.results) {
    total += 1;
    const score = row.evaluationResults.results[0]?.score ?? 0;
    if (score === 1) passed += 1;
  }

  console.log(
    `Invented-path check (dataset "${INVENTED_PATHS_DATASET_NAME}"): ${passed}/${total} passed`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const datasetMode = args.includes("--dataset");
  const spliceIdx = args.indexOf("--splice");
  const limitIdx = args.indexOf("--limit");

  if (spliceIdx !== -1) {
    const splicedPath = args[spliceIdx + 1] ?? "src/invented/ghost-helper.ts";
    await runSpliceCheck(splicedPath);
    return;
  }

  if (datasetMode) {
    await runDatasetEvaluation();
    return;
  }

  const limit =
    limitIdx !== -1 && args[limitIdx + 1]
      ? Math.max(1, Number.parseInt(args[limitIdx + 1], 10) || 25)
      : 25;

  await runLiveEvaluation({ limit, dryRun });
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
