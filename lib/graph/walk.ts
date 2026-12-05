import type { ParsedEdge } from "@/lib/parser/types";

export type WalkDirection = "dependents" | "dependencies";

export interface WalkEntry {
  path: string;
  depth: number;
}

export const DEFAULT_WALK_DEPTH = 2;

/**
 * Transitive BFS walk over the parsed edge list from `startPath`.
 * - "dependents" (blast radius): follows incoming edges (edge.to === current -> edge.from).
 * - "dependencies" (dependency chain): follows outgoing edges (edge.from === current -> edge.to).
 */
export function walkGraph(
  startPath: string,
  edges: ParsedEdge[],
  direction: WalkDirection,
  maxDepth: number = DEFAULT_WALK_DEPTH,
): WalkEntry[] {
  if (maxDepth <= 0) return [];

  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const key = direction === "dependents" ? edge.to : edge.from;
    const neighbor = direction === "dependents" ? edge.from : edge.to;
    let list = adjacency.get(key);
    if (!list) {
      list = [];
      adjacency.set(key, list);
    }
    list.push(neighbor);
  }

  const visited = new Set<string>([startPath]);
  const result: WalkEntry[] = [];
  const queue: WalkEntry[] = [{ path: startPath, depth: 0 }];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head++];
    if (current.depth >= maxDepth) continue;

    const neighbors = adjacency.get(current.path);
    if (!neighbors) continue;

    for (const nextPath of neighbors) {
      if (visited.has(nextPath)) continue;
      visited.add(nextPath);
      const entry: WalkEntry = { path: nextPath, depth: current.depth + 1 };
      result.push(entry);
      queue.push(entry);
    }
  }

  result.sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path));
  return result;
}
