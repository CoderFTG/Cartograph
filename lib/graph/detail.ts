import type { ParsedEdge, ParsedFile, ParseResult } from "@/lib/parser/types";
import { summarizeFileCategories } from "./categories";
import type { FileCategorySummary, FoldedNode } from "./types";

export interface RepoSummary {
  repoName: string;
  framework: string;
  fileCount: number;
  importCount: number;
  routeCount: number;
  unidentifiedCount: number;
  mostDependedOn: ParsedFile[];
  startReadingFiles: ParsedFile[];
}

export interface FileDetail {
  file: ParsedFile;
  dependencies: string[];
  dependents: string[];
}

export interface FolderDetail {
  node: FoldedNode;
  categories: FileCategorySummary[];
  files: ParsedFile[];
}

const UNIDENTIFIED_ROLES = new Set(["module", "unknown", "unclassified"]);

export function getRepoName(rootDir: string): string {
  const trimmed = rootDir.replace(/[\\/]+$/, "");
  if (!trimmed) return "repository";
  const segments = trimmed.split(/[\\/]/);
  return segments[segments.length - 1] || "repository";
}

export function computeRepoSummary(parseResult: ParseResult): RepoSummary {
  const { files, edges, adapter, rootDir } = parseResult;

  let routeCount = 0;
  let unidentifiedCount = 0;
  for (const file of files) {
    if (file.role === "route") {
      routeCount += 1;
    }
    if (UNIDENTIFIED_ROLES.has(file.role)) {
      unidentifiedCount += 1;
    }
  }

  const mostDependedOn = files
    .filter((f) => f.fanIn > 0)
    .sort((a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path));

  const startReadingFiles = files
    .filter((f) => f.fanIn === 0)
    .sort((a, b) => {
      const aEntry = a.role === "entry-point" ? 0 : 1;
      const bEntry = b.role === "entry-point" ? 0 : 1;
      if (aEntry !== bEntry) return aEntry - bEntry;
      return b.fanOut - a.fanOut || a.path.localeCompare(b.path);
    });

  return {
    repoName: getRepoName(rootDir),
    framework: adapter,
    fileCount: files.length,
importCount: parseResult.coverage.imports.total,
    routeCount,
    unidentifiedCount,
    mostDependedOn,
    startReadingFiles,
  };
}

export function computeFileDetail(
  filePath: string,
  filesByPath: ReadonlyMap<string, ParsedFile>,
  edges: ParsedEdge[],
): FileDetail | null {
  const file = filesByPath.get(filePath);
  if (!file) return null;

  const dependencySet = new Set<string>();
  const dependentSet = new Set<string>();

  for (const edge of edges) {
    if (edge.from === filePath) {
      dependencySet.add(edge.to);
    }
    if (edge.to === filePath) {
      dependentSet.add(edge.from);
    }
  }

  return {
    file,
    dependencies: Array.from(dependencySet).sort((a, b) => a.localeCompare(b)),
    dependents: Array.from(dependentSet).sort((a, b) => a.localeCompare(b)),
  };
}

export function computeFolderDetail(node: FoldedNode): FolderDetail {
  return {
    node,
    categories: summarizeFileCategories(node.files),
    files: node.files,
  };
}
