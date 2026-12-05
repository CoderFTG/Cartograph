import path from "node:path";
import { Node, SyntaxKind, type SourceFile } from "ts-morph";
import type {
  AdapterContext,
  FileClassification,
  FileClassificationInput,
  FrameworkAdapter,
  RouteExtractionInput,
} from "../adapter";
import type { ParsedRoute } from "../types";
import {
  isBarrelPath,
  isComponentPath,
  isConfigPath,
  isHookPath,
  isLibPath,
  isTestPath,
  readPackageDependencies,
} from "./shared";

const NEXT_CONFIG_PATTERN = /^(src\/)?next\.config\.[cm]?[jt]s$/i;
const APP_PAGE_PATTERN = /^(?:src\/)?app\/(?:(.+)\/)?page\.[jt]sx?$/i;
const APP_ROUTE_PATTERN = /^(?:src\/)?app\/(?:(.+)\/)?route\.[jt]sx?$/i;
const APP_CONVENTION_PATTERN =
  /^(?:src\/)?app\/(?:.+\/)?(layout|template|loading|error|not-found|global-error|default)\.[jt]sx?$/i;
const PAGES_API_PATTERN = /^(?:src\/)?pages\/api\/(.+)\.[jt]sx?$/i;
const PAGES_SPECIAL_PATTERN =
  /^(?:src\/)?pages\/(_app|_document|_error)\.[jt]sx?$/i;
const PAGES_PAGE_PATTERN = /^(?:src\/)?pages\/(.+)\.[jt]sx?$/i;
const MIDDLEWARE_PATTERN = /^(?:src\/)?(middleware|proxy)\.[cm]?[jt]s$/i;

const HTTP_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const;

function hasUseServerDirective(sourceFile: SourceFile | undefined): boolean {
  if (!sourceFile) return false;

  // Check file-level directive prologue: "use server";
  for (const stmt of sourceFile.getStatements()) {
    if (!Node.isExpressionStatement(stmt)) {
      break;
    }
    const expr = stmt.getExpression();
    if (Node.isStringLiteral(expr)) {
      if (expr.getLiteralValue() === "use server") {
        return true;
      }
    } else {
      break;
    }
  }

  // Check function-level "use server" inside exported functions.
  for (const fn of sourceFile.getFunctions()) {
    if (!fn.isExported()) continue;
    const firstStmt = fn.getStatements()[0];
    if (!firstStmt || !Node.isExpressionStatement(firstStmt)) continue;
    const expr = firstStmt.getExpression();
    if (Node.isStringLiteral(expr) && expr.getLiteralValue() === "use server") {
      return true;
    }
  }

  return false;
}

/**
 * Converts App Router relative directory segments into a URL pattern.
 * Returns null if the path uses parallel/intercepting slot syntax that
 * cannot be mapped unambiguously to a single URL.
 */
function buildAppRouterPattern(rawDir: string | undefined): string | null {
  if (!rawDir) return "/";

  const segments = rawDir.split("/").filter(Boolean);
  const urlSegments: string[] = [];

  for (const seg of segments) {
    // Intercepting routes like (.)foo, (..)foo, (...)foo are not standalone URLs.
    if (
      seg.startsWith("(.)") ||
      seg.startsWith("(..)") ||
      seg.startsWith("(...)")
    ) {
      return null;
    }
    // Parallel route slots (@modal) do not map cleanly to a single URL segment.
    if (seg.startsWith("@")) {
      return null;
    }
    // Private folders (_components, _lib) are not routable segments.
    if (seg.startsWith("_")) {
      return null;
    }
    // Route groups like (marketing) are omitted from the URL path.
    if (seg.startsWith("(") && seg.endsWith(")")) {
      continue;
    }
    urlSegments.push(seg);
  }

  return urlSegments.length === 0 ? "/" : `/${urlSegments.join("/")}`;
}

function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function applyBasePath(basePath: string, pattern: string): string {
  if (!basePath) return pattern;
  if (pattern === "/") return basePath;
  return `${basePath}${pattern}`;
}

const NEXT_CONFIG_CANDIDATES = [
  "next.config.ts",
  "next.config.mts",
  "next.config.js",
  "next.config.mjs",
  "next.config.cjs",
];

function extractNextBasePath(
  sourceFile: SourceFile,
  rootDir: string | undefined,
): { ok: true; basePath: string } | { ok: false } {
  const project = sourceFile.getProject();
  let configFile: SourceFile | undefined;

  if (rootDir) {
    for (const candidate of NEXT_CONFIG_CANDIDATES) {
      configFile = project.getSourceFile(
        path.join(/*turbopackIgnore: true*/ rootDir, candidate),
      );
      if (configFile) break;
    }
  } else {
    configFile = project
      .getSourceFiles()
      .find((sf) => NEXT_CONFIG_PATTERN.test(sf.getFilePath()));
  }

  if (!configFile) {
    return { ok: true, basePath: "" };
  }

  const basePathAssignments = configFile
    .getDescendantsOfKind(SyntaxKind.PropertyAssignment)
    .filter((prop) => prop.getName() === "basePath");
  const basePathShorthands = configFile
    .getDescendantsOfKind(SyntaxKind.ShorthandPropertyAssignment)
    .filter((prop) => prop.getName() === "basePath");

  if (basePathShorthands.length > 0 || basePathAssignments.length > 1) {
    return { ok: false };
  }

  if (basePathAssignments.length === 0) {
    return { ok: true, basePath: "" };
  }

  const init = basePathAssignments[0].getInitializer();
  if (
    init &&
    (Node.isStringLiteral(init) || Node.isNoSubstitutionTemplateLiteral(init))
  ) {
    return { ok: true, basePath: normalizeBasePath(init.getLiteralValue()) };
  }

  return { ok: false };
}
function buildPagesRouterPattern(rawPath: string): string {
  const segments = rawPath.split("/").filter(Boolean);
  if (segments.length > 0 && segments[segments.length - 1] === "index") {
    segments.pop();
  }
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

export const nextjsAdapter: FrameworkAdapter = {
  name: "nextjs",

  matches(context: AdapterContext): boolean {
    const deps = readPackageDependencies(context.rootDir);
    if (deps.has("next")) {
      return true;
    }
    return context.files.some((f) => NEXT_CONFIG_PATTERN.test(f));
  },

  classifyFile(file: FileClassificationInput): FileClassification {
    if (isTestPath(file.path)) {
      return { role: "test", isEntryPoint: false };
    }

    if (APP_PAGE_PATTERN.test(file.path)) {
      return { role: "page-route", isEntryPoint: true };
    }

    if (APP_ROUTE_PATTERN.test(file.path)) {
      return { role: "api-endpoint", isEntryPoint: true };
    }

    if (APP_CONVENTION_PATTERN.test(file.path)) {
      return { role: "layout", isEntryPoint: true };
    }

    if (PAGES_API_PATTERN.test(file.path)) {
      return { role: "api-endpoint", isEntryPoint: true };
    }

    if (PAGES_SPECIAL_PATTERN.test(file.path)) {
      return { role: "layout", isEntryPoint: true };
    }

    if (PAGES_PAGE_PATTERN.test(file.path)) {
      return { role: "page-route", isEntryPoint: true };
    }

    if (MIDDLEWARE_PATTERN.test(file.path)) {
      return { role: "middleware", isEntryPoint: true };
    }

    if (hasUseServerDirective(file.sourceFile)) {
      return { role: "server-action", isEntryPoint: true };
    }

    if (isConfigPath(file.path)) {
      return { role: "config", isEntryPoint: false };
    }

    if (isHookPath(file.path)) {
      return { role: "hook", isEntryPoint: false };
    }

    if (isComponentPath(file.path, file.extension)) {
      return { role: "component", isEntryPoint: false };
    }

    if (isBarrelPath(file.path, file.reExportCount)) {
      return { role: "barrel", isEntryPoint: false };
    }

    if (isLibPath(file.folder)) {
      return { role: "lib", isEntryPoint: false };
    }

    return { role: "module", isEntryPoint: false };
  },

  extractRoutes({
    path: filePath,
    sourceFile,
    rootDir,
  }: RouteExtractionInput): ParsedRoute[] {
    if (isTestPath(filePath)) {
      return [];
    }

    const basePathResult = extractNextBasePath(sourceFile, rootDir);
    if (!basePathResult.ok) {
      return [];
    }
    const { basePath } = basePathResult;

    const appPageMatch = APP_PAGE_PATTERN.exec(filePath);
    if (appPageMatch) {
      const pattern = buildAppRouterPattern(appPageMatch[1]);
      if (!pattern) return [];
      return [
        { method: "GET", path: applyBasePath(basePath, pattern), filePath },
      ];
    }

    const appRouteMatch = APP_ROUTE_PATTERN.exec(filePath);
    if (appRouteMatch) {
      const pattern = buildAppRouterPattern(appRouteMatch[1]);
      if (!pattern) return [];
      const fullPattern = applyBasePath(basePath, pattern);

      const exported = sourceFile.getExportedDeclarations();
      const routes: ParsedRoute[] = [];
      for (const method of HTTP_METHODS) {
        if (exported.has(method)) {
          routes.push({ method, path: fullPattern, filePath });
        }
      }
      return routes;
    }

    // Pages Router API handlers do not declare HTTP methods in syntax.
    if (PAGES_API_PATTERN.test(filePath) || PAGES_SPECIAL_PATTERN.test(filePath)) {
      return [];
    }

    const pagesMatch = PAGES_PAGE_PATTERN.exec(filePath);
    if (pagesMatch) {
      const pattern = buildPagesRouterPattern(pagesMatch[1]);
      return [
        { method: "GET", path: applyBasePath(basePath, pattern), filePath },
      ];
    }

    return [];
  },
};
