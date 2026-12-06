import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AnalysisProgress } from "@/components/analysis-progress";
import { CategoryRail } from "@/components/category-rail";
import { CoverageBanner } from "@/components/coverage-banner";
import { DetailPane } from "@/components/detail-pane";
import { DependencyMap } from "@/components/map/dependency-map";
import { MapWorkspaceProvider } from "@/components/map/map-context";
import { WorkspaceShell } from "@/components/workspace-shell";
import { getAnalysisById, getAnalysisParseResult } from "@/lib/analyses/queries";
import { isTracingConfigured } from "@/lib/ai/client";
import { requireActiveOrganization } from "@/lib/auth/org";
import { summarizeFileCategories } from "@/lib/graph/categories";

async function AnalysisContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: analysisId } = await params;
  const org = await requireActiveOrganization();
  const analysis = await getAnalysisById(analysisId);

  if (!analysis) {
    notFound();
  }

  if (analysis.status !== "completed") {
    return (
      <WorkspaceShell org={org}>
        <AnalysisProgress initialAnalysis={analysis} />
      </WorkspaceShell>
    );
  }

  const parseResult = await getAnalysisParseResult(analysis);
  const categories = summarizeFileCategories(
    parseResult.files,
    parseResult.adapter,
  );

  return (
    <MapWorkspaceProvider
      analysisId={analysis.id}
      repoUrl={analysis.project?.repoUrl}
      tracingConfigured={isTracingConfigured()}
      parseResult={parseResult}
    >
      <WorkspaceShell
        org={org}
        leftRail={<CategoryRail categories={categories} />}
        rightPane={<DetailPane />}
      >
        <div className="h-full flex flex-col min-h-0">
          <CoverageBanner coverage={parseResult.coverage} />
          <div className="flex-1 min-h-0 relative">
            <DependencyMap parseResult={parseResult} />
          </div>
        </div>
      </WorkspaceShell>
    </MapWorkspaceProvider>
  );
}

export default function AnalysisPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense>
      <AnalysisContent params={params} />
    </Suspense>
  );
}
