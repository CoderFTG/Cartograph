import { CategoryRail } from "@/components/category-rail";
import { DependencyMap } from "@/components/map/dependency-map";
import { WorkspaceShell } from "@/components/workspace-shell";
import { summarizeFileCategories } from "@/lib/graph/categories";
import { sampleParseResult } from "@/lib/preview/sample-parse";

export default function PreviewPage() {
  const categories = summarizeFileCategories(sampleParseResult.files);

  return (
    <WorkspaceShell leftRail={<CategoryRail categories={categories} />}>
      <DependencyMap parseResult={sampleParseResult} />
    </WorkspaceShell>
  );
}
