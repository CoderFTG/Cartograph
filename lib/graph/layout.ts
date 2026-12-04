import dagre from "@dagrejs/dagre";
import type { ParsedEdge } from "@/lib/parser/types";
import type { FoldedNode, GraphEdge } from "./types";

export const MAX_OPEN_PANEL_ROWS = 12;
const PANEL_HEADER_HEIGHT = 38;
const PANEL_ROW_HEIGHT = 24;
const PANEL_SCROLL_HINT_HEIGHT = 20;
const PANEL_FOOTER_PAD = 6;

export interface LayoutNode {
  id: string;
  width: number;
  height: number;
  x: number;
  y: number;
  isOpen: boolean;
  folded: FoldedNode;
  visibleFiles: FoldedNode["files"];
  scrollOffset: number;
  overflowCount: number;
}

export interface LayoutResult {
  nodes: LayoutNode[];
  edges: GraphEdge[];
}

export function getRowHandleInId(filePath: string): string {
  return `in:${filePath}`;
}

export function getRowHandleOutId(filePath: string): string {
  return `out:${filePath}`;
}

/**
 * Node width comes from the label so a long name never reads as an important file.
 * Node height carries how many things depend on it (fan-in).
 */
function measureFoldedNode(node: FoldedNode): { width: number; height: number } {
  const width = Math.max(132, Math.min(280, Math.round(node.label.length * 7.5 + 68)));
  const height = Math.max(44, Math.min(132, 44 + Math.round(Math.sqrt(node.fanIn) * 8)));
  return { width, height };
}

function measureOpenPanel(node: FoldedNode): { width: number; height: number } {
  const longestRow = node.files.reduce((max, f) => {
    const shortName = f.path.startsWith(`${node.id}/`)
      ? f.path.slice(node.id.length + 1)
      : f.path;
    return Math.max(max, shortName.length);
  }, node.label.length);

  const cappedRows = Math.min(node.files.length, MAX_OPEN_PANEL_ROWS);
  const hasScroll = node.files.length > MAX_OPEN_PANEL_ROWS;

  const width = Math.max(256, Math.min(360, Math.round(longestRow * 7 + 96)));
  const height =
    PANEL_HEADER_HEIGHT +
    cappedRows * PANEL_ROW_HEIGHT +
    (hasScroll ? PANEL_SCROLL_HINT_HEIGHT : 0) +
    PANEL_FOOTER_PAD;
  return { width, height };
}

/**
 * Build deterministic React-Flow-ready nodes and edges with Dagre positions.
 * For open panels, only files inside the current scroll window are rendered,
 * and only edges connecting to those visible files are emitted.
 */
export function layoutGraph(
  foldedNodes: FoldedNode[],
  parsedEdges: ParsedEdge[],
  fileToNodeId: Map<string, string>,
  openNodeIds: ReadonlySet<string>,
  scrollOffsets: Readonly<Record<string, number>> = {},
): LayoutResult {
  const visibleSetByOpenNode = new Map<string, Set<string>>();
  const windowByOpenNode = new Map<
    string,
    { visibleFiles: FoldedNode["files"]; scrollOffset: number }
  >();

  for (const node of foldedNodes) {
    if (!openNodeIds.has(node.id)) continue;
    const maxOffset = Math.max(0, node.files.length - MAX_OPEN_PANEL_ROWS);
    const rawOffset = scrollOffsets[node.id] ?? 0;
    const scrollOffset = Math.max(0, Math.min(maxOffset, rawOffset));
    const visibleFiles = node.files.slice(
      scrollOffset,
      scrollOffset + MAX_OPEN_PANEL_ROWS,
    );
    windowByOpenNode.set(node.id, { visibleFiles, scrollOffset });
    visibleSetByOpenNode.set(
      node.id,
      new Set(visibleFiles.map((f) => f.path)),
    );
  }

  // Aggregate visible edges by (source, sourceHandle, target, targetHandle),
  // while collecting all inter-node pairs for stable Dagre positioning across scrolls.
  const edgeBuckets = new Map<string, GraphEdge>();
  const dagrePairs = new Set<string>();

  for (const edge of parsedEdges) {
    const sourceNodeId = fileToNodeId.get(edge.from);
    const targetNodeId = fileToNodeId.get(edge.to);
    if (!sourceNodeId || !targetNodeId || sourceNodeId === targetNodeId) {
      continue;
    }

    dagrePairs.add(`${sourceNodeId}->${targetNodeId}`);

    const sourceVisible = visibleSetByOpenNode.get(sourceNodeId);
    if (sourceVisible && !sourceVisible.has(edge.from)) {
      continue;
    }

    const targetVisible = visibleSetByOpenNode.get(targetNodeId);
    if (targetVisible && !targetVisible.has(edge.to)) {
      continue;
    }

    const sourceHandle = sourceVisible ? getRowHandleOutId(edge.from) : undefined;
    const targetHandle = targetVisible ? getRowHandleInId(edge.to) : undefined;

    const key = `${sourceNodeId}|${sourceHandle ?? ""}|${targetNodeId}|${targetHandle ?? ""}`;
    const existing = edgeBuckets.get(key);
    if (existing) {
      existing.weight += 1;
      existing.fileEdges.push(edge);
    } else {
      edgeBuckets.set(key, {
        id: key,
        source: sourceNodeId,
        target: targetNodeId,
        sourceHandle,
        targetHandle,
        weight: 1,
        fileEdges: [edge],
      });
    }
  }

  const edges = Array.from(edgeBuckets.values()).sort((a, b) =>
    a.id.localeCompare(b.id),
  );

  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({
    rankdir: "LR",
    nodesep: 28,
    ranksep: 88,
    marginx: 24,
    marginy: 24,
  });
  graph.setDefaultEdgeLabel(() => ({}));

  const sortedNodes = [...foldedNodes].sort((a, b) => a.id.localeCompare(b.id));
  const dimensions = new Map<
    string,
    {
      width: number;
      height: number;
      isOpen: boolean;
      visibleFiles: FoldedNode["files"];
      scrollOffset: number;
      overflowCount: number;
    }
  >();

  for (const node of sortedNodes) {
    const isOpen = openNodeIds.has(node.id);
    const windowInfo = windowByOpenNode.get(node.id);
    const visibleFiles = windowInfo ? windowInfo.visibleFiles : [];
    const scrollOffset = windowInfo ? windowInfo.scrollOffset : 0;
    const overflowCount = isOpen
      ? Math.max(0, node.files.length - MAX_OPEN_PANEL_ROWS)
      : 0;
    const { width, height } = isOpen
      ? measureOpenPanel(node)
      : measureFoldedNode(node);

    dimensions.set(node.id, {
      width,
      height,
      isOpen,
      visibleFiles,
      scrollOffset,
      overflowCount,
    });
    graph.setNode(node.id, { width, height });
  }

  // Use all inter-node pairs (sorted for determinism) so scrolling never shifts node positions.
  for (const pairKey of Array.from(dagrePairs).sort()) {
    const [source, target] = pairKey.split("->");
    graph.setEdge(source, target, {}, pairKey);
  }

  dagre.layout(graph);

  const layoutNodes: LayoutNode[] = sortedNodes.map((node) => {
    const pos = graph.node(node.id);
    const meta = dimensions.get(node.id)!;
    return {
      id: node.id,
      width: meta.width,
      height: meta.height,
      x: pos.x - meta.width / 2,
      y: pos.y - meta.height / 2,
      isOpen: meta.isOpen,
      folded: node,
      visibleFiles: meta.visibleFiles,
      scrollOffset: meta.scrollOffset,
      overflowCount: meta.overflowCount,
    };
  });

  return { nodes: layoutNodes, edges };
}
