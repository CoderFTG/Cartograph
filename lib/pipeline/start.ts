import "server-only";
import { after } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { createClient } from "@supabase/supabase-js";
import type { AnalysisStatus } from "@/lib/analyses/types";
import { requireActiveOrganization } from "@/lib/auth/org";
import { serverEnv } from "@/lib/env/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { normalizeGitHubRepoUrl } from "./github";
import { runAnalysisPipeline } from "./runner";

export interface StartAnalysisResult {
  analysisId: string;
  existing: boolean;
}

const PG_UNIQUE_VIOLATION = "23505";

export interface StartAnalysisOptions {
  forceReanalyse?: boolean;
}

/**
 * Starts an analysis for a public GitHub repository URL in the active organization.
 * Concurrent submissions for the same repository converge on a single non-failed
 * analysis row; failed analyses (and completed analyses when `forceReanalyse` is
 * true) start a fresh run.
 */
export async function startAnalysis(
  repoUrl: string,
  options?: StartAnalysisOptions,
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

  if (!projectId) {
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

    if (createProjectError?.code === PG_UNIQUE_VIOLATION) {
      const { data: winningProject, error: retryLookupError } = await supabase
        .from("projects")
        .select("id")
        .eq("repo_url", normalized.canonicalUrl)
        .maybeSingle<{ id: string }>();

      if (retryLookupError || !winningProject) {
        throw new Error(
          `Failed resolving concurrent project creation: ${retryLookupError?.message ?? "Project not found"}`,
        );
      }
      projectId = winningProject.id;
    } else if (createProjectError || !createdProject) {
      throw new Error(
        `Failed creating project: ${createProjectError?.message ?? "Unknown error"}`,
      );
    } else {
      projectId = createdProject.id;
    }
  }

  const { data: existingAnalysis, error: analysisLookupError } = await supabase
    .from("analyses")
    .select("id, status")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string; status: AnalysisStatus }>();

  if (analysisLookupError) {
    throw new Error(
      `Failed looking up existing analysis: ${analysisLookupError.message}`,
    );
  }

  const forceReanalyse = Boolean(options?.forceReanalyse);
  const shouldReuseExisting =
    existingAnalysis &&
    (forceReanalyse
      ? existingAnalysis.status !== "completed" &&
        existingAnalysis.status !== "failed"
      : existingAnalysis.status !== "failed");

  if (shouldReuseExisting) {
    return { analysisId: existingAnalysis.id, existing: true };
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

  if (createAnalysisError?.code === PG_UNIQUE_VIOLATION) {
    const { data: winningAnalysis, error: winningLookupError } = await supabase
      .from("analyses")
      .select("id")
      .eq("project_id", projectId)
      .neq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (winningLookupError || !winningAnalysis) {
      throw new Error(
        `Failed resolving concurrent analysis creation: ${winningLookupError?.message ?? "Analysis not found"}`,
      );
    }
    return { analysisId: winningAnalysis.id, existing: true };
  }

  if (createAnalysisError || !createdAnalysis) {
    throw new Error(
      `Failed creating analysis: ${createAnalysisError?.message ?? "Unknown error"}`,
    );
  }

  const { sessionId } = await auth();
  if (!sessionId) {
    throw new Error("No active Clerk session found to run background analysis.");
  }
  const orgId = org.orgId;
  const analysisId = createdAnalysis.id;

  after(async () => {
    const bgSupabase = createClient(
      serverEnv.NEXT_PUBLIC_SUPABASE_URL,
      serverEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      {
        accessToken: async () => {
          const client = await clerkClient();
          const token = await client.sessions.getToken(sessionId);
          return token.jwt;
        },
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
