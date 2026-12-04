export { fallbackAdapter, selectAdapter } from "./adapter";
export type {
  AdapterContext,
  FileClassification,
  FileClassificationInput,
  FrameworkAdapter,
} from "./adapter";
export { computeFanMetrics, deduplicateEdges } from "./graph";
export { parseRepository } from "./parser";
export type { ParseOptions } from "./parser";
export { isParseResult, readParseResult, writeParseResult } from "./serialize";
export type {
  CoverageReport,
  EdgeKind,
  ExcludedImportReason,
  ExternalImportReason,
  FileSkipReason,
  ImportDisposition,
  KindCoverageSummary,
  ParseResult,
  ParsedEdge,
  ParsedFile,
  UnresolvedImportExample,
  UnresolvedImportReason,
} from "./types";
export { toPosixPath, walkRepository } from "./walker";
export type {
  SkippedDirectory,
  SkippedFile,
  WalkedSourceFile,
  WalkResult,
} from "./walker";
