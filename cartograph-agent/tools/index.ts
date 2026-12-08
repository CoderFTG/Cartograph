import { tool, type ToolRuntime } from "@langchain/core/tools";
import { z } from "zod";
import { callCartographTool } from "./client.js";

const summarySchema = z.object({});

const searchFilesSchema = z.object({
  query: z
    .string()
    .describe("Substring to match against file paths (case-insensitive)."),
  limit: z
    .number()
    .optional()
    .describe("Maximum number of matching files to return (1-100)."),
});

const listFilesByRoleSchema = z.object({
  role: z
    .string()
    .describe("Structural role assigned by the parser adapter."),
  limit: z
    .number()
    .optional()
    .describe("Maximum number of files to return (1-200)."),
});

const getFileNeighborsSchema = z.object({
  filePath: z
    .string()
    .describe("Exact POSIX-relative path of the file in the repository."),
});

const walkDependenciesSchema = z.object({
  startPath: z
    .string()
    .describe("Exact POSIX-relative path of the starting file."),
  direction: z
    .enum(["dependents", "dependencies"])
    .describe(
      "'dependents' for blast radius (incoming edges), 'dependencies' for transitive imports (outgoing edges).",
    ),
  maxDepth: z
    .number()
    .optional()
    .describe("Maximum traversal depth (1-10, default 2)."),
});

const getRoutesSchema = z.object({
  pathPrefix: z
    .string()
    .optional()
    .describe("Optional route path prefix to filter by (e.g. '/api')."),
});

export const getAnalysisSummary = tool(
  async (_input: z.infer<typeof summarySchema>, runtime: ToolRuntime) =>
    callCartographTool("summary", {}, runtime),
  {
    name: "get_analysis_summary",
    description:
      "Get a high-level summary of the parsed repository: framework adapter, file count, import count, route count, unidentified role count, most depended-on files, and entry-point/start-reading files.",
    schema: summarySchema,
  },
);

export const searchFiles = tool(
  async (input: z.infer<typeof searchFilesSchema>, runtime: ToolRuntime) =>
    callCartographTool("search_files", input, runtime),
  {
    name: "search_files",
    description:
      "Search parsed files in the repository by a case-insensitive substring of their POSIX-relative path.",
    schema: searchFilesSchema,
  },
);

export const listFilesByRole = tool(
  async (input: z.infer<typeof listFilesByRoleSchema>, runtime: ToolRuntime) =>
    callCartographTool("list_by_role", input, runtime),
  {
    name: "list_files_by_role",
    description:
      "List parsed files in the repository that have a specific structural role (for example: entry-point, route-handler, page, component, library, hook, middleware, config, test).",
    schema: listFilesByRoleSchema,
  },
);

export const getFileNeighbors = tool(
  async (input: z.infer<typeof getFileNeighborsSchema>, runtime: ToolRuntime) =>
    callCartographTool("file_neighbors", input, runtime),
  {
    name: "get_file_neighbors",
    description:
      "Get a file's metadata (role, lineCount, fanIn, fanOut) along with its direct dependencies (files it imports) and direct dependents (files that import it).",
    schema: getFileNeighborsSchema,
  },
);

export const walkDependencies = tool(
  async (input: z.infer<typeof walkDependenciesSchema>, runtime: ToolRuntime) =>
    callCartographTool("walk", input, runtime),
  {
    name: "walk_dependencies",
    description:
      "Perform a transitive breadth-first walk of the parsed dependency graph from a starting file, either following 'dependents' (blast radius: who transitively imports it) or 'dependencies' (what it transitively imports).",
    schema: walkDependenciesSchema,
  },
);

export const getRoutes = tool(
  async (input: z.infer<typeof getRoutesSchema>, runtime: ToolRuntime) =>
    callCartographTool("routes", input, runtime),
  {
    name: "get_routes",
    description:
      "Get the parsed HTTP route table (method, normalized route path, and defining filePath), optionally filtered by a route path prefix.",
    schema: getRoutesSchema,
  },
);

export const cartographTools = [
  getAnalysisSummary,
  searchFiles,
  listFilesByRole,
  getFileNeighbors,
  walkDependencies,
  getRoutes,
];
