import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FileSkipReason } from "./types";

export interface WalkedSourceFile {
  absPath: string;
  path: string;
  folder: string;
  extension: string;
  lineCount: number;
  contentHash: string;
}

export interface SkippedFile {
  path: string;
  reason: FileSkipReason;
}

export interface SkippedDirectory {
  path: string;
  reason: string;
}

export interface WalkResult {
  rootDir: string;
  filesFound: number;
  sourceFiles: WalkedSourceFile[];
  skippedFiles: SkippedFile[];
  skippedDirectories: SkippedDirectory[];
}

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".cache",
  ".nyc_output",
]);

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".cts",
  ".mjs",
  ".cjs",
]);

const DECLARATION_SUFFIXES = [".d.ts", ".d.mts", ".d.cts"];

export function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

function isDeclarationFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return DECLARATION_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

function getFolder(posixRelPath: string): string {
  const idx = posixRelPath.lastIndexOf("/");
  return idx === -1 ? "." : posixRelPath.slice(0, idx);
}

function countLines(content: string): number {
  if (content.length === 0) return 0;
  return content.split(/\r?\n/).length;
}

function hashContent(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Walks a directory tree structurally (never truncating by line count or size)
 * and records every discovered file as either a parseable source file or a
 * skipped file with an explicit reason.
 */
export function walkRepository(inputDir: string): WalkResult {
  const rootDir = path.resolve(inputDir);
  if (!fs.existsSync(rootDir)) {
    throw new Error(`Directory does not exist: ${rootDir}`);
  }
  const rootStat = fs.statSync(rootDir);
  if (!rootStat.isDirectory()) {
    throw new Error(`Path is not a directory: ${rootDir}`);
  }
  const realRootDir = fs.realpathSync(rootDir);

  const sourceFiles: WalkedSourceFile[] = [];
  const skippedFiles: SkippedFile[] = [];
  const skippedDirectories: SkippedDirectory[] = [];
  let filesFound = 0;

  function visit(currentDir: string): void {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const absPath = path.join(currentDir, entry.name);
      const relPath = toPosixPath(path.relative(rootDir, absPath));

      if (entry.isSymbolicLink()) {
        // Avoid symlink cycles or escaping the repository's real root.
        let targetStat: fs.Stats;
        let realTarget: string;
        try {
          targetStat = fs.statSync(absPath);
          realTarget = fs.realpathSync(absPath);
        } catch {
          filesFound += 1;
          skippedFiles.push({ path: relPath, reason: "read-error" });
          continue;
        }
        if (targetStat.isDirectory()) {
          skippedDirectories.push({ path: relPath, reason: "symlink-directory" });
          continue;
        }
        if (!targetStat.isFile()) {
          filesFound += 1;
          skippedFiles.push({ path: relPath, reason: "symlink-non-file" });
          continue;
        }
        const relToRealRoot = path.relative(realRootDir, realTarget);
        const insideRealRoot =
          relToRealRoot !== "" &&
          !relToRealRoot.startsWith("..") &&
          !path.isAbsolute(relToRealRoot);
        if (!insideRealRoot) {
          filesFound += 1;
          skippedFiles.push({ path: relPath, reason: "symlink-outside-root" });
          continue;
        }
      }

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) {
          skippedDirectories.push({ path: relPath, reason: "ignored-directory" });
          continue;
        }
        visit(absPath);
        continue;
      }

      if (!entry.isFile() && !entry.isSymbolicLink()) {
        continue;
      }

      filesFound += 1;

      if (isDeclarationFile(entry.name)) {
        skippedFiles.push({ path: relPath, reason: "declaration-file" });
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) {
        skippedFiles.push({ path: relPath, reason: "unsupported-extension" });
        continue;
      }

      let content: string;
      try {
        content = fs.readFileSync(absPath, "utf8");
      } catch {
        skippedFiles.push({ path: relPath, reason: "read-error" });
        continue;
      }

      sourceFiles.push({
        absPath,
        path: relPath,
        folder: getFolder(relPath),
        extension: ext,
        lineCount: countLines(content),
        contentHash: hashContent(content),
      });
    }
  }

  visit(rootDir);

  return {
    rootDir,
    filesFound,
    sourceFiles,
    skippedFiles,
    skippedDirectories,
  };
}
