import type { ParsedEdge, ParsedFile } from "@/lib/parser/types";

export interface FoldedNode {
  /** Canonical folder path (e.g. "src/middleware" or "."). */
  id: string;
  /** Shortest unique display label among all visible nodes. */
  label: string;
  /** Files contained in this folded node, sorted deterministically. */
  files: ParsedFile[];
  /** Number of incoming edges from files outside this node. */
  fanIn: number;
  /** Number of outgoing edges to files outside this node. */
  fanOut: number;
}

export interface FoldResult {
  nodes: FoldedNode[];
  /** Threshold at which folding stopped (minimum 2). */
  threshold: number;
  /** Map from file path to its containing FoldedNode id. */
  fileToNodeId: Map<string, string>;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  /** Number of underlying file-to-file edges aggregated here. */
  weight: number;
  /** Underlying parsed edges represented by this visual edge. */
  fileEdges: ParsedEdge[];
}

export type CanvasSelection =
  | { kind: "node"; nodeId: string }
  | { kind: "file"; nodeId: string; filePath: string }
  | null;

export interface FileCategorySummary {
  role: string;
  label: string;
  count: number;
  color: string;
}
