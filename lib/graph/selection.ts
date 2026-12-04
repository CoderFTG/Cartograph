import type { CanvasSelection, GraphEdge } from "./types";

export interface HighlightState {
  hasSelection: boolean;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  incomingEdgeIds: Set<string>;
  outgoingEdgeIds: Set<string>;
  highlightedFilePaths: Set<string>;
}

export function computeHighlightState(
  selection: CanvasSelection,
  edges: GraphEdge[],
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
    for (const edge of edges) {
      if (edge.target === selection.nodeId) {
        highlightedEdgeIds.add(edge.id);
        incomingEdgeIds.add(edge.id);
        highlightedNodeIds.add(edge.source);
        highlightedNodeIds.add(edge.target);
      } else if (edge.source === selection.nodeId) {
        highlightedEdgeIds.add(edge.id);
        outgoingEdgeIds.add(edge.id);
        highlightedNodeIds.add(edge.source);
        highlightedNodeIds.add(edge.target);
      }
    }
  } else {
    highlightedFilePaths.add(selection.filePath);
    for (const edge of edges) {
      let isIncoming = false;
      let isOutgoing = false;
      for (const fe of edge.fileEdges) {
        if (fe.to === selection.filePath) {
          isIncoming = true;
          highlightedFilePaths.add(fe.from);
        } else if (fe.from === selection.filePath) {
          isOutgoing = true;
          highlightedFilePaths.add(fe.to);
        }
      }
      if (isIncoming || isOutgoing) {
        highlightedEdgeIds.add(edge.id);
        if (isIncoming) incomingEdgeIds.add(edge.id);
        if (isOutgoing) outgoingEdgeIds.add(edge.id);
        highlightedNodeIds.add(edge.source);
        highlightedNodeIds.add(edge.target);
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
