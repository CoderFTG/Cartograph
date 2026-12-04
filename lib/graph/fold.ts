import type { ParsedEdge, ParsedFile } from "@/lib/parser/types";
import type { FoldedNode, FoldResult } from "./types";

const MAX_READABLE_NODES = 24;
const INITIAL_THRESHOLD = 2;

function depthOf(folder: string): number {
  return folder === "." ? 0 : folder.split("/").length;
}

function parentOf(folder: string): string | null {
  if (folder === ".") return null;
  const idx = folder.lastIndexOf("/");
  return idx === -1 ? "." : folder.slice(0, idx);
}

/**
 * Compute shortest unique suffix labels for a set of folder paths.
 * "." is always labeled "(root)".
 */
export function computeUniqueLabels(folderIds: string[]): Map<string, string> {
  const labels = new Map<string, string>();
  const nonRoot = folderIds.filter((id) => id !== ".");

  if (folderIds.includes(".")) {
    labels.set(".", "(root)");
  }

  const segmentsById = new Map<string, string[]>();
  const depthById = new Map<string, number>();

  for (const id of nonRoot) {
    segmentsById.set(id, id.split("/"));
    depthById.set(id, 1);
  }

  let unresolved = [...nonRoot];
  while (unresolved.length > 0) {
    const groups = new Map<string, string[]>();
    for (const id of unresolved) {
      const segs = segmentsById.get(id)!;
      const k = depthById.get(id)!;
      const candidate = segs.slice(Math.max(0, segs.length - k)).join("/");
      const list = groups.get(candidate) ?? [];
      list.push(id);
      groups.set(candidate, list);
    }

    const nextUnresolved: string[] = [];
    for (const [candidate, ids] of groups) {
      if (ids.length === 1) {
        labels.set(ids[0], candidate);
      } else {
        for (const id of ids) {
          const segs = segmentsById.get(id)!;
          const k = depthById.get(id)!;
          if (k >= segs.length) {
            labels.set(id, id);
          } else {
            depthById.set(id, k + 1);
            nextUnresolved.push(id);
          }
        }
      }
    }
    unresolved = nextUnresolved;
  }

  return labels;
}

/**
 * Run a single fresh folding pass at a given file-count threshold.
 * Processes directories strictly deepest-first so no merge at depth d
 * changes what another folder at depth d sees.
 */
function runFoldingPass(
  files: ParsedFile[],
  threshold: number,
): Map<string, ParsedFile[]> {
  const buckets = new Map<string, ParsedFile[]>();
  for (const file of files) {
    const existing = buckets.get(file.folder);
    if (existing) {
      existing.push(file);
    } else {
      buckets.set(file.folder, [file]);
    }
  }

  let maxDepth = 0;
  for (const folder of buckets.keys()) {
    const d = depthOf(folder);
    if (d > maxDepth) maxDepth = d;
  }

  for (let depth = maxDepth; depth >= 1; depth -= 1) {
    const foldersAtDepth = Array.from(buckets.keys())
      .filter((f) => depthOf(f) === depth)
      .sort();

    // Snapshot counts before mutating parents at depth - 1.
    const snapshot = foldersAtDepth.map((f) => ({
      folder: f,
      count: buckets.get(f)?.length ?? 0,
    }));

    for (const { folder, count } of snapshot) {
      if (count < threshold) {
        const parent = parentOf(folder);
        if (parent !== null) {
          const moving = buckets.get(folder) ?? [];
          const target = buckets.get(parent) ?? [];
          target.push(...moving);
          buckets.set(parent, target);
          buckets.delete(folder);
        }
      }
    }
  }

  for (const [folder, list] of buckets) {
    if (list.length === 0) {
      buckets.delete(folder);
    }
  }

  return buckets;
}

/**
 * If the root "." has only 1 file (and no parent above it to merge into),
 * fold that file into the most-connected or largest sibling node so every
 * node holds more than one file whenever the repo has > 1 file.
 */
function absorbSingletonRoot(
  buckets: Map<string, ParsedFile[]>,
  edges: ParsedEdge[],
): void {
  const rootFiles = buckets.get(".");
  if (!rootFiles || rootFiles.length !== 1 || buckets.size <= 1) {
    return;
  }

  const singlePath = rootFiles[0].path;
  const fileToBucket = new Map<string, string>();
  for (const [folder, list] of buckets) {
    if (folder === ".") continue;
    for (const f of list) {
      fileToBucket.set(f.path, folder);
    }
  }

  const connectionCounts = new Map<string, number>();
  for (const edge of edges) {
    if (edge.from === singlePath) {
      const target = fileToBucket.get(edge.to);
      if (target) {
        connectionCounts.set(target, (connectionCounts.get(target) ?? 0) + 1);
      }
    } else if (edge.to === singlePath) {
      const source = fileToBucket.get(edge.from);
      if (source) {
        connectionCounts.set(source, (connectionCounts.get(source) ?? 0) + 1);
      }
    }
  }

  const candidates = Array.from(buckets.keys())
    .filter((k) => k !== ".")
    .sort((a, b) => {
      const connDiff =
        (connectionCounts.get(b) ?? 0) - (connectionCounts.get(a) ?? 0);
      if (connDiff !== 0) return connDiff;
      const sizeDiff =
        (buckets.get(b)?.length ?? 0) - (buckets.get(a)?.length ?? 0);
      if (sizeDiff !== 0) return sizeDiff;
      return a.localeCompare(b);
    });

  if (candidates.length > 0) {
    const dest = candidates[0];
    buckets.get(dest)!.push(rootFiles[0]);
    buckets.delete(".");
  }
}

/**
 * Fold repository directories into readable nodes.
 * Starts at threshold = 2 and raises the threshold until node count <= 24.
 */
export function foldDirectories(
  files: ParsedFile[],
  edges: ParsedEdge[],
): FoldResult {
  if (files.length === 0) {
    return { nodes: [], threshold: INITIAL_THRESHOLD, fileToNodeId: new Map() };
  }

  let threshold = INITIAL_THRESHOLD;
  let buckets = runFoldingPass(files, threshold);
  absorbSingletonRoot(buckets, edges);

  while (buckets.size > MAX_READABLE_NODES && threshold < files.length) {
    threshold += 1;
    buckets = runFoldingPass(files, threshold);
    absorbSingletonRoot(buckets, edges);
  }

  const fileToNodeId = new Map<string, string>();
  for (const [folderId, folderFiles] of buckets) {
    for (const f of folderFiles) {
      fileToNodeId.set(f.path, folderId);
    }
  }

  const fanInByNode = new Map<string, number>();
  const fanOutByNode = new Map<string, number>();
  for (const edge of edges) {
    const fromNode = fileToNodeId.get(edge.from);
    const toNode = fileToNodeId.get(edge.to);
    if (!fromNode || !toNode || fromNode === toNode) continue;
    fanOutByNode.set(fromNode, (fanOutByNode.get(fromNode) ?? 0) + 1);
    fanInByNode.set(toNode, (fanInByNode.get(toNode) ?? 0) + 1);
  }

  const folderIds = Array.from(buckets.keys()).sort();
  const labels = computeUniqueLabels(folderIds);

  const nodes: FoldedNode[] = folderIds.map((id) => {
    const sortedFiles = [...(buckets.get(id) ?? [])].sort(
      (a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path),
    );
    return {
      id,
      label: labels.get(id) ?? id,
      files: sortedFiles,
      fanIn: fanInByNode.get(id) ?? 0,
      fanOut: fanOutByNode.get(id) ?? 0,
    };
  });

  return { nodes, threshold, fileToNodeId };
}
