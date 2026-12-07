import "./load-env";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { evaluate, type EvaluationResult } from "langsmith/evaluation";
import {
  ALLOWED_AI_ROLES,
  buildClassifyRoleMessages,
  parseAllowedAiRole,
} from "@/lib/ai/classify";
import { getAiClient, getLangSmithClient, PINNED_AI_MODEL } from "@/lib/ai/client";
import { withRateLimitRetry } from "./retry";
import { parseRepository } from "@/lib/parser";
import { fetchGitHubArchive } from "@/lib/pipeline/github";

export const ROLE_ACCURACY_DATASET_NAME = "cartograph-role-accuracy";
const MIN_DATASET_SIZE = 30;
const MAX_SOURCE_CHARS = 8000;

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_AI_ROLES);

interface RoleExampleInput {
  filePath: string;
  imports: string[];
  importedBy: string[];
  content: string;
}

interface RoleExampleOutput {
  expectedRole: string;
}

async function collectRoleExamplesFromDir(
  rootDir: string,
  labelPrefix: string,
): Promise<Array<{ inputs: RoleExampleInput; outputs: RoleExampleOutput }>> {
  const parsed = parseRepository(rootDir);
  const examples: Array<{
    inputs: RoleExampleInput;
    outputs: RoleExampleOutput;
  }> = [];

  for (const file of parsed.files) {
    if (!ALLOWED_ROLE_SET.has(file.role)) {
      continue;
    }

    const fullPath = path.join(parsed.rootDir, file.path);
    let content: string;
    try {
      content = await fs.readFile(fullPath, "utf8");
    } catch {
      continue;
    }

    const imports = Array.from(
      new Set(
        parsed.edges.filter((e) => e.from === file.path).map((e) => e.to),
      ),
    ).sort();
    const importedBy = Array.from(
      new Set(
        parsed.edges.filter((e) => e.to === file.path).map((e) => e.from),
      ),
    ).sort();

    examples.push({
      inputs: {
        filePath: `${labelPrefix}${file.path}`,
        imports,
        importedBy,
        content: content.slice(0, MAX_SOURCE_CHARS),
      },
      outputs: {
        expectedRole: file.role,
      },
    });
  }

  return examples;
}

async function buildRoleDatasetExamples(
  sources: string[],
): Promise<Array<{ inputs: RoleExampleInput; outputs: RoleExampleOutput }>> {
  const collected: Array<{
    inputs: RoleExampleInput;
    outputs: RoleExampleOutput;
  }> = [];

  for (const source of sources) {
    if (source.startsWith("http://") || source.startsWith("https://")) {
      const fetched = await fetchGitHubArchive(source);
      try {
        const items = await collectRoleExamplesFromDir(
          fetched.repoDir,
          `${fetched.fullName}:`,
        );
        collected.push(...items);
      } finally {
        await fetched.cleanup();
      }
    } else {
      const resolved = path.resolve(source);
      const items = await collectRoleExamplesFromDir(resolved, "");
      collected.push(...items);
    }
  }

  // Cap at 35 examples so the dataset clears >= 30 while staying friendly to rate limits.
  return collected.slice(0, 35);
}

async function ensureRoleDataset(options: {
  rebuild: boolean;
  sources: string[];
}): Promise<number> {
  const client = getLangSmithClient();
  if (!client) {
    throw new Error(
      "Missing LANGSMITH_API_KEY in .env.local. Role accuracy eval requires LangSmith.",
    );
  }

  const exists = await client.hasDataset({
    datasetName: ROLE_ACCURACY_DATASET_NAME,
  });

  if (exists && !options.rebuild) {
    const dataset = await client.readDataset({
      datasetName: ROLE_ACCURACY_DATASET_NAME,
    });
    const count = dataset.example_count ?? 0;
    if (count >= MIN_DATASET_SIZE) {
      return count;
    }
    console.log(
      `Existing dataset "${ROLE_ACCURACY_DATASET_NAME}" has ${count} examples (< ${MIN_DATASET_SIZE}); rebuilding...`,
    );
  }

  const examples = await buildRoleDatasetExamples(options.sources);
  if (examples.length < MIN_DATASET_SIZE) {
    throw new Error(
      `Only found ${examples.length} files with conventional roles in [${ALLOWED_AI_ROLES.join(", ")}]. Need at least ${MIN_DATASET_SIZE}. Pass additional repos via --sources.`,
    );
  }

  if (exists) {
    await client.deleteDataset({ datasetName: ROLE_ACCURACY_DATASET_NAME });
  }

  const dataset = await client.createDataset(ROLE_ACCURACY_DATASET_NAME, {
    description:
      "Held-out files whose conventional adapter role is in ALLOWED_AI_ROLES. Role is hidden from inputs during evaluation.",
  });

  await client.createExamples({
    datasetId: dataset.id,
    inputs: examples.map((e) => e.inputs),
    outputs: examples.map((e) => e.outputs),
  });

  console.log(
    `Created dataset "${ROLE_ACCURACY_DATASET_NAME}" with ${examples.length} examples.`,
  );
  return examples.length;
}

async function runRoleAccuracyEval(): Promise<void> {
  const client = getLangSmithClient();
  if (!client) {
    throw new Error(
      "Missing LANGSMITH_API_KEY in .env.local. Role accuracy eval requires LangSmith.",
    );
  }

  const aiClient = getAiClient();

  const cacheDir = path.join(os.tmpdir(), "cartograph-role-eval-cache");
  await fs.mkdir(cacheDir, { recursive: true });

  const results = await evaluate(
    async (inputs: RoleExampleInput) => {
      const messages = buildClassifyRoleMessages({
        filePath: inputs.filePath,
        imports: inputs.imports ?? [],
        importedBy: inputs.importedBy ?? [],
        content: inputs.content ?? "",
      });
      const cacheKey = createHash("sha256")
        .update(JSON.stringify({ model: PINNED_AI_MODEL, messages }), "utf8")
        .digest("hex");
      const cachePath = path.join(cacheDir, `${cacheKey}.json`);

      try {
        const cachedRaw = await fs.readFile(cachePath, "utf8");
        const cached = JSON.parse(cachedRaw) as {
          predictedRole?: unknown;
          rawAnswer?: unknown;
        };
        if (
          typeof cached.predictedRole === "string" &&
          typeof cached.rawAnswer === "string"
        ) {
          return {
            predictedRole: cached.predictedRole,
            rawAnswer: cached.rawAnswer,
            cached: true,
          };
        }
      } catch {
        // Cache miss; proceed to model call.
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));
      const completion = await withRateLimitRetry(() =>
        aiClient.chat.completions.create({
          model: PINNED_AI_MODEL,
          temperature: 0,
          max_tokens: 16,
          messages,
        }),
      );

      const rawAnswer = completion.choices[0]?.message?.content ?? "";
      const predictedRole = parseAllowedAiRole(rawAnswer) ?? "invalid";
      const result = {
        predictedRole,
        rawAnswer: rawAnswer.trim(),
      };
      await fs
        .writeFile(cachePath, JSON.stringify(result), "utf8")
        .catch(() => undefined);

      return { ...result, cached: false };
    },
    {
      data: ROLE_ACCURACY_DATASET_NAME,
      client,
      experimentPrefix: `role-accuracy-${PINNED_AI_MODEL}`,
      maxConcurrency: 1,
      metadata: {
        model: PINNED_AI_MODEL,
      },
      evaluators: [
        ({
          outputs,
          referenceOutputs,
        }: {
          outputs?: Record<string, unknown>;
          referenceOutputs?: Record<string, unknown>;
        }): EvaluationResult => {
          const predicted =
            typeof outputs?.predictedRole === "string"
              ? outputs.predictedRole
              : "";
          const expected =
            typeof referenceOutputs?.expectedRole === "string"
              ? referenceOutputs.expectedRole
              : "";
          const match = predicted === expected && expected.length > 0;
          return {
            key: "role_accuracy",
            score: match ? 1 : 0,
            value: match ? "correct" : "incorrect",
            comment: `expected=${expected}, predicted=${predicted}`,
          };
        },
      ],
    },
  );

  let total = 0;
  let correct = 0;
  let incomplete = 0;
  const byRole = new Map<string, { total: number; correct: number }>();

  for (const row of results.results) {
    const score = row.evaluationResults.results[0]?.score;
    if (row.run.error || typeof score !== "number") {
      incomplete += 1;
      continue;
    }

    total += 1;
    const expected =
      typeof row.example.outputs?.expectedRole === "string"
        ? row.example.outputs.expectedRole
        : "unknown";
    if (score === 1) {
      correct += 1;
    }

    const stats = byRole.get(expected) ?? { total: 0, correct: 0 };
    stats.total += 1;
    if (score === 1) stats.correct += 1;
    byRole.set(expected, stats);
  }

  const pct = total > 0 ? ((correct / total) * 100).toFixed(1) : "0.0";
  console.log(`\nRole accuracy: ${pct}% (${correct}/${total} files)`);
  for (const [role, stats] of Array.from(byRole.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const rolePct = ((stats.correct / stats.total) * 100).toFixed(1);
    console.log(`  - ${role}: ${stats.correct}/${stats.total} (${rolePct}%)`);
  }

  if (incomplete > 0) {
    throw new Error(
      `Role accuracy evaluation incomplete: ${incomplete} example(s) failed or had no score.`,
    );
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const rebuild = args.includes("--rebuild");
  const sourcesIdx = args.indexOf("--sources");
  const sources =
    sourcesIdx !== -1 && args[sourcesIdx + 1]
      ? args[sourcesIdx + 1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [".", "https://github.com/shadcn-ui/taxonomy"];

  await ensureRoleDataset({ rebuild, sources });
  await runRoleAccuracyEval();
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
