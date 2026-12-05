import fs from "node:fs";
import path from "node:path";
import type { EdgeKind, ParseResult } from "./types";

const VALID_EDGE_KINDS: ReadonlySet<string> = new Set<EdgeKind>([
  "import",
  "re-export",
  "dynamic-import",
  "require",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  if (!isRecord(value)) return false;
  return Object.values(value).every((v) => typeof v === "number");
}

function isKindCoverageSummary(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.total === "number" &&
    typeof value.resolved === "number" &&
    typeof value.external === "number" &&
    typeof value.excluded === "number" &&
    typeof value.unresolved === "number"
  );
}

/**
 * Runtime type guard verifying that a parsed JSON value conforms to the
 * Phase 3 ParseResult contract.
 */
export function isParseResult(value: unknown): value is ParseResult {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== 1) return false;
  if (typeof value.rootDir !== "string") return false;
  if (typeof value.parsedAt !== "string") return false;
  if (typeof value.adapter !== "string") return false;

  if (!Array.isArray(value.folders)) return false;
  if (!value.folders.every((f) => typeof f === "string")) return false;

  if (!Array.isArray(value.files)) return false;
  if (!Array.isArray(value.edges)) return false;
  if (value.routes !== undefined && !Array.isArray(value.routes)) return false;
  if (!isRecord(value.coverage)) return false;

  const { files: covFiles, imports: covImports, warnings } = value.coverage;
  if (!isRecord(covFiles) || !isRecord(covImports)) return false;

  if (
    !Array.isArray(warnings) ||
    !warnings.every((w) => typeof w === "string")
  ) {
    return false;
  }

  if (
    typeof covFiles.found !== "number" ||
    typeof covFiles.parsed !== "number" ||
    typeof covFiles.skipped !== "number" ||
    !isNumberRecord(covFiles.skippedByReason) ||
    !Array.isArray(covFiles.skippedExamples) ||
    !Array.isArray(covFiles.skippedDirectories)
  ) {
    return false;
  }

  for (const ex of covFiles.skippedExamples) {
    if (
      !isRecord(ex) ||
      typeof ex.path !== "string" ||
      typeof ex.reason !== "string"
    ) {
      return false;
    }
  }

  for (const dir of covFiles.skippedDirectories) {
    if (
      !isRecord(dir) ||
      typeof dir.path !== "string" ||
      typeof dir.reason !== "string"
    ) {
      return false;
    }
  }

  if (
    typeof covImports.total !== "number" ||
    typeof covImports.resolved !== "number" ||
    typeof covImports.external !== "number" ||
    typeof covImports.excluded !== "number" ||
    typeof covImports.unresolved !== "number" ||
    !isRecord(covImports.byKind) ||
    !isNumberRecord(covImports.externalByReason) ||
    !isNumberRecord(covImports.excludedByReason) ||
    !isNumberRecord(covImports.unresolvedByReason) ||
    !Array.isArray(covImports.unresolvedExamples)
  ) {
    return false;
  }

  for (const kind of VALID_EDGE_KINDS) {
    if (!isKindCoverageSummary(covImports.byKind[kind])) return false;
  }

  for (const ex of covImports.unresolvedExamples) {
    if (
      !isRecord(ex) ||
      typeof ex.from !== "string" ||
      typeof ex.specifier !== "string" ||
      typeof ex.kind !== "string" ||
      !VALID_EDGE_KINDS.has(ex.kind) ||
      typeof ex.reason !== "string" ||
      typeof ex.line !== "number"
    ) {
      return false;
    }
  }

  for (const file of value.files) {
    if (!isRecord(file)) return false;
    if (
      typeof file.path !== "string" ||
      typeof file.folder !== "string" ||
      typeof file.extension !== "string" ||
      typeof file.lineCount !== "number" ||
      typeof file.contentHash !== "string" ||
      typeof file.role !== "string" ||
      typeof file.fanIn !== "number" ||
      typeof file.fanOut !== "number"
    ) {
      return false;
    }
  }

  for (const edge of value.edges) {
    if (!isRecord(edge)) return false;
    if (
      typeof edge.from !== "string" ||
      typeof edge.to !== "string" ||
      typeof edge.kind !== "string" ||
      !VALID_EDGE_KINDS.has(edge.kind)
    ) {
      return false;
    }
  }

  if (Array.isArray(value.routes)) {
    for (const route of value.routes) {
      if (!isRecord(route)) return false;
      if (
        typeof route.method !== "string" ||
        typeof route.path !== "string" ||
        typeof route.filePath !== "string"
      ) {
        return false;
      }
    }
  }

  return true;
}

export function writeParseResult(filePath: string, result: ParseResult): void {
  const absPath = path.resolve(filePath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

export function readParseResult(filePath: string): ParseResult {
  const absPath = path.resolve(filePath);
  const raw = fs.readFileSync(absPath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (isRecord(parsed) && parsed.routes === undefined) {
    parsed.routes = [];
  }
  if (!isParseResult(parsed)) {
    throw new Error(`Invalid ParseResult data file: ${absPath}`);
  }
  return parsed;
}
