export { fallbackAdapter, selectAdapter } from "./adapter";
export type {
  AdapterContext,
  FileClassification,
  FileClassificationInput,
  FrameworkAdapter,
  RouteExtractionInput,
} from "./adapter";
export { extractCommonJsExports } from "./commonjs";
export type { CommonJsExportInfo } from "./commonjs";
export {
  DEFAULT_ADAPTERS,
  expressAdapter,
  nestjsAdapter,
  nextjsAdapter,
  reactAdapter,
} from "./adapters";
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
  ParsedRoute,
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
