import { Node, type SourceFile } from "ts-morph";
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
    // Route groups like (marketing) are omitted from the URL path.
    if (seg.startsWith("(") && seg.endsWith(")")) {
      continue;
    }
    urlSegments.push(seg);
  }

  return urlSegments.length === 0 ? "/" : `/${urlSegments.join("/")}`;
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

  extractRoutes({ path: filePath, sourceFile }: RouteExtractionInput): ParsedRoute[] {
    const appPageMatch = APP_PAGE_PATTERN.exec(filePath);
    if (appPageMatch) {
      const pattern = buildAppRouterPattern(appPageMatch[1]);
      if (!pattern) return [];
      return [{ method: "GET", path: pattern, filePath }];
    }

    const appRouteMatch = APP_ROUTE_PATTERN.exec(filePath);
    if (appRouteMatch) {
      const pattern = buildAppRouterPattern(appRouteMatch[1]);
      if (!pattern) return [];

      const exported = sourceFile.getExportedDeclarations();
      const routes: ParsedRoute[] = [];
      for (const method of HTTP_METHODS) {
        if (exported.has(method)) {
          routes.push({ method, path: pattern, filePath });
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
      return [{ method: "GET", path: pattern, filePath }];
    }

    return [];
  },
};
