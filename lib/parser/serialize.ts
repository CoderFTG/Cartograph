import fs from "node:fs";
import path from "node:path";
import type { ParseResult } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  if (!Array.isArray(value.files)) return false;
  if (!Array.isArray(value.edges)) return false;
  if (!isRecord(value.coverage)) return false;
  if (!isRecord(value.coverage.files)) return false;
  if (!isRecord(value.coverage.imports)) return false;

  const fileCountCheck =
    typeof value.coverage.files.found === "number" &&
    typeof value.coverage.files.parsed === "number" &&
    typeof value.coverage.files.skipped === "number";
  if (!fileCountCheck) return false;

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
      (edge.kind !== "import" &&
        edge.kind !== "re-export" &&
        edge.kind !== "dynamic-import")
    ) {
      return false;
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
  if (!isParseResult(parsed)) {
    throw new Error(`Invalid ParseResult data file: ${absPath}`);
  }
  return parsed;
}
