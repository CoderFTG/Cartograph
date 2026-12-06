import type {
  AdapterContext,
  FileClassification,
  FileClassificationInput,
  FrameworkAdapter,
} from "../adapter";
import {
  isBarrelPath,
  isConfigPath,
  isTestPath,
  readPackageDependencies,
} from "./shared";

const EXPRESS_ENTRY_PATTERN =
  /^(?:src\/)?(?:server|app|index|main)\.[cm]?[jt]s$/i;

const TEST_FOLDERS = new Set(["test", "tests", "__tests__"]);

const FOLDER_ROLE_TABLE: ReadonlyArray<
  readonly [ReadonlySet<string>, { role: string; isEntryPoint: boolean }]
> = [
  [
    new Set(["route", "routes", "router", "routers"]),
    { role: "route", isEntryPoint: true },
  ],
  [
    new Set(["controller", "controllers"]),
    { role: "controller", isEntryPoint: false },
  ],
  [
    new Set(["middleware", "middlewares"]),
    { role: "middleware", isEntryPoint: false },
  ],
  [
    new Set(["service", "services"]),
    { role: "service", isEntryPoint: false },
  ],
  [
    new Set(["repository", "repositories"]),
    { role: "repository", isEntryPoint: false },
  ],
  [
    new Set(["model", "models", "schema", "schemas", "entity", "entities"]),
    { role: "model", isEntryPoint: false },
  ],
  [
    new Set(["validator", "validators", "validation", "validations"]),
    { role: "validator", isEntryPoint: false },
  ],
  [
    new Set(["config", "configs"]),
    { role: "config", isEntryPoint: false },
  ],
  [
    new Set(["lib", "libs", "util", "utils", "helper", "helpers", "shared"]),
    { role: "lib", isEntryPoint: false },
  ],
];

function getLowerFolderSegments(folder: string): string[] {
  if (folder === "." || folder === "") return [];
  return folder.split("/").map((seg) => seg.toLowerCase());
}

/**
 * Express framework adapter: classifies files by directory convention
 * (accepting both singular and plural folder names) and leaves routes empty.
 */
export const expressAdapter: FrameworkAdapter = {
  name: "express",

  matches(context: AdapterContext): boolean {
    const deps = readPackageDependencies(context.rootDir);
    return deps.has("express");
  },

  classifyFile(file: FileClassificationInput): FileClassification {
    const segments = getLowerFolderSegments(file.folder);

    if (
      isTestPath(file.path) ||
      segments.some((seg) => TEST_FOLDERS.has(seg))
    ) {
      return { role: "test", isEntryPoint: false };
    }

    if (
      EXPRESS_ENTRY_PATTERN.test(file.path) ||
      segments[0] === "bin"
    ) {
      return { role: "entry-point", isEntryPoint: true };
    }

    if (isConfigPath(file.path)) {
      return { role: "config", isEntryPoint: false };
    }

    // Match from innermost folder outward so e.g. routes/middleware/auth.js -> middleware.
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const seg = segments[i];
      for (const [folderNames, classification] of FOLDER_ROLE_TABLE) {
        if (folderNames.has(seg)) {
          return classification;
        }
      }
    }

    if (isBarrelPath(file.path, file.reExportCount)) {
      return { role: "barrel", isEntryPoint: false };
    }

    return { role: "module", isEntryPoint: false };
  },
};
