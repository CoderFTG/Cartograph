import type { ParsedEdge, ParsedFile } from "@/lib/parser/types";

export type InsightKind = "unimported" | "high-fan-in" | "cycle" | "oversized";

export interface UnimportedInsightItem {
  path: string;
  fanOut: number;
}

export interface HighFanInInsightItem {
  path: string;
  fanIn: number;
}

export interface CycleInsightItem {
  /** Shortest cycle path within the SCC, starting and ending with the same file. */
  cyclePath: string[];
  /** All files belonging to this strongly connected component, sorted. */
  members: string[];
}

export interface OversizedInsightItem {
  path: string;
  lineCount: number;
}

export interface RepoInsights {
  unimported: {
    sentence: string;
    items: UnimportedInsightItem[];
  };
  highFanIn: {
    sentence: string;
    items: HighFanInInsightItem[];
  };
  cycles: {
    sentence: string;
    items: CycleInsightItem[];
  };
  oversized: {
    sentence: string;
    items: OversizedInsightItem[];
  };
  totalCount: number;
}

export const INSIGHT_SENTENCES: Record<InsightKind, string> = {
  unimported: "Nothing in this repository imports this file.",
  "high-fan-in": "An unusual number of files depend on this file.",
  cycle: "These files form an import cycle.",
  oversized: "This file is unusually long.",
};

const FRAMEWORK_REACHED_ROLES = new Set([
  "page",
  "route",
  "layout",
  "middleware",
  "config",
  "entry-point",
  "test",
  "loading",
  "error",
  "not-found",
  "global-error",
  "template",
  "default",
]);

const FRAMEWORK_REACHED_PATH_PATTERNS: RegExp[] = [
  /(^|\/)(page|route|layout|loading|error|not-found|global-error|template|default|middleware|proxy)\.[cm]?[jt]sx?$/i,
  /(^|\/)instrumentation(\.client)?\.[cm]?[jt]sx?$/i,
  /(^|\/)pages\/.*\.[cm]?[jt]sx?$/i,
  /(^|\/)api\/.*\.[cm]?[jt]sx?$/i,
  /\.config(\.[^/]+)?\.[cm]?[jt]sx?$/i,
];

const OVERSIZED_LINE_THRESHOLD = 400;
const MIN_HIGH_FAN_IN_THRESHOLD = 5;

export function isFrameworkReached(file: ParsedFile): boolean {
  if (FRAMEWORK_REACHED_ROLES.has(file.role)) {
    return true;
  }
  return FRAMEWORK_REACHED_PATH_PATTERNS.some((pattern) =>
    pattern.test(file.path),
  );
}

/**
 * Iterative Tarjan's strongly connected components algorithm.
 * Uses an explicit call stack so large repositories cannot overflow the JS stack.
 */
function findStronglyConnectedComponents(
  filePaths: string[],
  adjacency: Map<string, string[]>,
): string[][] {
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const tarjanStack: string[] = [];
  const sccs: string[][] = [];

  interface Frame {
    node: string;
    neighbors: string[];
    neighborIndex: number;
  }

  for (const startNode of filePaths) {
    if (indices.has(startNode)) continue;

    const callStack: Frame[] = [
      {
        node: startNode,
        neighbors: adjacency.get(startNode) ?? [],
        neighborIndex: 0,
      },
    ];
    indices.set(startNode, nextIndex);
    lowlink.set(startNode, nextIndex);
    nextIndex += 1;
    tarjanStack.push(startNode);
    onStack.add(startNode);

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1];
      if (frame.neighborIndex < frame.neighbors.length) {
        const neighbor = frame.neighbors[frame.neighborIndex];
        frame.neighborIndex += 1;

        if (!indices.has(neighbor)) {
          indices.set(neighbor, nextIndex);
          lowlink.set(neighbor, nextIndex);
          nextIndex += 1;
          tarjanStack.push(neighbor);
          onStack.add(neighbor);
          callStack.push({
            node: neighbor,
            neighbors: adjacency.get(neighbor) ?? [],
            neighborIndex: 0,
          });
        } else if (onStack.has(neighbor)) {
          const currentLow = lowlink.get(frame.node) ?? 0;
          const neighborIdx = indices.get(neighbor) ?? 0;
          if (neighborIdx < currentLow) {
            lowlink.set(frame.node, neighborIdx);
          }
        }
      } else {
        if (lowlink.get(frame.node) === indices.get(frame.node)) {
          const component: string[] = [];
          while (tarjanStack.length > 0) {
            const member = tarjanStack.pop()!;
            onStack.delete(member);
            component.push(member);
            if (member === frame.node) break;
          }
          sccs.push(component);
        }

        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1].node;
          const parentLow = lowlink.get(parent) ?? 0;
          const childLow = lowlink.get(frame.node) ?? 0;
          if (childLow < parentLow) {
            lowlink.set(parent, childLow);
          }
        }
      }
    }
  }

  return sccs;
}

/**
 * Iterative BFS within an SCC to extract one concrete shortest cycle
 * starting and ending at `start`.
 */
function extractShortestCycle(
  start: string,
  membersSet: Set<string>,
  adjacency: Map<string, string[]>,
): string[] {
  const parent = new Map<string, string>();
  const visited = new Set<string>();
  const queue: string[] = [];

  const initialNeighbors = adjacency.get(start) ?? [];
  for (const next of initialNeighbors) {
    if (!membersSet.has(next)) continue;
    if (next === start) {
      return [start, start];
    }
    if (!visited.has(next)) {
      visited.add(next);
      parent.set(next, start);
      queue.push(next);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    const neighbors = adjacency.get(current) ?? [];
    for (const next of neighbors) {
      if (!membersSet.has(next)) continue;
      if (next === start) {
        const path: string[] = [start];
        let cursor: string | undefined = current;
        while (cursor !== undefined && cursor !== start) {
          path.push(cursor);
          cursor = parent.get(cursor);
        }
        path.push(start);
        path.reverse();
        return path;
      }
      if (!visited.has(next)) {
        visited.add(next);
        parent.set(next, current);
        queue.push(next);
      }
    }
  }

  return [start];
}

function computeHighFanInThreshold(files: ParsedFile[]): number {
  if (files.length === 0) return MIN_HIGH_FAN_IN_THRESHOLD;
  let sum = 0;
  for (const file of files) {
    sum += file.fanIn;
  }
  const mean = sum / files.length;

  let sqDiffSum = 0;
  for (const file of files) {
    const diff = file.fanIn - mean;
    sqDiffSum += diff * diff;
  }
  const stdDev = Math.sqrt(sqDiffSum / files.length);
  return Math.max(MIN_HIGH_FAN_IN_THRESHOLD, Math.ceil(mean + 2 * stdDev));
}

export function computeRepoInsights(
  files: ParsedFile[],
  edges: ParsedEdge[],
): RepoInsights {
  const unimported: UnimportedInsightItem[] = [];
  const oversized: OversizedInsightItem[] = [];
  const highFanIn: HighFanInInsightItem[] = [];

  const highFanInThreshold = computeHighFanInThreshold(files);

  const filePaths: string[] = [];
  const adjacency = new Map<string, string[]>();

  for (const file of files) {
    filePaths.push(file.path);
    adjacency.set(file.path, []);

    if (file.fanIn === 0 && !isFrameworkReached(file)) {
      unimported.push({ path: file.path, fanOut: file.fanOut });
    }

    if (file.fanIn >= highFanInThreshold) {
      highFanIn.push({ path: file.path, fanIn: file.fanIn });
    }

    if (file.role !== "test" && file.lineCount > OVERSIZED_LINE_THRESHOLD) {
      oversized.push({ path: file.path, lineCount: file.lineCount });
    }
  }

  filePaths.sort((a, b) => a.localeCompare(b));

  const selfLoops = new Set<string>();
  for (const edge of edges) {
    const list = adjacency.get(edge.from);
    if (list && adjacency.has(edge.to)) {
      list.push(edge.to);
      if (edge.from === edge.to) {
        selfLoops.add(edge.from);
      }
    }
  }

  for (const list of adjacency.values()) {
    list.sort((a, b) => a.localeCompare(b));
  }

  const sccs = findStronglyConnectedComponents(filePaths, adjacency);
  const cycles: CycleInsightItem[] = [];

  for (const component of sccs) {
    if (component.length > 1 || (component.length === 1 && selfLoops.has(component[0]))) {
      const members = [...component].sort((a, b) => a.localeCompare(b));
      const membersSet = new Set(members);
      const cyclePath = extractShortestCycle(members[0], membersSet, adjacency);
      cycles.push({ cyclePath, members });
    }
  }

  unimported.sort(
    (a, b) => b.fanOut - a.fanOut || a.path.localeCompare(b.path),
  );
  highFanIn.sort(
    (a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path),
  );
  cycles.sort(
    (a, b) =>
      a.cyclePath.length - b.cyclePath.length ||
      a.members[0].localeCompare(b.members[0]),
  );
  oversized.sort(
    (a, b) => b.lineCount - a.lineCount || a.path.localeCompare(b.path),
  );

  const totalCount =
    unimported.length + highFanIn.length + cycles.length + oversized.length;

  return {
    unimported: {
      sentence: INSIGHT_SENTENCES.unimported,
      items: unimported,
    },
    highFanIn: {
      sentence: INSIGHT_SENTENCES["high-fan-in"],
      items: highFanIn,
    },
    cycles: {
      sentence: INSIGHT_SENTENCES.cycle,
      items: cycles,
    },
    oversized: {
      sentence: INSIGHT_SENTENCES.oversized,
      items: oversized,
    },
    totalCount,
  };
}
