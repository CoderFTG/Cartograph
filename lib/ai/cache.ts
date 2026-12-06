import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ExplanationTargetKind = "file" | "folder" | "role";

export interface ReadCacheInput {
  supabase: SupabaseClient;
  targetKind: ExplanationTargetKind;
  targetKey: string;
  contentHash: string;
  model: string;
}

export interface WriteCacheInput extends ReadCacheInput {
  organizationId: string;
  analysisId: string;
  fileId: string | null;
  summary: string;
}

/**
 * Reads a cached AI output from `public.explanations`.
 * RLS enforces organization ownership; no organization_id filter is needed.
 */
export async function readExplanationCache(
  input: ReadCacheInput,
): Promise<string | null> {
  const { supabase, targetKind, targetKey, contentHash, model } = input;

  const { data, error } = await supabase
    .from("explanations")
    .select("summary")
    .eq("target_kind", targetKind)
    .eq("target_key", targetKey)
    .eq("content_hash", contentHash)
    .eq("model", model)
    .maybeSingle<{ summary: string }>();

  if (error || !data) {
    return null;
  }

  return data.summary;
}

/**
 * Stores an AI output in `public.explanations` keyed on content_hash and model.
 */
export async function writeExplanationCache(
  input: WriteCacheInput,
): Promise<void> {
  const {
    supabase,
    organizationId,
    analysisId,
    fileId,
    targetKind,
    targetKey,
    contentHash,
    model,
    summary,
  } = input;

  const { error } = await supabase.from("explanations").upsert(
    {
      organization_id: organizationId,
      analysis_id: analysisId,
      file_id: fileId,
      target_kind: targetKind,
      target_key: targetKey,
      content_hash: contentHash,
      model,
      summary,
    },
    {
      onConflict: "organization_id,target_kind,target_key,content_hash,model",
    },
  );

  if (error) {
    throw new Error(`Failed caching explanation: ${error.message}`);
  }
}
