import "./load-env";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { evaluate, type EvaluationResult } from "langsmith/evaluation";
import { getAiClient, getLangSmithClient, PINNED_AI_MODEL } from "@/lib/ai/client";
import { buildFileExplanationMessages } from "@/lib/ai/explain";
import { parseRepository } from "@/lib/parser";
import { checkInventedPaths, INVENTED_PATHS_FEEDBACK_KEY } from "./invented-paths";
import { withRateLimitRetry } from "./retry";

export const PROMPT_VERSIONS_DATASET_NAME = "cartograph-explain-prompt-versions";
const MAX_SOURCE_CHARS = 12000;

interface ExplainExampleInput {
  filePath: string;
  role: string;
  imports: string[];
  importedBy: string[];
  content: string;
}

/**
 * Retired v1 explanation prompt. Kept strictly in evals/ (never shipped in lib/)
 * so the test never shapes the production bundle.
 */
function buildRetiredV1Messages(
  input: ExplainExampleInput,
): Array<{ role: "system" | "user"; content: string }> {
  return [
    {
      role: "system",
      content:
        "You explain a source file in a codebase. Summarize what the file does based on its source code.",
    },
    {
      role: "user",
      content: [
        `File: ${input.filePath}`,
        "",
        "Source:",
        input.content.slice(0, MAX_SOURCE_CHARS),
      ].join("\n"),
    },
  ];
}

const SAMPLE_FILE_PATHS = [
  "lib/ai/client.ts",
  "lib/ai/explain.ts",
  "lib/ai/classify.ts",
  "lib/ai/cache.ts",
  "lib/graph/fold.ts",
  "lib/graph/insights.ts",
  "lib/parser/parser.ts",
  "lib/parser/adapter.ts",
  "lib/pipeline/runner.ts",
  "app/api/explanations/route.ts",
  "components/detail-pane.tsx",
  "components/explanation-renderer.tsx",
];

async function ensurePromptVersionsDataset(rebuild: boolean): Promise<void> {
  const client = getLangSmithClient();
  if (!client) {
    throw new Error(
      "Missing LANGSMITH_API_KEY in .env.local. Prompt comparison requires LangSmith.",
    );
  }

  const exists = await client.hasDataset({
    datasetName: PROMPT_VERSIONS_DATASET_NAME,
  });

  if (exists && !rebuild) {
    const existing = await client.readDataset({
      datasetName: PROMPT_VERSIONS_DATASET_NAME,
    });
    if ((existing.example_count ?? 0) > 0) {
      return;
    }
    console.log(
      `Existing dataset "${PROMPT_VERSIONS_DATASET_NAME}" is empty; rebuilding...`,
    );
  }

  const parsed = parseRepository(process.cwd());
  const byPath = new Map(parsed.files.map((f) => [f.path, f]));
  const inputs: ExplainExampleInput[] = [];

  for (const targetPath of SAMPLE_FILE_PATHS) {
    const file = byPath.get(targetPath);
    if (!file) continue;

    let content: string;
    try {
      content = await fs.readFile(path.join(parsed.rootDir, file.path), "utf8");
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

    inputs.push({
      filePath: file.path,
      role: file.role,
      imports,
      importedBy,
      content: content.slice(0, MAX_SOURCE_CHARS),
    });
  }

  if (inputs.length === 0) {
    throw new Error("Could not collect any sample files for prompt-versions dataset.");
  }

  if (exists) {
    await client.deleteDataset({ datasetName: PROMPT_VERSIONS_DATASET_NAME });
  }

  const dataset = await client.createDataset(PROMPT_VERSIONS_DATASET_NAME, {
    description:
      "Comparison dataset for evaluating retired vs current file-explanation prompts.",
  });

  await client.createExamples({
    datasetId: dataset.id,
    inputs,
  });

  console.log(
    `Created dataset "${PROMPT_VERSIONS_DATASET_NAME}" with ${inputs.length} examples.`,
  );
}

async function judgeSpecificityAndUsefulness(args: {
  inputs: Record<string, unknown>;
  outputs?: Record<string, unknown>;
}): Promise<EvaluationResult> {
  const aiClient = getAiClient();
  const filePath =
    typeof args.inputs.filePath === "string" ? args.inputs.filePath : "";
  const imports = Array.isArray(args.inputs.imports)
    ? args.inputs.imports.filter((x): x is string => typeof x === "string")
    : [];
  const importedBy = Array.isArray(args.inputs.importedBy)
    ? args.inputs.importedBy.filter((x): x is string => typeof x === "string")
    : [];
  const summary =
    typeof args.outputs?.summary === "string" ? args.outputs.summary : "";

  const completion = await withRateLimitRetry(() =>
    aiClient.chat.completions.create({
    model: PINNED_AI_MODEL,
    temperature: 0,
    max_tokens: 180,
    messages: [
      {
        role: "system",
        content: [
          "You are judging an explanation of a source file for a developer inspecting a dependency map.",
          "Score 1 to 5 on how specific and useful it is:",
          "- 5: Explains concrete responsibilities AND how it connects to its real imports/importers, concise and free of headings/fenced code.",
          "- 3: Accurate summary of the file, but misses dependency-map context (imports/importers) or formatting constraints.",
          "- 1: Vague, generic, or unhelpful.",
          'Reply as JSON only: {"score": <1-5>, "reason": "<one sentence>"}',
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          `File: ${filePath}`,
          `Actual imports: ${imports.join(", ") || "none"}`,
          `Actual importedBy: ${importedBy.join(", ") || "none"}`,
          "",
          "Explanation to judge:",
          summary,
        ].join("\n"),
      },
    ],
  }),
  );

  const raw = completion.choices[0]?.message?.content?.trim() ?? "";
  let numeric: number | null = null;
  let reason = raw;
  try {
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/, "").trim();
    const parsed = JSON.parse(cleaned) as { score?: unknown; reason?: unknown };
    if (
      typeof parsed.score === "number" &&
      Number.isFinite(parsed.score) &&
      parsed.score >= 1 &&
      parsed.score <= 5
    ) {
      numeric = parsed.score;
    }
    if (typeof parsed.reason === "string") {
      reason = parsed.reason;
    }
  } catch {
    const match = raw.match(/\b([1-5])\b/);
    if (match) {
      numeric = Number.parseInt(match[1], 10);
    }
  }

  if (numeric === null) {
    throw new Error(
      `Judge returned no valid 1-5 score for "${filePath}" (raw: ${raw || "<empty>"}).`,
    );
  }

  return {
    key: "specificity_and_usefulness",
    score: (numeric - 1) / 4,
    value: `${numeric}/5`,
    comment: `[LLM-as-judge (${PINNED_AI_MODEL}) heuristic] ${reason}`,
  };
}

function deterministicNoInventedPaths(args: {
  inputs: Record<string, unknown>;
  outputs?: Record<string, unknown>;
}): EvaluationResult {
  const filePath =
    typeof args.inputs.filePath === "string" ? [args.inputs.filePath] : [];
  const imports = Array.isArray(args.inputs.imports)
    ? args.inputs.imports.filter((x): x is string => typeof x === "string")
    : [];
  const importedBy = Array.isArray(args.inputs.importedBy)
    ? args.inputs.importedBy.filter((x): x is string => typeof x === "string")
    : [];
  const summary =
    typeof args.outputs?.summary === "string" ? args.outputs.summary : "";

  const check = checkInventedPaths(summary, [
    ...filePath,
    ...imports,
    ...importedBy,
  ]);
  return {
    key: INVENTED_PATHS_FEEDBACK_KEY,
    score: check.score,
    value: check.passed ? "pass" : "fail",
    comment: check.passed
      ? "All path tokens matched provided context."
      : `Invented paths: ${check.inventedPaths.join(", ")}`,
  };
}

interface ExperimentAggregate {
  version: string;
  count: number;
  noInventedPathsAvg: number;
  specificityAvg: number;
}

async function runPromptExperiment(
  version: "retired-v1" | "current",
): Promise<ExperimentAggregate> {
  const client = getLangSmithClient();
  if (!client) {
    throw new Error("Missing LANGSMITH_API_KEY in .env.local.");
  }
  const aiClient = getAiClient();

  const results = await evaluate(
    async (inputs: ExplainExampleInput) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const messages =
        version === "current"
          ? buildFileExplanationMessages(inputs)
          : buildRetiredV1Messages(inputs);

      const completion = await withRateLimitRetry(() =>
        aiClient.chat.completions.create({
          model: PINNED_AI_MODEL,
          temperature: 0.2,
          max_tokens: 450,
          messages,
        }),
      );

      const summary = completion.choices[0]?.message?.content?.trim() ?? "";
      return { summary, promptVersion: version };
    },
    {
      data: PROMPT_VERSIONS_DATASET_NAME,
      client,
      experimentPrefix: `explain-prompt-${version}`,
      maxConcurrency: 1,
      metadata: {
        promptVersion: version,
        model: PINNED_AI_MODEL,
      },
      evaluators: [
        deterministicNoInventedPaths,
        judgeSpecificityAndUsefulness,
      ],
    },
  );

  let count = 0;
  let pathSum = 0;
  let pathCount = 0;
  let specSum = 0;
  let specCount = 0;

  for (const row of results.results) {
    if (row.run.error) {
      throw new Error(
        `Experiment "${version}" failed on run ${row.run.id}: ${row.run.error}`,
      );
    }
    count += 1;
    for (const res of row.evaluationResults.results) {
      if (res.key === INVENTED_PATHS_FEEDBACK_KEY && typeof res.score === "number") {
        pathSum += res.score;
        pathCount += 1;
      }
      if (res.key === "specificity_and_usefulness" && typeof res.score === "number") {
        specSum += res.score;
        specCount += 1;
      }
    }
  }

  return {
    version,
    count,
    noInventedPathsAvg: pathCount > 0 ? pathSum / pathCount : 0,
    specificityAvg: specCount > 0 ? specSum / specCount : 0,
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const rebuild = args.includes("--rebuild");

  await ensurePromptVersionsDataset(rebuild);

  console.log(
    `\nRunning prompt-version comparison on "${PROMPT_VERSIONS_DATASET_NAME}"...`,
  );
  console.log(
    `Note: "specificity_and_usefulness" uses ${PINNED_AI_MODEL} as an LLM-as-judge heuristic (not an exact ground-truth metric).`,
  );

  const retired = await runPromptExperiment("retired-v1");
  const current = await runPromptExperiment("current");

  const specDelta = (current.specificityAvg - retired.specificityAvg) * 100;
  const pathDelta =
    (current.noInventedPathsAvg - retired.noInventedPathsAvg) * 100;

  console.log("\nSide-by-side results:");
  console.log(
    `  retired-v1 (${retired.count} files): no_invented_paths=${(retired.noInventedPathsAvg * 100).toFixed(1)}%, specificity_and_usefulness=${(retired.specificityAvg * 100).toFixed(1)}%`,
  );
  console.log(
    `  current    (${current.count} files): no_invented_paths=${(current.noInventedPathsAvg * 100).toFixed(1)}%, specificity_and_usefulness=${(current.specificityAvg * 100).toFixed(1)}%`,
  );
  console.log(
    `  delta (current - retired-v1): no_invented_paths=${pathDelta >= 0 ? "+" : ""}${pathDelta.toFixed(1)} pts, specificity_and_usefulness=${specDelta >= 0 ? "+" : ""}${specDelta.toFixed(1)} pts`,
  );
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
