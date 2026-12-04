import type { ParsedEdge } from "@/lib/parser/types";
import type { CanvasSelection, GraphEdge } from "./types";

export interface HighlightState {
  hasSelection: boolean;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  incomingEdgeIds: Set<string>;
  outgoingEdgeIds: Set<string>;
  highlightedFilePaths: Set<string>;
}

/**
 * Derive node and file highlights from the complete parsed edge list so
 * dependencies hidden by folding or scroll windowing still keep connected
 * nodes and files highlighted. Use layoutEdges to highlight drawable edges.
 */
export function computeHighlightState(
  selection: CanvasSelection,
  allEdges: ParsedEdge[],
  fileToNodeId: Map<string, string>,
  layoutEdges: GraphEdge[],
): HighlightState {
  if (!selection) {
    return {
      hasSelection: false,
      highlightedNodeIds: new Set(),
      highlightedEdgeIds: new Set(),
      incomingEdgeIds: new Set(),
      outgoingEdgeIds: new Set(),
      highlightedFilePaths: new Set(),
    };
  }

  const highlightedNodeIds = new Set<string>([selection.nodeId]);
  const highlightedEdgeIds = new Set<string>();
  const incomingEdgeIds = new Set<string>();
  const outgoingEdgeIds = new Set<string>();
  const highlightedFilePaths = new Set<string>();

  if (selection.kind === "node") {
    for (const edge of allEdges) {
      const sourceNode = fileToNodeId.get(edge.from);
      const targetNode = fileToNodeId.get(edge.to);
      if (!sourceNode || !targetNode || sourceNode === targetNode) continue;
      if (sourceNode === selection.nodeId || targetNode === selection.nodeId) {
        highlightedNodeIds.add(sourceNode);
        highlightedNodeIds.add(targetNode);
      }
    }

    for (const edge of layoutEdges) {
      if (edge.target === selection.nodeId) {
        highlightedEdgeIds.add(edge.id);
        incomingEdgeIds.add(edge.id);
      } else if (edge.source === selection.nodeId) {
        highlightedEdgeIds.add(edge.id);
        outgoingEdgeIds.add(edge.id);
      }
    }
  } else {
    highlightedFilePaths.add(selection.filePath);

    for (const edge of allEdges) {
      if (edge.from === selection.filePath) {
        highlightedFilePaths.add(edge.to);
        const targetNode = fileToNodeId.get(edge.to);
        if (targetNode) highlightedNodeIds.add(targetNode);
      } else if (edge.to === selection.filePath) {
        highlightedFilePaths.add(edge.from);
        const sourceNode = fileToNodeId.get(edge.from);
        if (sourceNode) highlightedNodeIds.add(sourceNode);
      }
    }

    for (const edge of layoutEdges) {
      let isIncoming = false;
      let isOutgoing = false;
      for (const fe of edge.fileEdges) {
        if (fe.to === selection.filePath) {
          isIncoming = true;
        } else if (fe.from === selection.filePath) {
          isOutgoing = true;
        }
      }
      if (isIncoming || isOutgoing) {
        highlightedEdgeIds.add(edge.id);
        if (isIncoming) incomingEdgeIds.add(edge.id);
        if (isOutgoing) outgoingEdgeIds.add(edge.id);
      }
    }
  }

  return {
    hasSelection: true,
    highlightedNodeIds,
    highlightedEdgeIds,
    incomingEdgeIds,
    outgoingEdgeIds,
    highlightedFilePaths,
  };
}
