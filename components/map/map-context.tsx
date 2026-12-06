"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { foldDirectories } from "@/lib/graph/fold";
import { MAX_OPEN_PANEL_ROWS } from "@/lib/graph/layout";
import type { CanvasSelection, FoldedNode, FoldResult } from "@/lib/graph/types";
import type { ParsedFile, ParseResult } from "@/lib/parser/types";

export type DetailTab = "structure" | "routes" | "explanation";

export type HoveredMapTarget =
  | { kind: "node"; nodeId: string }
  | { kind: "file"; nodeId: string; filePath: string }
  | null;

export interface ExplanationStaleness {
  stale: boolean;
  unavailable: boolean;
  reason: "file_changed" | "repo_advanced" | "check_unavailable" | null;
  message: string | null;
  analysedCommitSha: string | null;
  latestCommitSha: string | null;
}

export interface ExplanationEntry {
  summary: string;
  cached: boolean;
  model: string;
  staleness: ExplanationStaleness;
  assignedRole: string | null;
}

export type ExplainTarget =
  | { kind: "file"; path: string }
  | { kind: "folder"; folderId: string };

export function getExplainKey(target: ExplainTarget): string {
  return target.kind === "file"
    ? `file:${target.path}`
    : `folder:${target.folderId}`;
}

export interface MapWorkspaceState {
  analysisId?: string;
  repoUrl?: string;
  tracingConfigured: boolean;
  parseResult: ParseResult;
  folded: FoldResult;
  filesByPath: Map<string, ParsedFile>;
  nodesById: Map<string, FoldedNode>;
  selection: CanvasSelection;
  setSelection: Dispatch<SetStateAction<CanvasSelection>>;
  openNodeIds: Set<string>;
  setOpenNodeIds: Dispatch<SetStateAction<Set<string>>>;
  scrollOffsets: Record<string, number>;
  setScrollOffsets: Dispatch<SetStateAction<Record<string, number>>>;
  activeTab: DetailTab;
  setActiveTab: Dispatch<SetStateAction<DetailTab>>;
  hoveredPaneFile: string | null;
  setHoveredPaneFile: Dispatch<SetStateAction<string | null>>;
  hoveredMapTarget: HoveredMapTarget;
  setHoveredMapTarget: Dispatch<SetStateAction<HoveredMapTarget>>;
  selectedCategory: string | null;
  setSelectedCategory: Dispatch<SetStateAction<string | null>>;
  toggleCategory: (role: string) => void;
  selectFileFromPane: (filePath: string) => void;
  explanations: Record<string, ExplanationEntry>;
  explanationLoading: Record<string, boolean>;
  explanationErrors: Record<string, string | null>;
  requestExplanation: (target: ExplainTarget) => Promise<void>;
}

const MapWorkspaceContext = createContext<MapWorkspaceState | null>(null);

export function MapWorkspaceProvider({
  analysisId,
  repoUrl,
  tracingConfigured = false,
  parseResult,
  children,
}: {
  analysisId?: string;
  repoUrl?: string;
  tracingConfigured?: boolean;
  parseResult: ParseResult;
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<CanvasSelection>(null);
  const [openNodeIds, setOpenNodeIds] = useState<Set<string>>(() => new Set());
  const [scrollOffsets, setScrollOffsets] = useState<Record<string, number>>(
    {},
  );
  const [activeTab, setActiveTab] = useState<DetailTab>("structure");
  const [hoveredPaneFile, setHoveredPaneFile] = useState<string | null>(null);
  const [hoveredMapTarget, setHoveredMapTarget] =
    useState<HoveredMapTarget>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [explanations, setExplanations] = useState<
    Record<string, ExplanationEntry>
  >({});
  const [explanationLoading, setExplanationLoading] = useState<
    Record<string, boolean>
  >({});
  const [explanationErrors, setExplanationErrors] = useState<
    Record<string, string | null>
  >({});
  const [roleOverrides, setRoleOverrides] = useState<Record<string, string>>(
    {},
  );

  const toggleCategory = useCallback((role: string) => {
    setSelectedCategory((prev) => (prev === role ? null : role));
  }, []);

  const effectiveParseResult = useMemo(() => {
    const keys = Object.keys(roleOverrides);
    if (keys.length === 0) return parseResult;
    return {
      ...parseResult,
      files: parseResult.files.map((f) =>
        roleOverrides[f.path] ? { ...f, role: roleOverrides[f.path] } : f,
      ),
    };
  }, [parseResult, roleOverrides]);

  const folded = useMemo(
    () => foldDirectories(effectiveParseResult.files, effectiveParseResult.edges),
    [effectiveParseResult.files, effectiveParseResult.edges],
  );

  const filesByPath = useMemo(() => {
    const map = new Map<string, ParsedFile>();
    for (const file of effectiveParseResult.files) {
      map.set(file.path, file);
    }
    return map;
  }, [effectiveParseResult.files]);

  const nodesById = useMemo(() => {
    const map = new Map<string, FoldedNode>();
    for (const node of folded.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [folded.nodes]);

  const selectFileFromPane = useCallback(
    (filePath: string) => {
      const nodeId = folded.fileToNodeId.get(filePath);
      if (!nodeId) return;

      setOpenNodeIds((prev) => {
        if (prev.has(nodeId)) return prev;
        const next = new Set(prev);
        next.add(nodeId);
        return next;
      });

      const node = nodesById.get(nodeId);
      if (node && node.files.length > MAX_OPEN_PANEL_ROWS) {
        const index = node.files.findIndex((f) => f.path === filePath);
        if (index !== -1) {
          setScrollOffsets((prev) => {
            const current = prev[nodeId] ?? 0;
            const windowEnd = current + MAX_OPEN_PANEL_ROWS - 1;
            if (index >= current && index <= windowEnd) {
              return prev;
            }
            const maxOffset = node.files.length - MAX_OPEN_PANEL_ROWS;
            const centered = Math.max(
              0,
              Math.min(maxOffset, index - Math.floor(MAX_OPEN_PANEL_ROWS / 2)),
            );
            return { ...prev, [nodeId]: centered };
          });
        }
      }

      setSelection({ kind: "file", nodeId, filePath });
    },
    [folded.fileToNodeId, nodesById],
  );

  const requestExplanation = useCallback(
    async (target: ExplainTarget) => {
      if (!analysisId) return;
      const key = getExplainKey(target);

      setExplanationLoading((prev) => ({ ...prev, [key]: true }));
      setExplanationErrors((prev) => ({ ...prev, [key]: null }));

      try {
        const res = await fetch("/api/explanations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            target.kind === "file"
              ? { analysisId, kind: "file", path: target.path }
              : { analysisId, kind: "folder", folderId: target.folderId },
          ),
        });

        const data = (await res.json()) as Partial<ExplanationEntry> & {
          error?: string;
        };

        if (!res.ok || !data.summary) {
          throw new Error(data.error || "Failed generating explanation.");
        }

        const entry: ExplanationEntry = {
          summary: data.summary,
          cached: Boolean(data.cached),
          model: data.model ?? "",
          staleness: data.staleness ?? {
            stale: false,
            unavailable: false,
            reason: null,
            message: null,
            analysedCommitSha: null,
            latestCommitSha: null,
          },
          assignedRole: data.assignedRole ?? null,
        };

        setExplanations((prev) => ({ ...prev, [key]: entry }));

        if (target.kind === "file" && entry.assignedRole) {
          const assigned = entry.assignedRole;
          setRoleOverrides((prev) => ({ ...prev, [target.path]: assigned }));
        }
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed generating explanation.";
        setExplanationErrors((prev) => ({ ...prev, [key]: message }));
      } finally {
        setExplanationLoading((prev) => ({ ...prev, [key]: false }));
      }
    },
    [analysisId],
  );

  const value = useMemo<MapWorkspaceState>(
    () => ({
      analysisId,
      repoUrl,
      tracingConfigured,
      parseResult: effectiveParseResult,
      folded,
      filesByPath,
      nodesById,
      selection,
      setSelection,
      openNodeIds,
      setOpenNodeIds,
      scrollOffsets,
      setScrollOffsets,
      activeTab,
      setActiveTab,
      hoveredPaneFile,
      setHoveredPaneFile,
      hoveredMapTarget,
      setHoveredMapTarget,
      selectedCategory,
      setSelectedCategory,
      toggleCategory,
      selectFileFromPane,
      explanations,
      explanationLoading,
      explanationErrors,
      requestExplanation,
    }),
    [
      analysisId,
      repoUrl,
      tracingConfigured,
      effectiveParseResult,
      folded,
      filesByPath,
      nodesById,
      selection,
      openNodeIds,
      scrollOffsets,
      activeTab,
      hoveredPaneFile,
      hoveredMapTarget,
      selectedCategory,
      toggleCategory,
      selectFileFromPane,
      explanations,
      explanationLoading,
      explanationErrors,
      requestExplanation,
    ],
  );

  return (
    <MapWorkspaceContext.Provider value={value}>
      {children}
    </MapWorkspaceContext.Provider>
  );
}

export function useOptionalMapWorkspace(): MapWorkspaceState | null {
  return useContext(MapWorkspaceContext);
}

export function useMapWorkspace(): MapWorkspaceState {
  const ctx = useContext(MapWorkspaceContext);
  if (!ctx) {
    throw new Error(
      "useMapWorkspace must be used inside a MapWorkspaceProvider.",
    );
  }
  return ctx;
}
