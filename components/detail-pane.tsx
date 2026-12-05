"use client";

import { useMemo, useState } from "react";
import { getRoleMeta } from "@/lib/graph/categories";
import {
  computeFileDetail,
  computeFolderDetail,
  computeRepoSummary,
} from "@/lib/graph/detail";
import {
  useMapWorkspace,
  type DetailTab,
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
  onChange,
}: {
  activeTab: DetailTab;
  onChange: (tab: DetailTab) => void;
}) {
  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: "structure", label: "Structure" },
    { id: "explanation", label: "Explanation" },
  ];

  return (
    <div
      role="tablist"
      className="flex border-b border-border bg-surface-muted/40 shrink-0"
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
            className={`flex-1 h-8 px-3 font-mono text-[11px] border-b-2 cursor-pointer transition-colors ${
              isActive
                ? "border-accent text-text font-medium bg-surface"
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

function ExplanationEmptyState() {
  return (
    <div className="p-3">
      <div className="rounded border border-border bg-surface-muted/40 p-3">
        <p className="text-xs text-text-muted">No explanation generated yet.</p>
      </div>
    </div>
  );
}

export function DetailPane() {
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

  const repoSummary = useMemo(
    () => computeRepoSummary(parseResult),
    [parseResult],
  );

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
    return node ? computeFolderDetail(node) : null;
  }, [selection, nodesById]);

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

          <dl className="grid grid-cols-2 gap-1.5">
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
            <div className="rounded border border-border bg-surface-muted/40 px-2 py-1.5">
              <dt className="font-mono text-[10px] uppercase tracking-wider text-text-subtle">
                Unidentified
              </dt>
              <dd className="font-mono text-xs font-semibold tabular-nums text-text">
                {repoSummary.unidentifiedCount}
              </dd>
            </div>
          </dl>
        </div>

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
      </div>
    );
  }

  if (fileDetail) {
    const roleMeta = getRoleMeta(fileDetail.file.role);

    return (
      <div className="flex flex-col min-h-full">
        <div className="p-3 border-b border-border space-y-1.5">
          <div className="font-mono text-xs font-semibold text-text break-all">
            {fileDetail.file.path}
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-text-muted">
              <span
                className="w-2 h-2 rounded-[2px] shrink-0"
                style={{ backgroundColor: roleMeta.color }}
              />
              <span>{roleMeta.label}</span>
            </span>
            <span className="font-mono tabular-nums text-text-subtle">
              {fileDetail.file.lineCount} lines
            </span>
          </div>
        </div>

        <PaneTabs activeTab={activeTab} onChange={setActiveTab} />

        {activeTab === "explanation" ? (
          <ExplanationEmptyState />
        ) : (
          <div className="divide-y divide-border">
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

        <PaneTabs activeTab={activeTab} onChange={setActiveTab} />

        {activeTab === "explanation" ? (
          <ExplanationEmptyState />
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
}
