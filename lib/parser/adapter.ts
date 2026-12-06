import type { SourceFile } from "ts-morph";
import type { ParsedRoute } from "./types";

export interface AdapterContext {
  rootDir: string;
  files: string[];
}

export interface FileClassificationInput {
  path: string;
  folder: string;
  extension: string;
  exportCount: number;
  reExportCount: number;
  hasDefaultExport: boolean;
  exportedNames?: string[];
  sourceFile?: SourceFile;
}

export interface FileClassification {
  role: string;
  isEntryPoint: boolean;
  excludeReason?: string;
}

export interface RouteExtractionInput {
  path: string;
  sourceFile: SourceFile;
  rootDir?: string;
}

export interface FrameworkAdapter {
  readonly name: string;
  matches(context: AdapterContext): boolean;
  classifyFile(file: FileClassificationInput): FileClassification;
  extractRoutes?(input: RouteExtractionInput): ParsedRoute[];
}

const TEST_FILE_PATTERN = /\.(test|spec)\.[cm]?[jt]sx?$/i;
const BARREL_FILE_PATTERN = /^index\.[cm]?[jt]sx?$/i;
const ENTRY_FILE_PATTERN = /^(index|main|cli|server|app)\.[cm]?[jt]sx?$/i;

function basename(posixPath: string): string {
  const idx = posixPath.lastIndexOf("/");
  return idx === -1 ? posixPath : posixPath.slice(idx + 1);
}

/**
 * Default adapter that assumes no framework conventions.
 * Classifies files solely by generic JS/TS module structure.
 */
export const fallbackAdapter: FrameworkAdapter = {
  name: "fallback",
  matches(): boolean {
    return true;
  },
  classifyFile(file: FileClassificationInput): FileClassification {
    const base = basename(file.path);

    if (
      TEST_FILE_PATTERN.test(base) ||
      file.path.includes("/__tests__/") ||
      file.path.startsWith("__tests__/")
    ) {
      return { role: "test", isEntryPoint: false };
    }

    if (BARREL_FILE_PATTERN.test(base) && file.reExportCount > 0) {
      return { role: "barrel", isEntryPoint: file.folder === "." };
    }

    if (
      (file.folder === "." && ENTRY_FILE_PATTERN.test(base)) ||
      file.folder === "bin" ||
      file.folder.startsWith("bin/")
    ) {
      return { role: "entry-point", isEntryPoint: true };
    }

    return { role: "module", isEntryPoint: false };
  },
};

export function selectAdapter(
  adapters: FrameworkAdapter[],
  context: AdapterContext,
): FrameworkAdapter {
  for (const adapter of adapters) {
    if (adapter.matches(context)) {
      return adapter;
    }
  }
  return fallbackAdapter;
}
