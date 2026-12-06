import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { Node, Project, SyntaxKind, ts } from "ts-morph";
import {
  type FrameworkAdapter,
  selectAdapter,
} from "./adapter";
import { DEFAULT_ADAPTERS } from "./adapters";
import { extractCommonJsExports } from "./commonjs";
import { computeFanMetrics, deduplicateEdges } from "./graph";
import type {
  CoverageReport,
  EdgeKind,
  ExcludedImportReason,
  ExternalImportReason,
  KindCoverageSummary,
  ParseResult,
  ParsedEdge,
  ParsedFile,
  ParsedRoute,
  UnresolvedImportExample,
  UnresolvedImportReason,
} from "./types";
import {
  type SkippedFile,
  type WalkedSourceFile,
  toPosixPath,
  walkRepository,
} from "./walker";

export interface ParseOptions {
  adapters?: FrameworkAdapter[];
  maxExamplesPerReason?: number;
}

const BUILTIN_SET = new Set(
  builtinModules.flatMap((m) => [m, m.replace(/^node:/, "")]),
);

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

const DEFAULT_COMPILER_OPTIONS: ts.CompilerOptions = {
  allowJs: true,
  checkJs: false,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  skipLibCheck: true,
};

function normalizeLookupPath(filePath: string): string {
  const resolved = toPosixPath(path.resolve(filePath));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInsideRoot(rootDir: string, targetPath: string): boolean {
  const rel = path.relative(rootDir, targetPath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function isDeclarationPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return (
    lower.endsWith(".d.ts") ||
    lower.endsWith(".d.mts") ||
    lower.endsWith(".d.cts")
  );
}

function isNodePrefixSpecifier(specifier: string): boolean {
  return specifier.startsWith("node:");
}

function isBuiltinName(specifier: string): boolean {
  const rootPkg = specifier.split("/")[0];
  return BUILTIN_SET.has(rootPkg) || BUILTIN_SET.has(specifier);
}

function isRelativeOrRootSpecifier(specifier: string): boolean {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../") ||
    specifier.startsWith("/")
  );
}

function matchesTsConfigPathAlias(
  specifier: string,
  paths: ts.MapLike<string[]> | undefined,
): string[] {
  if (!paths) return [];
  const candidates: string[] = [];

  for (const [pattern, targets] of Object.entries(paths)) {
    const starIdx = pattern.indexOf("*");
    if (starIdx === -1) {
      if (specifier === pattern) {
        candidates.push(...targets);
      }
      continue;
    }

    const prefix = pattern.slice(0, starIdx);
    const suffix = pattern.slice(starIdx + 1);
    if (specifier.startsWith(prefix) && specifier.endsWith(suffix)) {
      const matched = specifier.slice(
        prefix.length,
        specifier.length - suffix.length,
      );
      for (const target of targets) {
        candidates.push(target.replace("*", matched));
      }
    }
  }

  return candidates;
}

function isExistingNonCodeAsset(candidateAbsPath: string): boolean {
  try {
    if (!fs.existsSync(candidateAbsPath)) return false;
    const stat = fs.statSync(candidateAbsPath);
    if (!stat.isFile()) return false;
    const ext = path.extname(candidateAbsPath).toLowerCase();
    return !CODE_EXTENSIONS.has(ext);
  } catch {
    return false;
  }
}

function recoverTsConfigPaths(
  tsConfigPath: string,
  rootDir: string,
): { baseUrl?: string; paths?: ts.MapLike<string[]> } {
  const readResult = ts.readConfigFile(tsConfigPath, ts.sys.readFile);
  if (readResult.error || !readResult.config) {
    return {};
  }

  const parsed = ts.parseJsonConfigFileContent(
    readResult.config,
    ts.sys,
    rootDir,
  );
  if (parsed.options.baseUrl !== undefined || parsed.options.paths !== undefined) {
    return {
      baseUrl: parsed.options.baseUrl,
      paths: parsed.options.paths,
    };
  }

  const rawOptions = (
    readResult.config as { compilerOptions?: Record<string, unknown> }
  ).compilerOptions;
  if (!rawOptions || typeof rawOptions !== "object") {
    return {};
  }

  const recovered: { baseUrl?: string; paths?: ts.MapLike<string[]> } = {};
  if (typeof rawOptions.baseUrl === "string") {
    recovered.baseUrl = path.resolve(rootDir, rawOptions.baseUrl);
  }
  if (rawOptions.paths && typeof rawOptions.paths === "object") {
    recovered.paths = rawOptions.paths as ts.MapLike<string[]>;
  }
  return recovered;
}

function createProject(rootDir: string, warnings: string[]): Project {
  const tsConfigPath = path.join(rootDir, "tsconfig.json");
  if (fs.existsSync(tsConfigPath)) {
    try {
      const project = new Project({
        tsConfigFilePath: tsConfigPath,
        skipAddingFilesFromTsConfig: true,
      });
      project.compilerOptions.set({
        allowJs: true,
        skipLibCheck: true,
      });
      return project;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      warnings.push(
        `Failed to load tsconfig.json (${message}); fell back to default compiler options while preserving baseUrl/paths if readable.`,
      );
      const recovered = recoverTsConfigPaths(tsConfigPath, rootDir);
      return new Project({
        compilerOptions: {
          ...DEFAULT_COMPILER_OPTIONS,
          ...(recovered.baseUrl !== undefined ? { baseUrl: recovered.baseUrl } : {}),
          ...(recovered.paths !== undefined ? { paths: recovered.paths } : {}),
        },
      });
    }
  }

  return new Project({
    compilerOptions: DEFAULT_COMPILER_OPTIONS,
  });
}

function incrementRecord(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function createEmptyKindSummary(): KindCoverageSummary {
  return { total: 0, resolved: 0, external: 0, excluded: 0, unresolved: 0 };
}

type ResolutionOutcome =
  | { disposition: "resolved"; targetPath: string }
  | { disposition: "external"; reason: ExternalImportReason }
  | { disposition: "excluded"; reason: ExcludedImportReason }
  | { disposition: "unresolved"; reason: UnresolvedImportReason };

function resolveImportSpecifier(
  specifier: string,
  fromAbsPath: string,
  rootDir: string,
  compilerOptions: ts.CompilerOptions,
  parsedByAbsPath: Map<string, WalkedSourceFile>,
  excludedByAbsPath: Set<string>,
): ResolutionOutcome {
  if (isNodePrefixSpecifier(specifier)) {
    return { disposition: "external", reason: "external-builtin" };
  }

  const resolution = ts.resolveModuleName(
    specifier,
    fromAbsPath,
    compilerOptions,
    ts.sys,
  );

  if (resolution.resolvedModule) {
    const resolvedFile = resolution.resolvedModule.resolvedFileName;
    const normalized = normalizeLookupPath(resolvedFile);

    const target = parsedByAbsPath.get(normalized);
    if (target) {
      return { disposition: "resolved", targetPath: target.path };
    }

    if (
      resolution.resolvedModule.isExternalLibraryImport ||
      normalized.includes("/node_modules/")
    ) {
      if (isBuiltinName(specifier)) {
        return { disposition: "external", reason: "external-builtin" };
      }
      return { disposition: "external", reason: "external-package" };
    }

    if (!isInsideRoot(rootDir, resolvedFile)) {
      return { disposition: "external", reason: "outside-repo" };
    }

    if (isDeclarationPath(resolvedFile)) {
      return { disposition: "excluded", reason: "declaration-file" };
    }

    if (excludedByAbsPath.has(normalized)) {
      return { disposition: "excluded", reason: "excluded-target" };
    }

    const ext = path.extname(resolvedFile).toLowerCase();
    if (!CODE_EXTENSIONS.has(ext)) {
      return { disposition: "excluded", reason: "non-code-asset" };
    }

    return { disposition: "excluded", reason: "excluded-target" };
  }

  if (isBuiltinName(specifier)) {
    return { disposition: "external", reason: "external-builtin" };
  }

  if (isRelativeOrRootSpecifier(specifier)) {
    const baseDir = specifier.startsWith("/")
      ? rootDir
      : path.dirname(fromAbsPath);
    const candidate = path.resolve(baseDir, specifier);

    if (!isInsideRoot(rootDir, candidate) && path.resolve(rootDir) !== candidate) {
      return { disposition: "external", reason: "outside-repo" };
    }

    if (isExistingNonCodeAsset(candidate)) {
      return { disposition: "excluded", reason: "non-code-asset" };
    }

    return { disposition: "unresolved", reason: "file-not-found" };
  }

  const aliasTargets = matchesTsConfigPathAlias(
    specifier,
    compilerOptions.paths,
  );
  if (aliasTargets.length > 0) {
    const baseDir = compilerOptions.baseUrl
      ? path.resolve(rootDir, compilerOptions.baseUrl)
      : rootDir;
    for (const targetPattern of aliasTargets) {
      const candidate = path.resolve(baseDir, targetPattern);
      if (isExistingNonCodeAsset(candidate)) {
        return { disposition: "excluded", reason: "non-code-asset" };
      }
    }
    return { disposition: "unresolved", reason: "file-not-found" };
  }

  return { disposition: "external", reason: "external-package" };
}

/**
 * Parses a repository directory on disk into files, deduplicated edges,
 * fan-in/fan-out metrics, and a full coverage report.
 */
export function parseRepository(
  inputDir: string,
  options: ParseOptions = {},
): ParseResult {
  const maxExamples = options.maxExamplesPerReason ?? 50;
  const walk = walkRepository(inputDir);

  const adapter = selectAdapter(options.adapters ?? DEFAULT_ADAPTERS, {
    rootDir: walk.rootDir,
    files: walk.sourceFiles.map((f) => f.path),
  });

  const warnings: string[] = [];
  const project = createProject(walk.rootDir, warnings);
  const compilerOptions = project.getCompilerOptions();

  const sourceFileByPath = new Map<string, ReturnType<Project["addSourceFileAtPath"]>>();
  for (const walked of walk.sourceFiles) {
    sourceFileByPath.set(
      walked.path,
      project.addSourceFileAtPath(walked.absPath),
    );
  }

  const skippedFiles: SkippedFile[] = [...walk.skippedFiles];
  const excludedByAbsPath = new Set<string>();
  const keptWalkedFiles: WalkedSourceFile[] = [];
  const roleByPath = new Map<string, string>();

  for (const walked of walk.sourceFiles) {
    const sf = sourceFileByPath.get(walked.path);
    if (!sf) continue;

    const exportDeclarations = sf.getExportDeclarations();
    const esmReExportCount = exportDeclarations.filter((d) =>
      d.hasModuleSpecifier(),
    ).length;
    const cjsExports = extractCommonJsExports(sf);
    const reExportCount = esmReExportCount + cjsExports.reExportCount;
    const cjsExportCount =
      cjsExports.names.length > 0
        ? cjsExports.names.length
        : cjsExports.hasDefaultExport
          ? 1
          : 0;
    const exportCount =
      sf.getExportedDeclarations().size +
      exportDeclarations.length +
      cjsExportCount;
    const hasDefaultExport =
      sf.getDefaultExportSymbol() !== undefined || cjsExports.hasDefaultExport;
    const exportedNames = Array.from(
      new Set([
        ...sf.getExportedDeclarations().keys(),
        ...cjsExports.names,
      ]),
    );

    const classification = adapter.classifyFile({
      path: walked.path,
      folder: walked.folder,
      extension: walked.extension,
      exportCount,
      reExportCount,
      hasDefaultExport,
      exportedNames,
      sourceFile: sf,
    });

    if (classification.excludeReason) {
      skippedFiles.push({
        path: walked.path,
        reason: "excluded-by-adapter",
      });
      excludedByAbsPath.add(normalizeLookupPath(walked.absPath));
      continue;
    }

    roleByPath.set(walked.path, classification.role);
    keptWalkedFiles.push(walked);
  }

  const parsedByAbsPath = new Map<string, WalkedSourceFile>();
  for (const walked of keptWalkedFiles) {
    parsedByAbsPath.set(normalizeLookupPath(walked.absPath), walked);
  }

  const rawEdges: ParsedEdge[] = [];
  const byKind: Record<EdgeKind, KindCoverageSummary> = {
    import: createEmptyKindSummary(),
    "re-export": createEmptyKindSummary(),
    "dynamic-import": createEmptyKindSummary(),
    require: createEmptyKindSummary(),
  };
  const externalByReason: Record<string, number> = {};
  const excludedByReason: Record<string, number> = {};
  const unresolvedByReason: Record<string, number> = {};
  const unresolvedExamples: UnresolvedImportExample[] = [];

  function recordOutcome(
    fromPath: string,
    specifier: string,
    kind: EdgeKind,
    line: number,
    outcome: ResolutionOutcome,
  ): void {
    const kindSummary = byKind[kind];
    kindSummary.total += 1;

    if (outcome.disposition === "resolved") {
      kindSummary.resolved += 1;
      rawEdges.push({ from: fromPath, to: outcome.targetPath, kind });
      return;
    }

    if (outcome.disposition === "external") {
      kindSummary.external += 1;
      incrementRecord(externalByReason, outcome.reason);
      return;
    }

    if (outcome.disposition === "excluded") {
      kindSummary.excluded += 1;
      incrementRecord(excludedByReason, outcome.reason);
      return;
    }

    kindSummary.unresolved += 1;
    incrementRecord(unresolvedByReason, outcome.reason);
    if (unresolvedExamples.length < maxExamples) {
      unresolvedExamples.push({
        from: fromPath,
        specifier,
        kind,
        reason: outcome.reason,
        line,
      });
    }
  }

  for (const walked of keptWalkedFiles) {
    const sf = sourceFileByPath.get(walked.path);
    if (!sf) continue;

    // 1. Plain imports
    for (const decl of sf.getImportDeclarations()) {
      const specifier = decl.getModuleSpecifierValue();
      const outcome = resolveImportSpecifier(
        specifier,
        walked.absPath,
        walk.rootDir,
        compilerOptions,
        parsedByAbsPath,
        excludedByAbsPath,
      );
      recordOutcome(
        walked.path,
        specifier,
        "import",
        decl.getStartLineNumber(),
        outcome,
      );
    }

    // 2. Re-exports
    for (const decl of sf.getExportDeclarations()) {
      if (!decl.hasModuleSpecifier()) continue;
      const specifier = decl.getModuleSpecifierValue();
      if (specifier === undefined) continue;
      const outcome = resolveImportSpecifier(
        specifier,
        walked.absPath,
        walk.rootDir,
        compilerOptions,
        parsedByAbsPath,
        excludedByAbsPath,
      );
      recordOutcome(
        walked.path,
        specifier,
        "re-export",
        decl.getStartLineNumber(),
        outcome,
      );
    }

    // 3. Dynamic imports and require() calls
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const expr = call.getExpression();
      const isDynamicImport = expr.getKind() === SyntaxKind.ImportKeyword;
      const isRequireCall =
        Node.isIdentifier(expr) && expr.getText() === "require";
      if (!isDynamicImport && !isRequireCall) {
        continue;
      }

      const kind: EdgeKind = isDynamicImport ? "dynamic-import" : "require";
      const args = call.getArguments();
      const firstArg = args[0];
      if (
        firstArg &&
        (Node.isStringLiteral(firstArg) ||
          Node.isNoSubstitutionTemplateLiteral(firstArg))
      ) {
        const specifier = firstArg.getLiteralValue();
        const outcome = resolveImportSpecifier(
          specifier,
          walked.absPath,
          walk.rootDir,
          compilerOptions,
          parsedByAbsPath,
          excludedByAbsPath,
        );
        recordOutcome(
          walked.path,
          specifier,
          kind,
          call.getStartLineNumber(),
          outcome,
        );
      } else {
        recordOutcome(
          walked.path,
          firstArg ? firstArg.getText() : "<empty>",
          kind,
          call.getStartLineNumber(),
          { disposition: "unresolved", reason: "dynamic-non-literal" },
        );
      }
    }

    // 4. TypeScript import = require("...") declarations
    for (const decl of sf.getDescendantsOfKind(
      SyntaxKind.ImportEqualsDeclaration,
    )) {
      const modRef = decl.getModuleReference();
      if (!Node.isExternalModuleReference(modRef)) continue;
      const expr = modRef.getExpression();
      if (!expr || !Node.isStringLiteral(expr)) continue;
      const specifier = expr.getLiteralValue();
      const outcome = resolveImportSpecifier(
        specifier,
        walked.absPath,
        walk.rootDir,
        compilerOptions,
        parsedByAbsPath,
        excludedByAbsPath,
      );
      recordOutcome(
        walked.path,
        specifier,
        "require",
        decl.getStartLineNumber(),
        outcome,
      );
    }
  }

  const edges = deduplicateEdges(rawEdges);

  const rawRoutes: ParsedRoute[] = [];
  if (adapter.extractRoutes) {
    for (const walked of keptWalkedFiles) {
      const sf = sourceFileByPath.get(walked.path);
      if (!sf) continue;
      rawRoutes.push(
        ...adapter.extractRoutes({
          path: walked.path,
          sourceFile: sf,
          rootDir: walk.rootDir,
        }),
      );
    }
  }

  const routeMap = new Map<string, ParsedRoute>();
  for (const route of rawRoutes) {
    const key = `${route.method}\0${route.path}\0${route.filePath}`;
    if (!routeMap.has(key)) {
      routeMap.set(key, route);
    }
  }
  const routes = Array.from(routeMap.values()).sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.method.localeCompare(b.method) ||
      a.filePath.localeCompare(b.filePath),
  );

  const initialFiles: ParsedFile[] = keptWalkedFiles.map((walked) => ({
    path: walked.path,
    folder: walked.folder,
    extension: walked.extension,
    lineCount: walked.lineCount,
    contentHash: walked.contentHash,
    role: roleByPath.get(walked.path) ?? "module",
    fanIn: 0,
    fanOut: 0,
  }));

  const files = computeFanMetrics(initialFiles, edges);
  const folders = Array.from(new Set(files.map((f) => f.folder))).sort((a, b) =>
    a.localeCompare(b),
  );

  const skippedByReason: Record<string, number> = {};
  for (const skipped of skippedFiles) {
    incrementRecord(skippedByReason, skipped.reason);
  }

  const totalImports =
    byKind.import.total +
    byKind["re-export"].total +
    byKind["dynamic-import"].total +
    byKind.require.total;
  const resolvedImports =
    byKind.import.resolved +
    byKind["re-export"].resolved +
    byKind["dynamic-import"].resolved +
    byKind.require.resolved;
  const externalImports =
    byKind.import.external +
    byKind["re-export"].external +
    byKind["dynamic-import"].external +
    byKind.require.external;
  const excludedImports =
    byKind.import.excluded +
    byKind["re-export"].excluded +
    byKind["dynamic-import"].excluded +
    byKind.require.excluded;
  const unresolvedImports =
    byKind.import.unresolved +
    byKind["re-export"].unresolved +
    byKind["dynamic-import"].unresolved +
    byKind.require.unresolved;

  const coverage: CoverageReport = {
    files: {
      found: walk.filesFound,
      parsed: files.length,
      skipped: skippedFiles.length,
      skippedByReason,
      skippedExamples: skippedFiles.slice(0, maxExamples),
      skippedDirectories: walk.skippedDirectories,
    },
    imports: {
      total: totalImports,
      resolved: resolvedImports,
      external: externalImports,
      excluded: excludedImports,
      unresolved: unresolvedImports,
      byKind,
      externalByReason,
      excludedByReason,
      unresolvedByReason,
      unresolvedExamples,
    },
    warnings,
  };

  return {
    schemaVersion: 1,
    rootDir: toPosixPath(walk.rootDir),
    parsedAt: new Date().toISOString(),
    adapter: adapter.name,
    folders,
    files,
    edges,
    routes,
    coverage,
  };
}
