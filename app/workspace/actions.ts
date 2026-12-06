"use server";

import { redirect } from "next/navigation";
import { startAnalysis } from "@/lib/pipeline/start";

export interface SubmitRepoState {
  error: string | null;
}

export async function submitRepositoryAction(
  _prevState: SubmitRepoState,
  formData: FormData,
): Promise<SubmitRepoState> {
  return runRepositorySubmit(formData, false);
}

export async function reanalyseRepositoryAction(
  _prevState: SubmitRepoState,
  formData: FormData,
): Promise<SubmitRepoState> {
  return runRepositorySubmit(formData, true);
}

async function runRepositorySubmit(
  formData: FormData,
  forceReanalyse: boolean,
): Promise<SubmitRepoState> {
  const rawUrl = formData.get("repoUrl");
  const repoUrl = typeof rawUrl === "string" ? rawUrl : "";

  let analysisId: string;
  try {
    const result = await startAnalysis(repoUrl, { forceReanalyse });
    analysisId = result.analysisId;
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Could not start analysis for that repository.",
    };
  }

  redirect(`/workspace/analyses/${analysisId}`);
}
