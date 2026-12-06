import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readExplanationCache, writeExplanationCache } from "./cache";
import { getAiClient, PINNED_AI_MODEL, traceAiOperation } from "./client";

const FORMATTING_RULES = [
  "Formatting rules (strict):",
  "- Use ONLY short paragraphs, bullet lists (- item), bold (**text**), and inline code (`path/or/symbol`).",
  "- NEVER use markdown headings (#, ##, ###), fenced code blocks (```), or HTML.",
  "- Never invent file paths or edges. Only name repository paths that were explicitly handed to you.",
  "- Do not grade, score, or critique code quality.",
].join("\n");

export interface ExplainFileInput {
  supabase: SupabaseClient;
  organizationId: string;
  analysisId: string;
  fileId: string;
  filePath: string;
  role: string;
  contentHash: string;
  content: string;
  imports: string[];
  importedBy: string[];
}

export interface ExplanationOutput {
  summary: string;
  cached: boolean;
  model: string;
}

const tracedExplainFile = traceAiOperation(
  "explain_file",
  async (input: ExplainFileInput): Promise<ExplanationOutput> => {
    const cached = await readExplanationCache({
      supabase: input.supabase,
      targetKind: "file",
      targetKey: input.filePath,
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

    const client = getAiClient();
    const completion = await client.chat.completions.create({
      model: PINNED_AI_MODEL,
      temperature: 0.2,
      max_tokens: 450,
      messages: [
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
            input.content.slice(0, 12000),
          ].join("\n"),
        },
      ],
    });

    const summary =
      completion.choices[0]?.message?.content?.trim() ||
      "No explanation returned.";

    await writeExplanationCache({
      supabase: input.supabase,
      organizationId: input.organizationId,
      analysisId: input.analysisId,
      fileId: input.fileId,
      targetKind: "file",
      targetKey: input.filePath,
      contentHash: input.contentHash,
      model: PINNED_AI_MODEL,
      summary,
    });

    return {
      summary,
      cached: false,
      model: PINNED_AI_MODEL,
    };
  },
);

export async function explainFile(
  input: ExplainFileInput,
): Promise<ExplanationOutput> {
  return tracedExplainFile(input);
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

const tracedExplainFolder = traceAiOperation(
  "explain_folder",
  async (
    input: ExplainFolderInput & { contentHash: string },
  ): Promise<ExplanationOutput> => {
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

    const client = getAiClient();
    const completion = await client.chat.completions.create({
      model: PINNED_AI_MODEL,
      temperature: 0.2,
      max_tokens: 450,
      messages: [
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
    });

    const summary =
      completion.choices[0]?.message?.content?.trim() ||
      "No explanation returned.";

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
  },
);

export async function explainFolder(
  input: ExplainFolderInput,
): Promise<ExplanationOutput> {
  const contentHash = computeFolderContentHash(input);
  return tracedExplainFolder({ ...input, contentHash });
}
