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

export interface MapWorkspaceState {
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
}

const MapWorkspaceContext = createContext<MapWorkspaceState | null>(null);

export function MapWorkspaceProvider({
  parseResult,
  children,
}: {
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

  const toggleCategory = useCallback((role: string) => {
    setSelectedCategory((prev) => (prev === role ? null : role));
  }, []);

  const folded = useMemo(
    () => foldDirectories(parseResult.files, parseResult.edges),
    [parseResult.files, parseResult.edges],
  );

  const filesByPath = useMemo(() => {
    const map = new Map<string, ParsedFile>();
    for (const file of parseResult.files) {
      map.set(file.path, file);
    }
    return map;
  }, [parseResult.files]);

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

  const value = useMemo<MapWorkspaceState>(
    () => ({
      parseResult,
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
    }),
    [
      parseResult,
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
