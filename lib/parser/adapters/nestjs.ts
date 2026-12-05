import fs from "node:fs";
import path from "node:path";
import {
  Node,
  type ClassDeclaration,
  type Decorator,
  type PropertyAssignment,
} from "ts-morph";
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
  isTestPath,
  posixBasename,
  readPackageDependencies,
} from "./shared";

const SUFFIX_ROLE_MAP: ReadonlyArray<[RegExp, { role: string; isEntryPoint: boolean }]> = [
  [/\.controller\.[cm]?[jt]s$/i, { role: "controller", isEntryPoint: true }],
  [/\.gateway\.[cm]?[jt]s$/i, { role: "gateway", isEntryPoint: true }],
  [/\.resolver\.[cm]?[jt]s$/i, { role: "resolver", isEntryPoint: true }],
  [/\.service\.[cm]?[jt]s$/i, { role: "service", isEntryPoint: false }],
  [/\.repository\.[cm]?[jt]s$/i, { role: "repository", isEntryPoint: false }],
  [/\.module\.[cm]?[jt]s$/i, { role: "module-def", isEntryPoint: false }],
  [/\.(entity|schema)\.[cm]?[jt]s$/i, { role: "entity", isEntryPoint: false }],
  [/\.dto\.[cm]?[jt]s$/i, { role: "dto", isEntryPoint: false }],
  [/\.guard\.[cm]?[jt]s$/i, { role: "guard", isEntryPoint: false }],
  [/\.interceptor\.[cm]?[jt]s$/i, { role: "interceptor", isEntryPoint: false }],
  [/\.pipe\.[cm]?[jt]s$/i, { role: "pipe", isEntryPoint: false }],
  [/\.filter\.[cm]?[jt]s$/i, { role: "filter", isEntryPoint: false }],
  [/\.middleware\.[cm]?[jt]s$/i, { role: "middleware", isEntryPoint: false }],
];

const ENTRY_POINT_PATTERN = /^(src\/)?(main|app)\.[cm]?[jt]s$/i;

const HTTP_DECORATOR_MAP: Record<string, string> = {
  Get: "GET",
  Post: "POST",
  Put: "PUT",
  Patch: "PATCH",
  Delete: "DELETE",
  Options: "OPTIONS",
  Head: "HEAD",
  All: "ALL",
};

/**
 * Extracts literal string path(s) from a NestJS string, template-without-substitutions,
 * or array-of-strings AST node. Returns null if any value is non-literal.
 */
function extractStringLiterals(node: Node): string[] | null {
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
    return [node.getLiteralValue()];
  }
  if (Node.isArrayLiteralExpression(node)) {
    const out: string[] = [];
    for (const elem of node.getElements()) {
      if (Node.isStringLiteral(elem) || Node.isNoSubstitutionTemplateLiteral(elem)) {
        out.push(elem.getLiteralValue());
      } else {
        return null;
      }
    }
    return out;
  }
  return null;
}

/**
 * Recovers base path(s) from `@Controller(...)`.
 * Returns null when the path argument is dynamic/non-literal.
 */
function extractControllerPaths(decorator: Decorator): string[] | null {
  const args = decorator.getArguments();
  if (args.length === 0) {
    return [""];
  }

  const first = args[0];
  const literal = extractStringLiterals(first);
  if (literal !== null) {
    return literal;
  }

  if (Node.isObjectLiteralExpression(first)) {
    const props = first.getProperties();
    let lastSpreadIdx = -1;
    let pathIdx = -1;
    let pathProp: PropertyAssignment | undefined;

    props.forEach((prop, idx) => {
      if (Node.isSpreadAssignment(prop)) {
        lastSpreadIdx = idx;
      } else if (Node.isPropertyAssignment(prop) && prop.getName() === "path") {
        pathIdx = idx;
        pathProp = prop;
      } else if (
        Node.isShorthandPropertyAssignment(prop) &&
        prop.getName() === "path"
      ) {
        pathIdx = idx;
      }
    });

    if (lastSpreadIdx !== -1 && (pathIdx === -1 || lastSpreadIdx > pathIdx)) {
      return null;
    }
    if (pathIdx === -1) {
      return [""];
    }
    if (!pathProp) {
      return null;
    }
    const init = pathProp.getInitializer();
    return init ? extractStringLiterals(init) : null;
  }

  return null;
}

/**
 * Recovers subpath(s) from `@Get(...)`, `@Post(...)`, etc.
 * Returns null when the path argument is dynamic/non-literal.
 */
function extractMethodPaths(decorator: Decorator): string[] | null {
  const args = decorator.getArguments();
  if (args.length === 0) {
    return [""];
  }
  return extractStringLiterals(args[0]);
}

function joinRouteSegments(prefix: string, subpath: string): string {
  const parts = [
    ...prefix.split("/").filter(Boolean),
    ...subpath.split("/").filter(Boolean),
  ];
  return parts.length === 0 ? "/" : `/${parts.join("/")}`;
}

export const nestjsAdapter: FrameworkAdapter = {
  name: "nestjs",

  matches(context: AdapterContext): boolean {
    const deps = readPackageDependencies(context.rootDir);
    if (deps.has("@nestjs/core") || deps.has("@nestjs/common")) {
      return true;
    }
    if (fs.existsSync(path.join(context.rootDir, "nest-cli.json"))) {
      return true;
    }
    return context.files.some((f) => /\.(controller|module)\.[jt]s$/i.test(f));
  },

  classifyFile(file: FileClassificationInput): FileClassification {
    if (isTestPath(file.path)) {
      return { role: "test", isEntryPoint: false };
    }

    const base = posixBasename(file.path);
    for (const [pattern, result] of SUFFIX_ROLE_MAP) {
      if (pattern.test(base)) {
        return result;
      }
    }

    if (ENTRY_POINT_PATTERN.test(file.path)) {
      return { role: "entry-point", isEntryPoint: true };
    }

    if (isBarrelPath(file.path, file.reExportCount)) {
      return { role: "barrel", isEntryPoint: false };
    }

    return { role: "module", isEntryPoint: false };
  },

  extractRoutes({ path: filePath, sourceFile }: RouteExtractionInput): ParsedRoute[] {
    const routes: ParsedRoute[] = [];

    for (const cls of sourceFile.getClasses()) {
      const controllerDecorator = cls.getDecorator("Controller");
      if (!controllerDecorator) continue;

      const controllerPaths = extractControllerPaths(controllerDecorator);
      if (controllerPaths === null) {
        continue;
      }

      const seenMethods = new Set<string>();
      const visitedClasses = new Set<ClassDeclaration>();
      let current: ClassDeclaration | undefined = cls;

      while (current && !visitedClasses.has(current)) {
        visitedClasses.add(current);
        for (const methodDecl of current.getMethods()) {
          const methodName = methodDecl.getName();
          if (seenMethods.has(methodName)) {
            continue;
          }
          seenMethods.add(methodName);

          for (const decorator of methodDecl.getDecorators()) {
            const httpMethod = HTTP_DECORATOR_MAP[decorator.getName()];
            if (!httpMethod) continue;

            const methodPaths = extractMethodPaths(decorator);
            if (methodPaths === null) {
              continue;
            }

            for (const prefix of controllerPaths) {
              for (const sub of methodPaths) {
                routes.push({
                  method: httpMethod,
                  path: joinRouteSegments(prefix, sub),
                  filePath,
                });
              }
            }
          }
        }
        current = current.getBaseClass();
      }
    }

    return routes;
  },
};
