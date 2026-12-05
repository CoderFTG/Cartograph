import "server-only";
import { after } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { createClient } from "@supabase/supabase-js";
import { requireActiveOrganization } from "@/lib/auth/org";
import { serverEnv } from "@/lib/env/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeGitHubRepoUrl } from "./github";
import { runAnalysisPipeline } from "./runner";

export interface StartAnalysisResult {
  analysisId: string;
  existing: boolean;
}

/**
 * Starts an analysis for a public GitHub repository URL in the active organization.
 * If the repository has already been analysed by this organization, returns the
 * existing analysis ID instead of creating a duplicate.
 */
export async function startAnalysis(
  repoUrl: string,
): Promise<StartAnalysisResult> {
  const org = await requireActiveOrganization();
  if (!org.orgId) {
    throw new Error("Select or create an organization before analysing a repo.");
  }

  const normalized = normalizeGitHubRepoUrl(repoUrl);
  const supabase = createServerSupabaseClient();

  const { error: orgError } = await supabase.from("organizations").upsert(
    {
      id: org.orgId,
      name: org.orgName ?? org.orgId,
    },
    { onConflict: "id", ignoreDuplicates: true },
  );

  if (orgError) {
    throw new Error(`Failed syncing organization: ${orgError.message}`);
  }

  const { data: existingProject, error: projectLookupError } = await supabase
    .from("projects")
    .select("id")
    .eq("repo_url", normalized.canonicalUrl)
    .maybeSingle<{ id: string }>();

  if (projectLookupError) {
    throw new Error(
      `Failed looking up repository: ${projectLookupError.message}`,
    );
  }

  let projectId = existingProject?.id ?? null;

  if (projectId) {
    const { data: existingAnalysis, error: analysisLookupError } = await supabase
      .from("analyses")
      .select("id")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (analysisLookupError) {
      throw new Error(
        `Failed looking up existing analysis: ${analysisLookupError.message}`,
      );
    }

    if (existingAnalysis) {
      return { analysisId: existingAnalysis.id, existing: true };
    }
  } else {
    const { data: createdProject, error: createProjectError } = await supabase
      .from("projects")
      .insert({
        organization_id: org.orgId,
        name: normalized.fullName,
        repo_url: normalized.canonicalUrl,
        default_branch: "main",
      })
      .select("id")
      .single<{ id: string }>();

    if (createProjectError || !createdProject) {
      throw new Error(
        `Failed creating project: ${createProjectError?.message ?? "Unknown error"}`,
      );
    }

    projectId = createdProject.id;
  }

  const { data: createdAnalysis, error: createAnalysisError } = await supabase
    .from("analyses")
    .insert({
      organization_id: org.orgId,
      project_id: projectId,
      status: "queued",
      stage_message: "Queued for analysis",
    })
    .select("id")
    .single<{ id: string }>();

  if (createAnalysisError || !createdAnalysis) {
    throw new Error(
      `Failed creating analysis: ${createAnalysisError?.message ?? "Unknown error"}`,
    );
  }

  const { getToken } = await auth();
  const token = await getToken();
  const orgId = org.orgId;
  const analysisId = createdAnalysis.id;

  after(async () => {
    const bgSupabase = createClient(
      serverEnv.NEXT_PUBLIC_SUPABASE_URL,
      serverEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      {
        accessToken: async () => token,
      },
    );

    await runAnalysisPipeline({
      supabase: bgSupabase,
      analysisId,
      organizationId: orgId,
      repoUrl: normalized.canonicalUrl,
    });
  });

  return { analysisId, existing: false };
}
