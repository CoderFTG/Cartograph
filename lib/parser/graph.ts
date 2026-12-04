import type { ParsedEdge, ParsedFile } from "./types";

/**
 * Removes duplicate (from, to, kind) edges and returns a deterministically
 * sorted edge list.
 */
export function deduplicateEdges(edges: ParsedEdge[]): ParsedEdge[] {
  const seen = new Set<string>();
  const result: ParsedEdge[] = [];

  for (const edge of edges) {
    const key = `${edge.from}\0${edge.to}\0${edge.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(edge);
  }

  result.sort((a, b) => {
    if (a.from !== b.from) return a.from.localeCompare(b.from);
    if (a.to !== b.to) return a.to.localeCompare(b.to);
    return a.kind.localeCompare(b.kind);
  });

  return result;
}

/**
 * Pure function over a file list and deduplicated edge list that computes
 * fan-in and fan-out counts per file (counting distinct neighbor files).
 */
export function computeFanMetrics(
  files: ParsedFile[],
  edges: ParsedEdge[],
): ParsedFile[] {
  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();

  for (const file of files) {
    outgoing.set(file.path, new Set());
    incoming.set(file.path, new Set());
  }

  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    outgoing.get(edge.from)?.add(edge.to);
    incoming.get(edge.to)?.add(edge.from);
  }

  return files.map((file) => ({
    ...file,
    fanIn: incoming.get(file.path)?.size ?? 0,
    fanOut: outgoing.get(file.path)?.size ?? 0,
  }));
}
