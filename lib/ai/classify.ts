import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readExplanationCache, writeExplanationCache } from "./cache";
import {
  getAiClient,
  isAiConfigured,
  PINNED_AI_MODEL,
  traceAiOperation,
} from "./client";

export const ALLOWED_AI_ROLES = [
  "service",
  "repository",
  "model",
  "util",
  "config",
  "component",
  "hook",
] as const;

export type AllowedAiRole = (typeof ALLOWED_AI_ROLES)[number];

const ALLOWED_ROLE_SET = new Set<string>(ALLOWED_AI_ROLES);

export const UNIDENTIFIED_ROLES = new Set([
  "module",
  "unknown",
  "unclassified",
]);

export function parseAllowedAiRole(raw: string): AllowedAiRole | null {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[`"'.,:;!?]/g, "");
  if (ALLOWED_ROLE_SET.has(normalized)) {
    return normalized as AllowedAiRole;
  }
  for (const role of ALLOWED_AI_ROLES) {
    if (new RegExp(`\\b${role}\\b`).test(normalized)) {
      return role;
    }
  }
  return null;
}

export interface ClassifyFileRoleInput {
  supabase: SupabaseClient;
  organizationId: string;
  analysisId: string;
  fileId?: string | null;
  filePath: string;
  contentHash: string;
  content: string;
  imports: string[];
  importedBy: string[];
}

export interface ClassifyFileRoleResult {
  role: AllowedAiRole;
  cached: boolean;
}

const tracedClassifyFileRole = traceAiOperation(
  "classify_file_role",
  async (input: ClassifyFileRoleInput): Promise<ClassifyFileRoleResult> => {
    const cached = await readExplanationCache({
      supabase: input.supabase,
      targetKind: "role",
      targetKey: input.filePath,
      contentHash: input.contentHash,
      model: PINNED_AI_MODEL,
    });

    if (cached) {
      const parsed = parseAllowedAiRole(cached);
      if (parsed) {
        if (input.fileId) {
          await persistAiRole(
            input.supabase,
            input.analysisId,
            input.fileId,
            parsed,
          );
        }
        return { role: parsed, cached: true };
      }
    }

    const client = getAiClient();
    const completion = await client.chat.completions.create({
      model: PINNED_AI_MODEL,
      temperature: 0,
      max_tokens: 16,
      messages: [
        {
          role: "system",
          content: [
            "Classify the architectural role of this source file.",
            "Reply with EXACTLY ONE word from this list: service, repository, model, util, config, component, hook.",
            "Never reply with page, route, controller, or any other word.",
          ].join(" "),
        },
        {
          role: "user",
          content: [
            `File: ${input.filePath}`,
            `Imports: ${input.imports.length > 0 ? input.imports.slice(0, 20).join(", ") : "none"}`,
            `Imported by: ${input.importedBy.length > 0 ? input.importedBy.slice(0, 20).join(", ") : "none"}`,
            "",
            "Source:",
            input.content.slice(0, 8000),
          ].join("\n"),
        },
      ],
    });

    const rawAnswer = completion.choices[0]?.message?.content ?? "";
    const role = parseAllowedAiRole(rawAnswer) ?? "util";

    await writeExplanationCache({
      supabase: input.supabase,
      organizationId: input.organizationId,
      analysisId: input.analysisId,
      fileId: input.fileId ?? null,
      targetKind: "role",
      targetKey: input.filePath,
      contentHash: input.contentHash,
      model: PINNED_AI_MODEL,
      summary: role,
    });

    if (input.fileId) {
      await persistAiRole(input.supabase, input.analysisId, input.fileId, role);
    }

    return { role, cached: false };
  },
);

async function persistAiRole(
  supabase: SupabaseClient,
  analysisId: string,
  fileId: string,
  role: AllowedAiRole,
): Promise<void> {
  const { error } = await supabase
    .from("file_roles")
    .update({ role, source: "ai" })
    .eq("analysis_id", analysisId)
    .eq("file_id", fileId);

  if (error) {
    throw new Error(`Failed updating AI role for file: ${error.message}`);
  }
}

export async function classifyFileRole(
  input: ClassifyFileRoleInput,
): Promise<ClassifyFileRoleResult | null> {
  if (!isAiConfigured()) {
    return null;
  }
  return tracedClassifyFileRole(input);
}
