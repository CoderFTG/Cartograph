import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { traceable } from "langsmith/traceable";
import { readExplanationCache, writeExplanationCache } from "./cache";
import {
  getAiClient,
  getAiTraceConfig,
  PINNED_AI_MODEL,
  withTraceFlush,
} from "./client";

const MAX_PROMPT_SOURCE_CHARS = 12000;

const FORMATTING_RULES = [
  "Formatting rules (strict):",
  "- Use ONLY short paragraphs, bullet lists (- item), bold (**text**), and inline code (`path/or/symbol`).",
  "- NEVER use markdown headings (#, ##, ###), fenced code blocks (```), or HTML.",
  "- Never invent file paths or edges. Only name repository paths that were explicitly handed to you.",
  "- Do not grade, score, or critique code quality.",
].join("\n");

const FILE_PATH_REF_RE =
  /(?:^|[\s(`"'[\{,:;])((?:\.\/|\/)?[A-Za-z0-9_.()[\]-]+(?:\/[A-Za-z0-9_.()[\]-]+)+\.(?:[cm]?[jt]sx?|json|css|scss|sql|md|ya?ml))(?=[\s)`"'\]\},.:;!?]|$)/g;

function normalizePathRef(raw: string): string {
  return raw.replace(/^\.\//, "").replace(/^\/+/, "");
}

export function findAbsentFileReferences(
  summary: string,
  allowedPaths: ReadonlySet<string>,
): string[] {
  const invalid = new Set<string>();
  for (const match of summary.matchAll(FILE_PATH_REF_RE)) {
    const candidate = normalizePathRef(match[1]);
    if (!allowedPaths.has(candidate)) {
      invalid.add(candidate);
    }
  }
  return Array.from(invalid);
}

async function generateValidatedExplanation(
  messages: Array<{ role: "system" | "user"; content: string }>,
  allowedPaths: ReadonlySet<string>,
): Promise<string> {
  const client = getAiClient();
  const completion = await client.chat.completions.create({
    model: PINNED_AI_MODEL,
    temperature: 0.2,
    max_tokens: 450,
    messages,
  });

  const first = completion.choices[0]?.message?.content?.trim();
  if (!first) {
    throw new Error("Model returned an empty explanation. Please retry.");
  }

  const invalidFirst = findAbsentFileReferences(first, allowedPaths);
  if (invalidFirst.length === 0) {
    return first;
  }

  const retryCompletion = await client.chat.completions.create({
    model: PINNED_AI_MODEL,
    temperature: 0.1,
    max_tokens: 450,
    messages: [
      ...messages,
      { role: "assistant", content: first },
      {
        role: "user",
        content: `Remove or replace these paths that do not exist in the provided context: ${invalidFirst.join(", ")}. Only mention paths explicitly provided in the prompt.`,
      },
    ],
  });

  const second = retryCompletion.choices[0]?.message?.content?.trim();
  if (!second) {
    throw new Error("Model returned an empty explanation. Please retry.");
  }

  const invalidSecond = findAbsentFileReferences(second, allowedPaths);
  if (invalidSecond.length > 0) {
    throw new Error(
      `Generated explanation referenced unknown repository paths (${invalidSecond.join(", ")}). Please retry.`,
    );
  }

  return second;
}

export function computeFileExplanationHash(input: {
  contentHash: string;
  role: string;
  imports: string[];
  importedBy: string[];
}): string {
  const payload = {
    contentHash: input.contentHash,
    role: input.role,
    imports: [...input.imports].sort(),
    importedBy: [...input.importedBy].sort(),
  };

  return createHash("sha256")
    .update(JSON.stringify(payload), "utf8")
    .digest("hex");
}

export interface ExplainFileInput {
  supabase: SupabaseClient;
  organizationId: string;
  analysisId: string;
  fileId: string;
  filePath: string;
  role: string;
  contentHash: string;
  loadContent: () => Promise<string | null>;
  imports: string[];
  importedBy: string[];
}

export interface ExplanationOutput {
  summary: string;
  cached: boolean;
  model: string;
}

export function buildFileExplanationMessages(input: {
  filePath: string;
  role: string;
  imports: string[];
  importedBy: string[];
  content: string;
}): Array<{ role: "system" | "user"; content: string }> {
  return [
    {
      role: "system",
      content: [
        "You explain a single source file in a codebase for a developer inspecting a dependency map.",
        "Explain what the file does and how it fits between the files it imports and the files that import it.",
        "Keep it concise (2-3 short paragraphs or 1 short paragraph + a few bullets) for a narrow 340px inspector pane.",
        FORMATTING_RULES,
      ].join("\n\n"),
    },
    {
      role: "user",
      content: [
        `File: ${input.filePath}`,
        `Role: ${input.role}`,
        `Imports (${input.imports.length}): ${input.imports.length > 0 ? input.imports.join(", ") : "none"}`,
        `Imported by (${input.importedBy.length}): ${input.importedBy.length > 0 ? input.importedBy.join(", ") : "none"}`,
        "",
        "Source:",
        input.content.slice(0, MAX_PROMPT_SOURCE_CHARS),
      ].join("\n"),
    },
  ];
}

async function explainFileImpl(
  input: ExplainFileInput,
): Promise<ExplanationOutput> {
  const fingerprint = computeFileExplanationHash({
    contentHash: input.contentHash,
    role: input.role,
    imports: input.imports,
    importedBy: input.importedBy,
  });

  const cached = await readExplanationCache({
    supabase: input.supabase,
    targetKind: "file",
    targetKey: input.filePath,
    contentHash: fingerprint,
    model: PINNED_AI_MODEL,
  });

  if (cached !== null) {
    return {
      summary: cached,
      cached: true,
      model: PINNED_AI_MODEL,
    };
  }

  const content = await input.loadContent();
  if (content === null) {
    throw new Error(`Could not fetch source for ${input.filePath} from GitHub.`);
  }

  const allowedPaths = new Set<string>([
    input.filePath,
    ...input.imports,
    ...input.importedBy,
  ]);

  const summary = await generateValidatedExplanation(
    buildFileExplanationMessages({
      filePath: input.filePath,
      role: input.role,
      imports: input.imports,
      importedBy: input.importedBy,
      content,
    }),
    allowedPaths,
  );

  await writeExplanationCache({
    supabase: input.supabase,
    organizationId: input.organizationId,
    analysisId: input.analysisId,
    fileId: input.fileId,
    targetKind: "file",
    targetKey: input.filePath,
    contentHash: fingerprint,
    model: PINNED_AI_MODEL,
    summary,
  });

  return {
    summary,
    cached: false,
    model: PINNED_AI_MODEL,
  };
}

const tracedExplainFile = traceable(
  explainFileImpl,
  getAiTraceConfig<typeof explainFileImpl>("explain_file"),
);

export async function explainFile(
  input: ExplainFileInput,
): Promise<ExplanationOutput> {
  return withTraceFlush(() => tracedExplainFile(input));
}

export interface FolderFileSummaryInput {
  path: string;
  role: string;
  contentHash: string;
  fanIn: number;
  fanOut: number;
}

export interface ExplainFolderInput {
  supabase: SupabaseClient;
  organizationId: string;
  analysisId: string;
  folderId: string;
  fanIn: number;
  fanOut: number;
  files: FolderFileSummaryInput[];
  incomingFrom: string[];
  outgoingTo: string[];
}

export function computeFolderContentHash(input: {
  folderId: string;
  files: FolderFileSummaryInput[];
  incomingFrom: string[];
  outgoingTo: string[];
}): string {
  const payload = {
    folderId: input.folderId,
    files: [...input.files]
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((f) => ({
        path: f.path,
        role: f.role,
        contentHash: f.contentHash,
        fanIn: f.fanIn,
        fanOut: f.fanOut,
      })),
    incomingFrom: [...input.incomingFrom].sort(),
    outgoingTo: [...input.outgoingTo].sort(),
  };

  return createHash("sha256")
    .update(JSON.stringify(payload), "utf8")
    .digest("hex");
}

async function explainFolderImpl(
  input: ExplainFolderInput & { contentHash: string },
): Promise<ExplanationOutput> {
  const cached = await readExplanationCache({
    supabase: input.supabase,
    targetKind: "folder",
    targetKey: input.folderId,
    contentHash: input.contentHash,
    model: PINNED_AI_MODEL,
  });

  if (cached !== null) {
    return {
      summary: cached,
      cached: true,
      model: PINNED_AI_MODEL,
    };
  }

  const fileLines = [...input.files]
    .sort((a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path))
    .slice(0, 60)
    .map(
      (f) => `- ${f.path} (role: ${f.role}, in: ${f.fanIn}, out: ${f.fanOut})`,
    );

  const allowedPaths = new Set<string>([
    ...input.files.map((f) => f.path),
    ...input.incomingFrom,
    ...input.outgoingTo,
  ]);

  const summary = await generateValidatedExplanation(
    [
      {
        role: "system",
        content: [
          "You explain a folded folder in a codebase dependency map.",
          "Answer two things: what lives inside this folder as a whole, and why other parts of the codebase point at it (or what it depends on).",
          "Do not just summarize one file; synthesize the folder's responsibility from the files and edges handed to you.",
          "Keep it concise for a narrow 340px inspector pane.",
          FORMATTING_RULES,
        ].join("\n\n"),
      },
      {
        role: "user",
        content: [
          `Folder: ${input.folderId === "." ? "(root)" : input.folderId}`,
          `File count: ${input.files.length} (total incoming edges: ${input.fanIn}, total outgoing edges: ${input.fanOut})`,
          `External files importing into this folder (${input.incomingFrom.length}): ${input.incomingFrom.slice(0, 30).join(", ") || "none"}`,
          `External files imported by this folder (${input.outgoingTo.length}): ${input.outgoingTo.slice(0, 30).join(", ") || "none"}`,
          "",
          "Files in folder:",
          ...fileLines,
        ].join("\n"),
      },
    ],
    allowedPaths,
  );

  await writeExplanationCache({
    supabase: input.supabase,
    organizationId: input.organizationId,
    analysisId: input.analysisId,
    fileId: null,
    targetKind: "folder",
    targetKey: input.folderId,
    contentHash: input.contentHash,
    model: PINNED_AI_MODEL,
    summary,
  });

  return {
    summary,
    cached: false,
    model: PINNED_AI_MODEL,
  };
}

const tracedExplainFolder = traceable(
  explainFolderImpl,
  getAiTraceConfig<typeof explainFolderImpl>("explain_folder"),
);

export async function explainFolder(
  input: ExplainFolderInput,
): Promise<ExplanationOutput> {
  const contentHash = computeFolderContentHash(input);
  return withTraceFlush(() => tracedExplainFolder({ ...input, contentHash }));
}
