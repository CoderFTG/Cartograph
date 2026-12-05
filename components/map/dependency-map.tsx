"use client";

import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type NodeMouseHandler,
  type NodeTypes,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { foldDirectories } from "@/lib/graph/fold";
import { layoutGraph, MAX_OPEN_PANEL_ROWS } from "@/lib/graph/layout";
import { computeHighlightState } from "@/lib/graph/selection";
import type { CanvasSelection } from "@/lib/graph/types";
import type { ParseResult } from "@/lib/parser/types";
import { FolderNode, type FolderMapNode } from "./folder-node";
import { useOptionalMapWorkspace } from "./map-context";

const nodeTypes: NodeTypes = {
  folder: FolderNode,
};

function DependencyMapInner({ parseResult }: { parseResult: ParseResult }) {
  const { fitView, getZoom } = useReactFlow();
  const workspace = useOptionalMapWorkspace();

  const [localOpenNodeIds, setLocalOpenNodeIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [localScrollOffsets, setLocalScrollOffsets] = useState<
    Record<string, number>
  >({});
  const [localSelection, setLocalSelection] = useState<CanvasSelection>(null);

  const openNodeIds = workspace?.openNodeIds ?? localOpenNodeIds;
  const setOpenNodeIds = workspace?.setOpenNodeIds ?? setLocalOpenNodeIds;
  const scrollOffsets = workspace?.scrollOffsets ?? localScrollOffsets;
  const setScrollOffsets =
    workspace?.setScrollOffsets ?? setLocalScrollOffsets;
  const selection = workspace?.selection ?? localSelection;
  const setSelection = workspace?.setSelection ?? setLocalSelection;
  const hoveredPaneFile = workspace?.hoveredPaneFile ?? null;
  const setHoveredMapTarget = workspace?.setHoveredMapTarget;
  const selectedCategory = workspace?.selectedCategory ?? null;

  const pendingOpenRefitRef = useRef<{ zoomBeforeOpen: number } | null>(null);
  const prevOpenSizeRef = useRef(openNodeIds.size);

  const localFolded = useMemo(
    () => foldDirectories(parseResult.files, parseResult.edges),
    [parseResult.files, parseResult.edges],
  );
  const folded = workspace?.folded ?? localFolded;

  const fileCountByNodeId = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of folded.nodes) {
      map.set(n.id, n.files.length);
    }
    return map;
  }, [folded.nodes]);

  const layout = useMemo(
    () =>
      layoutGraph(
        folded.nodes,
        parseResult.edges,
        folded.fileToNodeId,
        openNodeIds,
        scrollOffsets,
      ),
    [
      folded.nodes,
      parseResult.edges,
      folded.fileToNodeId,
      openNodeIds,
      scrollOffsets,
    ],
  );

  const highlight = useMemo(
    () =>
      computeHighlightState(
        selection,
        parseResult.edges,
        folded.fileToNodeId,
        layout.edges,
      ),
    [selection, parseResult.edges, folded.fileToNodeId, layout.edges],
  );

  const handleOpenFolder = useCallback(
    (nodeId: string) => {
      pendingOpenRefitRef.current = { zoomBeforeOpen: getZoom() };
      setOpenNodeIds((prev) => {
        const next = new Set(prev);
        next.add(nodeId);
        return next;
      });
      setSelection({ kind: "node", nodeId });
    },
    [getZoom, setOpenNodeIds, setSelection],
  );

  const handleCloseFolder = useCallback(
    (nodeId: string) => {
      setOpenNodeIds((prev) => {
        const next = new Set(prev);
        next.delete(nodeId);
        return next;
      });
      setScrollOffsets((prev) => {
        if (!(nodeId in prev)) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setSelection((prev) => {
        if (!prev) return null;
        if (prev.nodeId === nodeId) return { kind: "node", nodeId };
        return prev;
      });
    },
    [setOpenNodeIds, setScrollOffsets, setSelection],
  );

  const handleSelectFile = useCallback(
    (nodeId: string, filePath: string) => {
      setSelection({ kind: "file", nodeId, filePath });
    },
    [setSelection],
  );

  const handleScrollStep = useCallback(
    (nodeId: string, deltaRows: number) => {
      const total = fileCountByNodeId.get(nodeId) ?? 0;
      const maxOffset = Math.max(0, total - MAX_OPEN_PANEL_ROWS);
      if (maxOffset === 0) return;

      setScrollOffsets((prev) => {
        const current = prev[nodeId] ?? 0;
        const nextOffset = Math.max(
          0,
          Math.min(maxOffset, current + deltaRows),
        );
        if (nextOffset === current) return prev;
        return { ...prev, [nodeId]: nextOffset };
      });
    },
    [fileCountByNodeId, setScrollOffsets],
  );

  const hoveredPaneNodeId = hoveredPaneFile
    ? (folded.fileToNodeId.get(hoveredPaneFile) ?? null)
    : null;

  const categoryMatchCountByNodeId = useMemo(() => {
    if (!selectedCategory) return null;
    const map = new Map<string, number>();
    for (const node of folded.nodes) {
      let count = 0;
      for (const file of node.files) {
        if (file.role === selectedCategory) {
          count += 1;
        }
      }
      map.set(node.id, count);
    }
    return map;
  }, [folded.nodes, selectedCategory]);

  const computedNodes: FolderMapNode[] = useMemo(() => {
    const highlightedFilePaths = Array.from(highlight.highlightedFilePaths);

    return layout.nodes.map((ln) => {
      const categoryMatchCount = categoryMatchCountByNodeId
        ? (categoryMatchCountByNodeId.get(ln.id) ?? 0)
        : null;
      const isDimmedBySelection =
        highlight.hasSelection && !highlight.highlightedNodeIds.has(ln.id);
      const isDimmedByCategory =
        categoryMatchCount !== null && categoryMatchCount === 0;
      const isDimmed = isDimmedBySelection || isDimmedByCategory;
      const isNodeSelected =
        selection?.kind === "node" && selection.nodeId === ln.id;
      const isPaneHovered = hoveredPaneNodeId === ln.id;

      return {
        id: ln.id,
        type: "folder",
        position: { x: ln.x, y: ln.y },
        width: ln.width,
        height: ln.height,
        zIndex: ln.isOpen ? 20 : 10,
        draggable: false,
        data: {
          folderId: ln.id,
          label: ln.folded.label,
          fileCount: ln.folded.files.length,
          fanIn: ln.folded.fanIn,
          fanOut: ln.folded.fanOut,
          width: ln.width,
          height: ln.height,
          isOpen: ln.isOpen,
          visibleFiles: ln.visibleFiles,
          scrollOffset: ln.scrollOffset,
          overflowCount: ln.overflowCount,
          isSelected: isNodeSelected,
          isDimmed,
          isPaneHovered,
          paneHoveredFilePath: isPaneHovered ? hoveredPaneFile : null,
          hasSelection: highlight.hasSelection,
          selectedFilePath:
            selection?.kind === "file" && selection.nodeId === ln.id
              ? selection.filePath
              : null,
          highlightedFilePaths,
          selectedCategory,
          categoryMatchCount,
          onClose: handleCloseFolder,
          onSelectFile: handleSelectFile,
          onScrollStep: handleScrollStep,
          onHoverMapTarget: setHoveredMapTarget,
        },
      };
    });
  }, [
    layout.nodes,
    highlight,
    selection,
    hoveredPaneNodeId,
    hoveredPaneFile,
    selectedCategory,
    categoryMatchCountByNodeId,
    handleCloseFolder,
    handleSelectFile,
    handleScrollStep,
    setHoveredMapTarget,
  ]);

  const computedEdges: Edge[] = useMemo(() => {
    return layout.edges.map((ge) => {
      const isHighlighted =
        !highlight.hasSelection || highlight.highlightedEdgeIds.has(ge.id);
      const isCategoryDimmed =
        !highlight.hasSelection &&
        categoryMatchCountByNodeId !== null &&
        (categoryMatchCountByNodeId.get(ge.source) ?? 0) === 0 &&
        (categoryMatchCountByNodeId.get(ge.target) ?? 0) === 0;
      const isPaneHoveredEdge =
        hoveredPaneFile !== null &&
        ge.fileEdges.some(
          (fe) => fe.from === hoveredPaneFile || fe.to === hoveredPaneFile,
        );
      const isIncoming = highlight.incomingEdgeIds.has(ge.id);
      const isOutgoing = highlight.outgoingEdgeIds.has(ge.id);
      const baseWidth = Math.min(2.5, 1 + Math.log2(ge.weight) * 0.45);

      let stroke = "var(--border-strong)";
      if (isPaneHoveredEdge && !highlight.hasSelection) {
        stroke = "var(--accent)";
      } else if (highlight.hasSelection && isHighlighted) {
        if (isIncoming && !isOutgoing) {
          stroke = "var(--incoming)";
        } else if (isOutgoing && !isIncoming) {
          stroke = "var(--outgoing)";
        } else {
          stroke = "var(--accent)";
        }
      } else if ((highlight.hasSelection && !isHighlighted) || isCategoryDimmed) {
        stroke = "var(--border)";
      }

      const emphasize =
        (highlight.hasSelection && isHighlighted) || isPaneHoveredEdge;

      return {
        id: ge.id,
        source: ge.source,
        target: ge.target,
        sourceHandle: ge.sourceHandle,
        targetHandle: ge.targetHandle,
        type: "default",
        zIndex: 0,
        markerEnd: emphasize
          ? {
              type: MarkerType.ArrowClosed,
              width: 12,
              height: 12,
              color: stroke,
            }
          : undefined,
        style: {
          stroke,
          strokeWidth: emphasize ? Math.max(1.5, baseWidth) : baseWidth,
          opacity: isPaneHoveredEdge
            ? 1
            : isCategoryDimmed
              ? 0.06
              : !highlight.hasSelection
                ? 0.5
                : isHighlighted
                  ? 0.92
                  : 0.06,
        },
      };
    });
  }, [layout.edges, highlight, hoveredPaneFile, categoryMatchCountByNodeId]);

  const [nodes, setNodes, onNodesChange] =
    useNodesState<FolderMapNode>(computedNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(computedEdges);

  useEffect(() => {
    setNodes(computedNodes);
  }, [computedNodes, setNodes]);

  useEffect(() => {
    setEdges(computedEdges);
  }, [computedEdges, setEdges]);

  // Refit after React Flow commits an expanded panel (from map or pane click),
  // never zooming in past the zoom level before the folder was opened.
  useEffect(() => {
    if (openNodeIds.size > prevOpenSizeRef.current && !pendingOpenRefitRef.current) {
      pendingOpenRefitRef.current = { zoomBeforeOpen: getZoom() };
    }
    prevOpenSizeRef.current = openNodeIds.size;

    const pending = pendingOpenRefitRef.current;
    if (!pending) return;
    pendingOpenRefitRef.current = null;

    const frame = requestAnimationFrame(() => {
      fitView({
        padding: 0.1,
        maxZoom: pending.zoomBeforeOpen,
        duration: 180,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [nodes, openNodeIds.size, getZoom, fitView]);

  const handleNodeClick: NodeMouseHandler<FolderMapNode> = useCallback(
    (_event, node) => {
      if (!node.data.isOpen) {
        handleOpenFolder(node.id);
      } else {
        setSelection({ kind: "node", nodeId: node.id });
      }
    },
    [handleOpenFolder, setSelection],
  );

  return (
    <div className="w-full h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.12 }}
        minZoom={0.15}
        maxZoom={2}
        nodesDraggable={false}
        nodesConnectable={false}
        elevateEdgesOnSelect={false}
        proOptions={{ hideAttribution: true }}
        onPaneClick={() => {
          setSelection(null);
          setOpenNodeIds(new Set());
          setScrollOffsets({});
        }}
      >
        <Background gap={20} size={1} color="var(--border)" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

export function DependencyMap({ parseResult }: { parseResult: ParseResult }) {
  return (
    <ReactFlowProvider>
      <DependencyMapInner parseResult={parseResult} />
    </ReactFlowProvider>
  );
}
