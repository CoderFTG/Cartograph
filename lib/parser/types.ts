export type EdgeKind = "import" | "re-export" | "dynamic-import" | "require";

export interface ParsedFile {
  /** POSIX-normalized path relative to the repository root. */
  path: string;
  /** POSIX-normalized parent folder relative to root ("." for root-level files). */
  folder: string;
  /** Lowercase file extension including leading dot (e.g. ".ts", ".tsx"). */
  extension: string;
  /** Total number of lines in the file. */
  lineCount: number;
  /** SHA-256 hex digest of the file's UTF-8 contents. */
  contentHash: string;
  /** Structural role assigned by the active adapter. */
  role: string;
  /** Number of distinct files inside the repository that import this file. */
  fanIn: number;
  /** Number of distinct files inside the repository that this file imports. */
  fanOut: number;
}

export interface ParsedEdge {
  /** Source file path (POSIX-normalized, relative to root). */
  from: string;
  /** Target file path (POSIX-normalized, relative to root). */
  to: string;
  /** Kind of import statement that produced this edge. */
  kind: EdgeKind;
}

export interface ParsedRoute {
  /** HTTP method (e.g. "GET", "POST", "ALL"). */
  method: string;
  /** Full normalized route pattern (e.g. "/users/:id", "/api/health"). */
  path: string;
  /** Source file path (POSIX-normalized, relative to root) defining the route. */
  filePath: string;
}

export type FileSkipReason =
  | "declaration-file"
  | "unsupported-extension"
  | "read-error"
  | "excluded-by-adapter"
  | "symlink-outside-root"
  | "symlink-non-file";

export type ImportDisposition =
  | "resolved"
  | "external"
  | "excluded"
  | "unresolved";

export type ExternalImportReason =
  | "external-package"
  | "external-builtin"
  | "outside-repo";

export type ExcludedImportReason =
  | "declaration-file"
  | "non-code-asset"
  | "excluded-target";

export type UnresolvedImportReason =
  | "file-not-found"
  | "dynamic-non-literal"
  | "unresolvable-specifier";

export interface UnresolvedImportExample {
  from: string;
  specifier: string;
  kind: EdgeKind;
  reason: UnresolvedImportReason;
  line: number;
}

export interface KindCoverageSummary {
  total: number;
  resolved: number;
  external: number;
  excluded: number;
  unresolved: number;
}

export interface CoverageReport {
  files: {
    found: number;
    parsed: number;
    skipped: number;
    skippedByReason: Record<string, number>;
    skippedExamples: Array<{ path: string; reason: FileSkipReason }>;
    skippedDirectories: Array<{ path: string; reason: string }>;
  };
  imports: {
    total: number;
    resolved: number;
    external: number;
    excluded: number;
    unresolved: number;
    byKind: Record<EdgeKind, KindCoverageSummary>;
    externalByReason: Record<string, number>;
    excludedByReason: Record<string, number>;
    unresolvedByReason: Record<string, number>;
    unresolvedExamples: UnresolvedImportExample[];
  };
  warnings: string[];
}

export interface ParseResult {
  schemaVersion: 1;
  rootDir: string;
  parsedAt: string;
  adapter: string;
  folders: string[];
  files: ParsedFile[];
  edges: ParsedEdge[];
  routes: ParsedRoute[];
  coverage: CoverageReport;
}
