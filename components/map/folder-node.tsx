"use client";

import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { getRowHandleInId, getRowHandleOutId } from "@/lib/graph/layout";
import type { ParsedFile } from "@/lib/parser/types";
import type { HoveredMapTarget } from "./map-context";

export interface FolderMapNodeData extends Record<string, unknown> {
  folderId: string;
  label: string;
  fileCount: number;
  fanIn: number;
  fanOut: number;
  width: number;
  height: number;
  isOpen: boolean;
  visibleFiles: ParsedFile[];
  scrollOffset: number;
  overflowCount: number;
  isSelected: boolean;
  isDimmed: boolean;
  isPaneHovered: boolean;
  paneHoveredFilePath: string | null;
  hasSelection: boolean;
  selectedFilePath: string | null;
  highlightedFilePaths: string[];
  selectedCategory: string | null;
  categoryMatchCount: number | null;
  onClose: (nodeId: string) => void;
  onSelectFile: (nodeId: string, filePath: string) => void;
  onScrollStep: (nodeId: string, deltaRows: number) => void;
  onHoverMapTarget?: (target: HoveredMapTarget) => void;
}

export type FolderMapNode = Node<FolderMapNodeData, "folder">;

function relativeFileName(folderId: string, filePath: string): string {
  if (folderId !== "." && filePath.startsWith(`${folderId}/`)) {
    return filePath.slice(folderId.length + 1);
  }
  return filePath;
}

export function FolderNode({ id, data }: NodeProps<FolderMapNode>) {
  if (!data.isOpen) {
    return (
      <div
        onMouseEnter={() =>
          data.onHoverMapTarget?.({ kind: "node", nodeId: id })
        }
        onMouseLeave={() => data.onHoverMapTarget?.(null)}
        style={{
          width: data.width,
          height: data.height,
          opacity: data.isDimmed && !data.isPaneHovered ? 0.16 : 1,
        }}
        className={`rounded border bg-surface px-2.5 py-1.5 flex flex-col justify-between cursor-pointer select-none transition-opacity duration-100 ${
          data.isSelected || data.isPaneHovered
            ? "border-accent ring-2 ring-accent/40"
            : "border-border-strong hover:border-accent"
        }`}
      >
        <Handle
          type="target"
          position={Position.Left}
          className="!w-1.5 !h-1.5 !bg-border-strong !border-0"
        />
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="font-mono text-xs font-medium text-text truncate">
            {data.label}
          </span>
          <span className="font-mono text-[10px] tabular-nums text-text-muted shrink-0">
            {data.fileCount}
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums text-text-subtle">
          <span className="text-incoming">↓{data.fanIn}</span>
          <span className="text-outgoing">↑{data.fanOut}</span>
        </div>
        <Handle
          type="source"
          position={Position.Right}
          className="!w-1.5 !h-1.5 !bg-border-strong !border-0"
        />
      </div>
    );
  }

  const highlightedSet = new Set(data.highlightedFilePaths);
  const windowStart = data.scrollOffset + 1;
  const windowEnd = data.scrollOffset + data.visibleFiles.length;

  return (
    <div
      style={{
        width: data.width,
        height: data.height,
        opacity: data.isDimmed && !data.isPaneHovered ? 0.16 : 1,
      }}
      className={`rounded border bg-surface flex flex-col overflow-hidden select-none transition-opacity duration-100 ${
        data.isSelected || data.isPaneHovered
          ? "border-accent ring-2 ring-accent/40"
          : "border-border-strong"
      }`}
    >
      <button
        type="button"
        onMouseEnter={() =>
          data.onHoverMapTarget?.({ kind: "node", nodeId: id })
        }
        onMouseLeave={() => data.onHoverMapTarget?.(null)}
        onClick={(e) => {
          e.stopPropagation();
          data.onClose(id);
        }}
        title="Click header to collapse folder"
        className="h-[38px] shrink-0 px-2.5 bg-surface-muted border-b border-border flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-border/40"
      >
        <span className="font-mono text-xs font-semibold text-text truncate">
          {data.label}
        </span>
        <span className="flex items-center gap-2 font-mono text-[10px] tabular-nums shrink-0">
          {data.categoryMatchCount !== null ? (
            <span
              className="text-accent font-medium"
              title={`${data.categoryMatchCount} of ${data.fileCount} files match`}
            >
              {data.categoryMatchCount}/{data.fileCount}f
            </span>
          ) : (
            <span className="text-text-muted">{data.fileCount}f</span>
          )}
          <span className="text-incoming">↓{data.fanIn}</span>
          <span className="text-outgoing">↑{data.fanOut}</span>
        </span>
      </button>

      <div
        tabIndex={data.overflowCount > 0 ? 0 : undefined}
        aria-label={data.overflowCount > 0 ? `${data.label} files` : undefined}
        onWheel={(e) => {
          if (data.overflowCount <= 0) return;
          e.stopPropagation();
          const step = Math.sign(e.deltaY);
          if (step !== 0) {
            data.onScrollStep(id, step);
          }
        }}
        onKeyDown={(e) => {
          if (data.overflowCount <= 0) return;
          if (e.key === "ArrowDown" || e.key === "PageDown") {
            e.preventDefault();
            e.stopPropagation();
            data.onScrollStep(id, e.key === "PageDown" ? 5 : 1);
          } else if (e.key === "ArrowUp" || e.key === "PageUp") {
            e.preventDefault();
            e.stopPropagation();
            data.onScrollStep(id, e.key === "PageUp" ? -5 : -1);
          }
        }}
        className="nowheel flex-1 min-h-0 overflow-hidden py-[3px] focus:outline-none"
      >
        {data.visibleFiles.map((file) => {
          const isRowSelected = data.selectedFilePath === file.path;
          const isRowPaneHovered = data.paneHoveredFilePath === file.path;
          const matchesCategory =
            data.selectedCategory === null ||
            file.role === data.selectedCategory;
          const isRowHighlighted =
            matchesCategory &&
            (!data.hasSelection ||
              data.isSelected ||
              highlightedSet.has(file.path) ||
              isRowPaneHovered);

          return (
            <div
              key={file.path}
              role="button"
              tabIndex={0}
              onMouseEnter={() =>
                data.onHoverMapTarget?.({
                  kind: "file",
                  nodeId: id,
                  filePath: file.path,
                })
              }
              onMouseLeave={() => data.onHoverMapTarget?.(null)}
              onClick={(e) => {
                e.stopPropagation();
                data.onSelectFile(id, file.path);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  data.onSelectFile(id, file.path);
                }
              }}
              style={{ opacity: isRowHighlighted ? 1 : 0.2 }}
              className={`relative h-[24px] px-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                isRowSelected
                  ? "bg-accent/20 text-text font-medium"
                  : isRowPaneHovered
                    ? "bg-accent/25 text-text ring-1 ring-inset ring-accent"
                    : "hover:bg-surface-muted text-text-muted hover:text-text"
              }`}
            >
              <Handle
                type="target"
                position={Position.Left}
                id={getRowHandleInId(file.path)}
                className="!w-1.5 !h-1.5 !bg-border-strong !border-0"
              />
              <span className="font-mono text-[11px] truncate">
                {relativeFileName(data.folderId, file.path)}
              </span>
              <span className="font-mono text-[10px] tabular-nums text-text-subtle shrink-0">
                ↓{file.fanIn} ↑{file.fanOut}
              </span>
              <Handle
                type="source"
                position={Position.Right}
                id={getRowHandleOutId(file.path)}
                className="!w-1.5 !h-1.5 !bg-border-strong !border-0"
              />
            </div>
          );
        })}
      </div>

      {data.overflowCount > 0 ? (
        <div className="h-[20px] shrink-0 px-2.5 border-t border-border bg-surface-muted/60 flex items-center justify-between text-[10px] font-mono tabular-nums text-text-subtle">
          <span>
            {windowStart}–{windowEnd} of {data.fileCount}
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous files"
              disabled={data.scrollOffset <= 0}
              onClick={(e) => {
                e.stopPropagation();
                data.onScrollStep(id, -1);
              }}
              className="px-1 rounded hover:bg-border/60 disabled:opacity-30 cursor-pointer disabled:cursor-default"
            >
              ↑
            </button>
            <button
              type="button"
              aria-label="Next files"
              disabled={windowEnd >= data.fileCount}
              onClick={(e) => {
                e.stopPropagation();
                data.onScrollStep(id, 1);
              }}
              className="px-1 rounded hover:bg-border/60 disabled:opacity-30 cursor-pointer disabled:cursor-default"
            >
              ↓
            </button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
