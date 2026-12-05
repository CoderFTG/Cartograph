import fs from "node:fs";
import path from "node:path";

const TEST_FILE_PATTERN = /\.(test|spec|e2e-spec)\.[cm]?[jt]sx?$/i;
const BARREL_FILE_PATTERN = /^index\.[cm]?[jt]sx?$/i;
const CONFIG_FILE_PATTERN = /\.config\.[cm]?[jt]s$/i;
const HOOK_FILE_PATTERN = /^use([A-Z0-9]|-)/;

export function posixBasename(posixPath: string): string {
  const idx = posixPath.lastIndexOf("/");
  return idx === -1 ? posixPath : posixPath.slice(idx + 1);
}

export function stripExtension(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  return idx === -1 ? fileName : fileName.slice(0, idx);
}

export function isTestPath(posixPath: string): boolean {
  const base = posixBasename(posixPath);
  return (
    TEST_FILE_PATTERN.test(base) ||
    posixPath.includes("/__tests__/") ||
    posixPath.startsWith("__tests__/")
  );
}

export function isBarrelPath(posixPath: string, reExportCount: number): boolean {
  const base = posixBasename(posixPath);
  return BARREL_FILE_PATTERN.test(base) && reExportCount > 0;
}

export function isConfigPath(posixPath: string): boolean {
  const base = posixBasename(posixPath);
  return (
    CONFIG_FILE_PATTERN.test(base) ||
    /^instrumentation\.[cm]?[jt]s$/i.test(posixPath) ||
    /^src\/instrumentation\.[cm]?[jt]s$/i.test(posixPath)
  );
}

export function isHookPath(posixPath: string): boolean {
  const base = stripExtension(posixBasename(posixPath));
  return (
    HOOK_FILE_PATTERN.test(base) ||
    posixPath.startsWith("hooks/") ||
    posixPath.startsWith("src/hooks/") ||
    posixPath.includes("/hooks/")
  );
}

export function isLibPath(folder: string): boolean {
  return (
    folder === "lib" ||
    folder.startsWith("lib/") ||
    folder === "src/lib" ||
    folder.startsWith("src/lib/") ||
    folder === "utils" ||
    folder.startsWith("utils/") ||
    folder === "src/utils" ||
    folder.startsWith("src/utils/") ||
    folder === "helpers" ||
    folder.startsWith("helpers/")
  );
}

export function isComponentPath(posixPath: string, extension: string): boolean {
  return (
    extension === ".tsx" ||
    extension === ".jsx" ||
    posixPath.startsWith("components/") ||
    posixPath.startsWith("src/components/") ||
    posixPath.includes("/components/")
  );
}

/**
 * Reads dependency names from root `package.json` if present.
 * Returns an empty set when missing or unreadable.
 */
export function readPackageDependencies(rootDir: string): Set<string> {
  const pkgPath = path.join(rootDir, "package.json");
  const deps = new Set<string>();

  try {
    if (!fs.existsSync(pkgPath)) {
      return deps;
    }
    const raw = fs.readFileSync(pkgPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return deps;
    }

    const record = parsed as Record<string, unknown>;
    for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
      const section = record[field];
      if (typeof section === "object" && section !== null && !Array.isArray(section)) {
        for (const name of Object.keys(section)) {
          deps.add(name);
        }
      }
    }
  } catch {
    return deps;
  }

  return deps;
}
