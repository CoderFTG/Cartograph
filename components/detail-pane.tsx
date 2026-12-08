"use client";

import { useActionState, useMemo, useState } from "react";
import { reanalyseRepositoryAction } from "@/app/workspace/actions";
import { getRoleMeta } from "@/lib/graph/categories";
import {
  computeFileDetail,
  computeFolderDetail,
  computeRepoSummary,
} from "@/lib/graph/detail";
import { computeRepoInsights, isFrameworkReached } from "@/lib/graph/insights";
import type { ParsedFile } from "@/lib/parser/types";
import {
  DEFAULT_WALK_DEPTH,
  walkGraph,
  type WalkDirection,
} from "@/lib/graph/walk";
import type { ParsedRoute } from "@/lib/parser/types";
import { AskPanel } from "./ask-panel";
import { ExplanationRenderer } from "./explanation-renderer";
import {
  getExplainKey,
  useMapWorkspace,
  type DetailTab,
  type ExplainTarget,
  type HoveredMapTarget,
} from "./map/map-context";

const RESTING_LIST_LIMIT = 10;
const FOLDER_FILE_PAGE_SIZE = 50;

function isFileHighlightedFromMap(
  filePath: string,
  hoveredMapTarget: HoveredMapTarget,
  fileToNodeId: ReadonlyMap<string, string>,
): boolean {
  if (!hoveredMapTarget) return false;
  if (hoveredMapTarget.kind === "file") {
    return hoveredMapTarget.filePath === filePath;
  }
  return fileToNodeId.get(filePath) === hoveredMapTarget.nodeId;
}

function FilePathRow({
  filePath,
  metric,
  metricClassName = "text-text-subtle",
  isMapHovered,
  onSelect,
  onHover,
}: {
  filePath: string;
  metric?: string;
  metricClassName?: string;
  isMapHovered: boolean;
  onSelect: (filePath: string) => void;
  onHover: (filePath: string | null) => void;
}) {
  return (
    <button
      type="button"
      title={filePath}
      onClick={() => onSelect(filePath)}
      onMouseEnter={() => onHover(filePath)}
      onMouseLeave={() => onHover(null)}
      className={`w-full px-2 py-1 rounded text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
        isMapHovered
          ? "bg-accent/15 text-text ring-1 ring-inset ring-accent/50"
          : "text-text-muted hover:bg-surface-muted hover:text-text"
      }`}
    >
      <span className="font-mono text-[11px] truncate">{filePath}</span>
      {metric ? (
        <span
          className={`font-mono text-[10px] tabular-nums shrink-0 ${metricClassName}`}
        >
          {metric}
        </span>
      ) : null}
    </button>
  );
}

function PaneTabs({
  activeTab,
  routeCount,
  onChange,
}: {
  activeTab: DetailTab;
  routeCount: number;
  onChange: (tab: DetailTab) => void;
}) {
  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: "structure", label: "Structure" },
    { id: "routes", label: `Routes (${routeCount})` },
    { id: "explanation", label: "Explanation" },
  ];

  return (
    <div
      role="tablist"
      className="flex items-center gap-3 px-3 border-b border-border shrink-0"
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`h-8 px-1 text-xs border-b-2 cursor-pointer transition-colors ${
              isActive
                ? "border-accent text-text font-medium"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

function splitFilePath(filePath: string): { dir: string; name: string } {
  const idx = filePath.lastIndexOf("/");
  if (idx === -1) return { dir: "", name: filePath };
  return {
    dir: filePath.slice(0, idx + 1),
    name: filePath.slice(idx + 1),
  };
}

function describeReachedBy(file: ParsedFile): string {
  if (file.role === "test") {
    return "test file, collected by the test runner";
  }
  if (file.role === "entry-point") {
    return "entry point";
  }
  return isFrameworkReached(file) ? "framework convention" : "imports only";
}

const METHOD_BADGE_CLASS: Record<string, string> = {
  GET: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
  POST: "text-amber-600 dark:text-amber-400 bg-amber-500/10",
  PUT: "text-blue-600 dark:text-blue-400 bg-blue-500/10",
  PATCH: "text-indigo-600 dark:text-indigo-400 bg-indigo-500/10",
  DELETE: "text-red-600 dark:text-red-400 bg-red-500/10",
  HEAD: "text-text-muted bg-surface-muted",
  OPTIONS: "text-text-muted bg-surface-muted",
  ALL: "text-purple-600 dark:text-purple-400 bg-purple-500/10",
};

function RouteTable({
  routes,
  hoveredMapTarget,
  fileToNodeId,
  onSelect,
  onHover,
}: {
  routes: ParsedRoute[];
  hoveredMapTarget: HoveredMapTarget;
  fileToNodeId: ReadonlyMap<string, string>;
  onSelect: (filePath: string) => void;
  onHover: (filePath: string | null) => void;
}) {
  if (routes.length === 0) {
    return <p className="text-xs text-text-muted">No routes extracted.</p>;
  }

  return (
    <div className="border border-border rounded overflow-hidden">
      <table className="w-full text-left border-collapse table-fixed">
        <thead>
          <tr className="border-b border-border bg-surface-muted/50">
            <th className="w-16 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-text-subtle font-normal">
              Method
            </th>
            <th className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-text-subtle font-normal">
              Pattern
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {routes.map((route) => {
            const highlighted = isFileHighlightedFromMap(
              route.filePath,
              hoveredMapTarget,
              fileToNodeId,
            );
            const badgeClass =
              METHOD_BADGE_CLASS[route.method] ??
              "text-text-muted bg-surface-muted";

            return (
              <tr
                key={`${route.method}:${route.path}:${route.filePath}`}
                onMouseEnter={() => onHover(route.filePath)}
                onMouseLeave={() => onHover(null)}
                title={`${route.method} ${route.path} (${route.filePath})`}
                className={`transition-colors ${
                  highlighted
                    ? "bg-accent/15 text-text"
                    : "hover:bg-surface-muted text-text-muted hover:text-text"
                }`}
              >
                <td className="px-2 py-1 align-top">
                  <span
                    className={`inline-block font-mono text-[10px] font-medium px-1 py-0.5 rounded ${badgeClass}`}
                  >
                    {route.method}
                  </span>
                </td>
                <td className="p-0 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelect(route.filePath)}
                    className="w-full px-2 py-1 text-left cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
                  >
                    <div className="font-mono text-[11px] text-text truncate">
                      {route.path}
                    </div>
                    <div className="font-mono text-[10px] text-text-subtle truncate">
                      {route.filePath}
                    </div>
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ExplanationPanel({
  target,
  knownPathsSet,
  sortedPaths,
}: {
  target: ExplainTarget;
  knownPathsSet: ReadonlySet<string>;
  sortedPaths: readonly string[];
}) {
  const {
    analysisId,
    repoUrl,
    tracingConfigured,
    explanations,
    explanationLoading,
    explanationErrors,
    requestExplanation,
    selectFileFromPane,
    setHoveredPaneFile,
  } = useMapWorkspace();

  const [reanalyseState, reanalyseAction, isReanalysing] = useActionState(
    reanalyseRepositoryAction,
    { error: null },
  );

  const key = getExplainKey(target);
  const entry = explanations[key];
  const isLoading = Boolean(explanationLoading[key]);
  const error = explanationErrors[key];

  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={!analysisId || isLoading}
          onClick={() => void requestExplanation(target)}
          className="px-2.5 py-1 rounded text-xs font-medium bg-accent text-white hover:bg-accent/90 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed transition-colors"
        >
          {isLoading ? "Explaining..." : entry ? "Refresh" : "Explain"}
        </button>

        <span
          title={
            tracingConfigured
              ? "LangSmith tracing is enabled."
              : "LANGSMITH_API_KEY is not set; calls succeed without tracing."
          }
          className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
            tracingConfigured
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          }`}
        >
          {tracingConfigured ? "Tracing: LangSmith" : "Tracing: unconfigured"}
        </span>
      </div>

      {entry?.staleness.stale ? (
        <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-2">
          <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-200">
            {entry.staleness.message ??
              "This explanation is stale relative to the repository."}
          </p>
          {repoUrl ? (
            <form action={reanalyseAction}>
              <input type="hidden" name="repoUrl" value={repoUrl} />
              <button
                type="submit"
                disabled={isReanalysing}
                className="px-2 py-1 rounded text-[11px] font-medium bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {isReanalysing ? "Starting re-analysis..." : "Re-analyse"}
              </button>
            </form>
          ) : null}
          {reanalyseState.error ? (
            <p className="text-[11px] text-red-600 dark:text-red-400">
              {reanalyseState.error}
            </p>
          ) : null}
        </div>
      ) : entry?.staleness.unavailable ? (
        <div className="rounded border border-border bg-surface-muted/40 p-2 text-[11px] leading-snug text-text-muted">
          {entry.staleness.message ??
            "Could not verify repository freshness on GitHub."}
        </div>
      ) : null}

      {error ? (
        <div className="rounded border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : null}

      {entry ? (
        <div className="space-y-3">
          <ExplanationRenderer
            summary={entry.summary}
            knownPathsSet={knownPathsSet}
            sortedPaths={sortedPaths}
            onSelectFile={selectFileFromPane}
            onHoverFile={setHoveredPaneFile}
          />
          <div className="pt-2 border-t border-border flex items-center justify-between gap-2 font-mono text-[10px] text-text-subtle">
            <span className="truncate">{entry.model}</span>
            <span>{entry.cached ? "cached" : "live"}</span>
          </div>
        </div>
      ) : !isLoading ? (
        <div className="rounded border border-border bg-surface-muted/40 p-3">
          <p className="text-xs text-text-muted leading-relaxed">
            {target.kind === "file"
              ? "Click Explain to describe this file in the context of its real imports and dependents."
              : "Click Explain to summarize what lives in this folder and why other files depend on it."}
          </p>
        </div>
      ) : null}
    </div>
  );
}

type PaneMode = "overview" | "ask";

function PaneModeTabs({
  mode,
  onChange,
}: {
  mode: PaneMode;
  onChange: (mode: PaneMode) => void;
}) {
  const modes: Array<{ id: PaneMode; label: string }> = [
    { id: "overview", label: "Overview" },
    { id: "ask", label: "Ask" },
  ];

  return (
    <div
      role="tablist"
      aria-label="Inspector mode"
      className="flex items-center gap-3 px-3 border-b border-border shrink-0 bg-surface"
    >
      {modes.map((tab) => {
        const isActive = mode === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`h-8 px-1 text-xs border-b-2 cursor-pointer transition-colors ${
              isActive
                ? "border-accent text-text font-medium"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function DetailPane() {
  const [paneMode, setPaneMode] = useState<PaneMode>("overview");
  const [folderFilePage, setFolderFilePage] = useState({
    nodeId: "",
    page: 0,
  });
  const {
    parseResult,
    folded,
    filesByPath,
    nodesById,
    selection,
    activeTab,
    setActiveTab,
    setHoveredPaneFile,
    hoveredMapTarget,
    selectFileFromPane,
  } = useMapWorkspace();

  const [insightsOpen, setInsightsOpen] = useState(false);
  const [walkState, setWalkState] = useState<{
    filePath: string;
    direction: WalkDirection;
  } | null>(null);

  const repoSummary = useMemo(
    () => computeRepoSummary(parseResult),
    [parseResult],
  );

  const { knownPathsSet, sortedPaths } = useMemo(() => {
    const paths = parseResult.files.map((f) => f.path);
    return {
      knownPathsSet: new Set(paths),
      sortedPaths: [...paths].sort((a, b) => b.length - a.length),
    };
  }, [parseResult.files]);

  const repoInsights = useMemo(
    () => computeRepoInsights(parseResult.files, parseResult.edges),
    [parseResult.files, parseResult.edges],
  );

  const activeWalkDirection =
    selection?.kind === "file" && walkState?.filePath === selection.filePath
      ? walkState.direction
      : null;

  const walkEntries = useMemo(() => {
    if (selection?.kind !== "file" || !activeWalkDirection) return null;
    return walkGraph(
      selection.filePath,
      parseResult.edges,
      activeWalkDirection,
      DEFAULT_WALK_DEPTH,
    );
  }, [selection, activeWalkDirection, parseResult.edges]);

  const fileDetail = useMemo(() => {
    if (selection?.kind !== "file") return null;
    return computeFileDetail(
      selection.filePath,
      filesByPath,
      parseResult.edges,
    );
  }, [selection, filesByPath, parseResult.edges]);

  const folderDetail = useMemo(() => {
    if (selection?.kind !== "node") return null;
    const node = nodesById.get(selection.nodeId);
    return node ? computeFolderDetail(node, parseResult.adapter) : null;
  }, [selection, nodesById, parseResult.adapter]);

  const overviewContent = (() => {
    if (!selection) {
    const topDependedOn = repoSummary.mostDependedOn.slice(
      0,
      RESTING_LIST_LIMIT,
    );
    const topStartReading = repoSummary.startReadingFiles.slice(
      0,
      RESTING_LIST_LIMIT,
    );

    return (
      <div className="divide-y divide-border">
        <div className="p-3 space-y-2.5">
          <div className="space-y-0.5">
            <div className="font-mono text-xs font-semibold text-text truncate">
              {repoSummary.repoName}
            </div>
            <div className="font-mono text-[11px] text-text-muted">
              Framework: {repoSummary.framework}
            </div>
          </div>

          <dl className="grid grid-cols-3 gap-1.5">
            <div className="rounded border border-border bg-surface-muted/40 px-2 py-1.5">
              <dt className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                Files
              </dt>
              <dd className="font-mono text-xs font-semibold tabular-nums text-text">
                {repoSummary.fileCount}
              </dd>
            </div>
            <div className="rounded border border-border bg-surface-muted/40 px-2 py-1.5">
              <dt className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                Imports
              </dt>
              <dd className="font-mono text-xs font-semibold tabular-nums text-text">
                {repoSummary.importCount}
              </dd>
            </div>
            <div className="rounded border border-border bg-surface-muted/40 px-2 py-1.5">
              <dt className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                Routes
              </dt>
              <dd className="font-mono text-xs font-semibold tabular-nums text-text">
                {repoSummary.routeCount}
              </dd>
            </div>
          </dl>
        </div>

        <section className="p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
              Routes
            </h2>
            <span className="font-mono text-[10px] tabular-nums text-text-subtle">
              {parseResult.routes.length}
            </span>
          </div>
          <RouteTable
            routes={parseResult.routes}
            hoveredMapTarget={hoveredMapTarget}
            fileToNodeId={folded.fileToNodeId}
            onSelect={selectFileFromPane}
            onHover={setHoveredPaneFile}
          />
        </section>

        <section className="p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
              Most depended on
            </h2>
            <span className="font-mono text-[10px] tabular-nums text-text-subtle">
              {repoSummary.mostDependedOn.length}
            </span>
          </div>
          {topDependedOn.length === 0 ? (
            <p className="text-xs text-text-muted">No internal imports.</p>
          ) : (
            <div className="space-y-0.5">
              {topDependedOn.map((file) => (
                <FilePathRow
                  key={file.path}
                  filePath={file.path}
                  metric={`↓${file.fanIn}`}
                  metricClassName="text-incoming"
                  isMapHovered={isFileHighlightedFromMap(
                    file.path,
                    hoveredMapTarget,
                    folded.fileToNodeId,
                  )}
                  onSelect={selectFileFromPane}
                  onHover={setHoveredPaneFile}
                />
              ))}
            </div>
          )}
        </section>

        <section className="p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
              Start reading
            </h2>
            <span className="font-mono text-[10px] tabular-nums text-text-subtle">
              {repoSummary.startReadingFiles.length}
            </span>
          </div>
          {topStartReading.length === 0 ? (
            <p className="text-xs text-text-muted">
              No unimported files found.
            </p>
          ) : (
            <div className="space-y-0.5">
              {topStartReading.map((file) => (
                <FilePathRow
                  key={file.path}
                  filePath={file.path}
                  metric={`↑${file.fanOut}`}
                  metricClassName="text-outgoing"
                  isMapHovered={isFileHighlightedFromMap(
                    file.path,
                    hoveredMapTarget,
                    folded.fileToNodeId,
                  )}
                  onSelect={selectFileFromPane}
                  onHover={setHoveredPaneFile}
                />
              ))}
            </div>
          )}
        </section>

        <section className="p-3 space-y-2">
          <button
            type="button"
            aria-expanded={insightsOpen}
            onClick={() => setInsightsOpen((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer group"
          >
            <span className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-text-subtle">
                {insightsOpen ? "▾" : "▸"}
              </span>
              <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle group-hover:text-text">
                Insights
              </h2>
            </span>
            <span className="font-mono text-[10px] tabular-nums text-text-subtle">
              {repoInsights.totalCount}
            </span>
          </button>

          {insightsOpen ? (
            <div className="space-y-3 pt-1">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-text-muted">
                    Unimported
                  </h3>
                  <span className="font-mono text-[10px] tabular-nums text-text-subtle">
                    {repoInsights.unimported.items.length}
                  </span>
                </div>
                <p className="text-[11px] text-text-muted">
                  {repoInsights.unimported.sentence}
                </p>
                {repoInsights.unimported.items.length === 0 ? (
                  <p className="text-xs text-text-subtle">None</p>
                ) : (
                  <div className="space-y-0.5">
                    {repoInsights.unimported.items.map((item) => (
                      <FilePathRow
                        key={item.path}
                        filePath={item.path}
                        metric={`↑${item.fanOut}`}
                        metricClassName="text-outgoing"
                        isMapHovered={isFileHighlightedFromMap(
                          item.path,
                          hoveredMapTarget,
                          folded.fileToNodeId,
                        )}
                        onSelect={selectFileFromPane}
                        onHover={setHoveredPaneFile}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1 pt-2 border-t border-border">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-text-muted">
                    High fan-in
                  </h3>
                  <span className="font-mono text-[10px] tabular-nums text-text-subtle">
                    {repoInsights.highFanIn.items.length}
                  </span>
                </div>
                <p className="text-[11px] text-text-muted">
                  {repoInsights.highFanIn.sentence}
                </p>
                {repoInsights.highFanIn.items.length === 0 ? (
                  <p className="text-xs text-text-subtle">None</p>
                ) : (
                  <div className="space-y-0.5">
                    {repoInsights.highFanIn.items.map((item) => (
                      <FilePathRow
                        key={item.path}
                        filePath={item.path}
                        metric={`↓${item.fanIn}`}
                        metricClassName="text-incoming"
                        isMapHovered={isFileHighlightedFromMap(
                          item.path,
                          hoveredMapTarget,
                          folded.fileToNodeId,
                        )}
                        onSelect={selectFileFromPane}
                        onHover={setHoveredPaneFile}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1 pt-2 border-t border-border">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-text-muted">
                    Import cycles
                  </h3>
                  <span className="font-mono text-[10px] tabular-nums text-text-subtle">
                    {repoInsights.cycles.items.length}
                  </span>
                </div>
                <p className="text-[11px] text-text-muted">
                  {repoInsights.cycles.sentence}
                </p>
                {repoInsights.cycles.items.length === 0 ? (
                  <p className="text-xs text-text-subtle">None</p>
                ) : (
                  <div className="space-y-1.5">
                    {repoInsights.cycles.items.map((cycle) => (
                      <div
                        key={cycle.members.join("|")}
                        className="rounded border border-border bg-surface-muted/40 p-1.5 space-y-0.5"
                      >
                        {cycle.cyclePath.map((filePath, idx) => (
                          <div
                            key={`${idx}-${filePath}`}
                            className="flex items-center gap-1"
                          >
                            <span className="font-mono text-[10px] text-text-subtle w-3 shrink-0">
                              {idx === 0 ? "•" : "→"}
                            </span>
                            <FilePathRow
                              filePath={filePath}
                              isMapHovered={isFileHighlightedFromMap(
                                filePath,
                                hoveredMapTarget,
                                folded.fileToNodeId,
                              )}
                              onSelect={selectFileFromPane}
                              onHover={setHoveredPaneFile}
                            />
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1 pt-2 border-t border-border">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-text-muted">
                    Long files
                  </h3>
                  <span className="font-mono text-[10px] tabular-nums text-text-subtle">
                    {repoInsights.oversized.items.length}
                  </span>
                </div>
                <p className="text-[11px] text-text-muted">
                  {repoInsights.oversized.sentence}
                </p>
                {repoInsights.oversized.items.length === 0 ? (
                  <p className="text-xs text-text-subtle">None</p>
                ) : (
                  <div className="space-y-0.5">
                    {repoInsights.oversized.items.map((item) => (
                      <FilePathRow
                        key={item.path}
                        filePath={item.path}
                        metric={`${item.lineCount}L`}
                        isMapHovered={isFileHighlightedFromMap(
                          item.path,
                          hoveredMapTarget,
                          folded.fileToNodeId,
                        )}
                        onSelect={selectFileFromPane}
                        onHover={setHoveredPaneFile}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </section>
      </div>
    );
  }

  if (fileDetail) {
    const roleMeta = getRoleMeta(fileDetail.file.role);
    const currentFilePath = fileDetail.file.path;
    const { dir, name } = splitFilePath(currentFilePath);
    const toggleWalk = (direction: WalkDirection) => {
      setWalkState((prev) =>
        prev?.filePath === currentFilePath && prev?.direction === direction
          ? null
          : { filePath: currentFilePath, direction },
      );
    };

    const step1Entries =
      walkEntries?.filter((entry) => entry.depth === 1) ?? [];
    const step2Entries =
      walkEntries?.filter((entry) => entry.depth === 2) ?? [];

    return (
      <div className="flex flex-col min-h-full">
        <div className="px-3 pt-2.5 pb-2 space-y-0.5">
          <div className="text-[11px] text-text-subtle">file</div>
          <div className="font-mono text-xs break-all leading-snug">
            {dir ? <span className="text-text-muted">{dir}</span> : null}
            <span className="font-semibold text-text">{name}</span>
          </div>
        </div>

        <PaneTabs
          activeTab={activeTab}
          routeCount={parseResult.routes.length}
          onChange={setActiveTab}
        />

        {activeTab === "explanation" ? (
          <ExplanationPanel
            target={{ kind: "file", path: currentFilePath }}
            knownPathsSet={knownPathsSet}
            sortedPaths={sortedPaths}
          />
        ) : activeTab === "routes" ? (
          <div className="p-3 space-y-2">
            <RouteTable
              routes={parseResult.routes}
              hoveredMapTarget={hoveredMapTarget}
              fileToNodeId={folded.fileToNodeId}
              onSelect={selectFileFromPane}
              onHover={setHoveredPaneFile}
            />
          </div>
        ) : (
          <div className="divide-y divide-border">
            <dl className="p-3 space-y-1.5 text-xs">
              <div className="flex items-baseline gap-2">
                <dt className="w-24 shrink-0 text-text-muted">Kind</dt>
                <dd className="flex items-center gap-1.5 font-mono text-text min-w-0 flex-1">
                  <span
                    className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                    style={{ backgroundColor: roleMeta.color }}
                    title={roleMeta.label}
                  />
                  <span className="truncate">
                    {fileDetail.file.extension || roleMeta.label}
                  </span>
                </dd>
              </div>

              <div className="flex items-baseline gap-2">
                <dt className="w-24 shrink-0 text-text-muted">Folder</dt>
                <dd
                  className="font-mono text-text truncate min-w-0 flex-1"
                  title={fileDetail.file.folder}
                >
                  {fileDetail.file.folder === "."
                    ? "(root)"
                    : fileDetail.file.folder}
                </dd>
              </div>

              <div className="flex items-baseline gap-2">
                <dt className="w-24 shrink-0 text-text-muted">Length</dt>
                <dd className="tabular-nums text-text min-w-0 flex-1">
                  {fileDetail.file.lineCount} lines
                </dd>
              </div>

              <div className="flex items-baseline gap-2">
                <dt className="w-24 shrink-0 text-text-muted">Depends on</dt>
                <dd className="tabular-nums text-text min-w-0 flex-1">
                  <span className="text-outgoing">
                    {fileDetail.dependencies.length}
                  </span>{" "}
                  {fileDetail.dependencies.length === 1 ? "file" : "files"}
                </dd>
              </div>

              <div className="flex items-baseline gap-2">
                <dt className="w-24 shrink-0 text-text-muted">
                  Depended on by
                </dt>
                <dd className="tabular-nums text-text min-w-0 flex-1">
                  <span className="text-incoming">
                    {fileDetail.dependents.length}
                  </span>{" "}
                  {fileDetail.dependents.length === 1 ? "file" : "files"}
                </dd>
              </div>

              <div className="flex items-baseline gap-2">
                <dt className="w-24 shrink-0 text-text-muted">Reached by</dt>
                <dd className="text-text min-w-0 flex-1">
                  {describeReachedBy(fileDetail.file)}
                </dd>
              </div>
            </dl>

            <section className="p-3 space-y-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={activeWalkDirection === "dependents"}
                  onClick={() => toggleWalk("dependents")}
                  className={`h-7 px-3 rounded border text-xs whitespace-nowrap cursor-pointer transition-colors ${
                    activeWalkDirection === "dependents"
                      ? "border-accent bg-accent/15 text-text font-medium"
                      : "border-border bg-surface-muted/40 text-text-muted hover:text-text hover:border-border-strong"
                  }`}
                >
                  Blast radius
                </button>
                <button
                  type="button"
                  aria-pressed={activeWalkDirection === "dependencies"}
                  onClick={() => toggleWalk("dependencies")}
                  className={`h-7 px-3 rounded border text-xs whitespace-nowrap cursor-pointer transition-colors ${
                    activeWalkDirection === "dependencies"
                      ? "border-accent bg-accent/15 text-text font-medium"
                      : "border-border bg-surface-muted/40 text-text-muted hover:text-text hover:border-border-strong"
                  }`}
                >
                  Dependency chain
                </button>
              </div>

              {walkEntries !== null ? (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-xs font-medium text-text shrink-0 leading-snug">
                      {activeWalkDirection === "dependents"
                        ? "Blast radius"
                        : "Dependency chain"}
                    </div>
                    <div className="text-[11px] text-text-muted leading-snug flex-1">
                      {activeWalkDirection === "dependents"
                        ? "what imports this, directly or through others"
                        : "what this imports, directly or through others"}
                    </div>
                    <span
                      className={`font-mono text-xs tabular-nums shrink-0 ${
                        activeWalkDirection === "dependents"
                          ? "text-incoming"
                          : "text-outgoing"
                      }`}
                    >
                      {walkEntries.length}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] text-text-muted tabular-nums">
                      1 step away · {step1Entries.length}
                    </div>
                    {step1Entries.length === 0 ? (
                      <p className="text-xs text-text-muted">None.</p>
                    ) : (
                      <div className="space-y-0.5">
                        {step1Entries.map((entry) => (
                          <FilePathRow
                            key={entry.path}
                            filePath={entry.path}
                            isMapHovered={isFileHighlightedFromMap(
                              entry.path,
                              hoveredMapTarget,
                              folded.fileToNodeId,
                            )}
                            onSelect={selectFileFromPane}
                            onHover={setHoveredPaneFile}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] text-text-muted tabular-nums">
                      2 steps away · {step2Entries.length}
                    </div>
                    {step2Entries.length === 0 ? (
                      <p className="text-xs text-text-muted">None.</p>
                    ) : (
                      <div className="space-y-0.5">
                        {step2Entries.map((entry) => (
                          <FilePathRow
                            key={entry.path}
                            filePath={entry.path}
                            isMapHovered={isFileHighlightedFromMap(
                              entry.path,
                              hoveredMapTarget,
                              folded.fileToNodeId,
                            )}
                            onSelect={selectFileFromPane}
                            onHover={setHoveredPaneFile}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  {step2Entries.length === 0 ? (
                    <p className="text-[11px] text-text-subtle">
                      Nothing further than 2 steps.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section className="p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                  Depends on
                </h2>
                <span className="font-mono text-[10px] tabular-nums text-outgoing">
                  {fileDetail.dependencies.length}
                </span>
              </div>
              {fileDetail.dependencies.length === 0 ? (
                <p className="text-xs text-text-muted">None</p>
              ) : (
                <div className="space-y-0.5">
                  {fileDetail.dependencies.map((depPath) => (
                    <FilePathRow
                      key={depPath}
                      filePath={depPath}
                      isMapHovered={isFileHighlightedFromMap(
                        depPath,
                        hoveredMapTarget,
                        folded.fileToNodeId,
                      )}
                      onSelect={selectFileFromPane}
                      onHover={setHoveredPaneFile}
                    />
                  ))}
                </div>
              )}
            </section>

            <section className="p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                  Depended on by
                </h2>
                <span className="font-mono text-[10px] tabular-nums text-incoming">
                  {fileDetail.dependents.length}
                </span>
              </div>
              {fileDetail.dependents.length === 0 ? (
                <p className="text-xs text-text-muted">None</p>
              ) : (
                <div className="space-y-0.5">
                  {fileDetail.dependents.map((depPath) => (
                    <FilePathRow
                      key={depPath}
                      filePath={depPath}
                      isMapHovered={isFileHighlightedFromMap(
                        depPath,
                        hoveredMapTarget,
                        folded.fileToNodeId,
                      )}
                      onSelect={selectFileFromPane}
                      onHover={setHoveredPaneFile}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    );
  }

  if (folderDetail) {
    const { node, categories, files } = folderDetail;
    const pageCount = Math.ceil(files.length / FOLDER_FILE_PAGE_SIZE);
    const page = Math.min(
      folderFilePage.nodeId === node.id ? folderFilePage.page : 0,
      Math.max(0, pageCount - 1),
    );
    const visibleFiles = files.slice(
      page * FOLDER_FILE_PAGE_SIZE,
      (page + 1) * FOLDER_FILE_PAGE_SIZE,
    );

    return (
      <div className="flex flex-col min-h-full">
        <div className="p-3 border-b border-border space-y-1.5">
          <div className="font-mono text-xs font-semibold text-text break-all">
            {node.id === "." ? "(root)" : node.id}
          </div>
          <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-text-subtle">
            <span>{node.files.length} files</span>
            <span className="flex items-center gap-2">
              <span className="text-incoming">↓{node.fanIn}</span>
              <span className="text-outgoing">↑{node.fanOut}</span>
            </span>
          </div>
        </div>

        <PaneTabs
          activeTab={activeTab}
          routeCount={parseResult.routes.length}
          onChange={setActiveTab}
        />

        {activeTab === "explanation" ? (
          <ExplanationPanel
            target={{ kind: "folder", folderId: node.id }}
            knownPathsSet={knownPathsSet}
            sortedPaths={sortedPaths}
          />
        ) : activeTab === "routes" ? (
          <div className="p-3 space-y-2">
            <RouteTable
              routes={parseResult.routes}
              hoveredMapTarget={hoveredMapTarget}
              fileToNodeId={folded.fileToNodeId}
              onSelect={selectFileFromPane}
              onHover={setHoveredPaneFile}
            />
          </div>
        ) : (
          <div className="divide-y divide-border">
            <section className="p-3 space-y-1.5">
              <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                File kinds
              </h2>
              <ul className="space-y-1">
                {categories.map((cat) => (
                  <li
                    key={cat.role}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-[2px] shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="truncate text-text">{cat.label}</span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-text-muted shrink-0">
                      {cat.count}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                  Files
                </h2>
                <span className="font-mono text-[10px] tabular-nums text-text-subtle">
                  {files.length}
                </span>
              </div>
              <div className="space-y-0.5">
                {visibleFiles.map((file) => (
                  <FilePathRow
                    key={file.path}
                    filePath={file.path}
                    metric={`↓${file.fanIn} ↑${file.fanOut}`}
                    isMapHovered={isFileHighlightedFromMap(
                      file.path,
                      hoveredMapTarget,
                      folded.fileToNodeId,
                    )}
                    onSelect={selectFileFromPane}
                    onHover={setHoveredPaneFile}
                  />
                ))}
              </div>
              {pageCount > 1 ? (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() =>
                      setFolderFilePage({ nodeId: node.id, page: page - 1 })
                    }
                    className="px-2 py-1 rounded font-mono text-[10px] text-text-muted hover:bg-surface-muted hover:text-text disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Previous
                  </button>
                  <span className="font-mono text-[10px] tabular-nums text-text-subtle">
                    {page * FOLDER_FILE_PAGE_SIZE + 1}–
                    {Math.min((page + 1) * FOLDER_FILE_PAGE_SIZE, files.length)}{" "}
                    of {files.length}
                  </span>
                  <button
                    type="button"
                    disabled={page === pageCount - 1}
                    onClick={() =>
                      setFolderFilePage({ nodeId: node.id, page: page + 1 })
                    }
                    className="px-2 py-1 rounded font-mono text-[10px] text-text-muted hover:bg-surface-muted hover:text-text disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Next
                  </button>
                </div>
              ) : null}
            </section>
          </div>
        )}
      </div>
    );
  }

    return null;
  })();

  return (
    <div className="flex flex-col h-full min-h-0">
      <PaneModeTabs mode={paneMode} onChange={setPaneMode} />
      <div
        className={
          paneMode === "ask" ? "flex-1 flex flex-col min-h-0" : "hidden"
        }
      >
        <AskPanel />
      </div>
      <div
        className={
          paneMode === "overview" ? "flex-1 overflow-y-auto min-h-0" : "hidden"
        }
      >
        {overviewContent}
      </div>
    </div>
  );
}
