import { CategoryRail } from "@/components/category-rail";
import { DetailPane } from "@/components/detail-pane";
import { DependencyMap } from "@/components/map/dependency-map";
import { MapWorkspaceProvider } from "@/components/map/map-context";
import { WorkspaceShell } from "@/components/workspace-shell";
import { summarizeFileCategories } from "@/lib/graph/categories";
import { sampleParseResult } from "@/lib/preview/sample-parse";

export default function PreviewPage() {
  const categories = summarizeFileCategories(sampleParseResult.files);

  return (
    <MapWorkspaceProvider parseResult={sampleParseResult}>
      <WorkspaceShell
        leftRail={<CategoryRail categories={categories} />}
        rightPane={<DetailPane />}
      >
        <DependencyMap parseResult={sampleParseResult} />
      </WorkspaceShell>
    </MapWorkspaceProvider>
  );
}
