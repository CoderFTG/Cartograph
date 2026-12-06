import type { ParsedFile } from "@/lib/parser/types";
import type { FileCategorySummary } from "./types";

const ROLE_PALETTE: Record<string, { label: string; color: string }> = {
  // Next.js & React
  "page-route": { label: "Page routes", color: "#2563eb" },
  "api-endpoint": { label: "API endpoints", color: "#059669" },
  "server-action": { label: "Server actions", color: "#d97706" },
  layout: { label: "Layouts", color: "#0d9488" },
  middleware: { label: "Middleware", color: "#db2777" },
  component: { label: "Components", color: "#4f46e5" },
  hook: { label: "Hooks", color: "#0891b2" },
  context: { label: "Contexts", color: "#0d9488" },
  lib: { label: "Lib", color: "#64748b" },
  util: { label: "Utils", color: "#64748b" },
  config: { label: "Config", color: "#78716c" },

  // NestJS & Express
  route: { label: "Routes", color: "#2563eb" },
  controller: { label: "Controllers", color: "#2563eb" },
  gateway: { label: "Gateways", color: "#059669" },
  resolver: { label: "Resolvers", color: "#0891b2" },
  service: { label: "Services", color: "#0d9488" },
  repository: { label: "Repositories", color: "#4f46e5" },
  model: { label: "Models", color: "#db2777" },
  validator: { label: "Validators", color: "#7c3aed" },
  "module-def": { label: "Modules", color: "#d97706" },
  entity: { label: "Entities", color: "#db2777" },
  dto: { label: "DTOs", color: "#7c3aed" },
  guard: { label: "Guards", color: "#dc2626" },
  interceptor: { label: "Interceptors", color: "#ea580c" },
  pipe: { label: "Pipes", color: "#ca8a04" },
  filter: { label: "Filters", color: "#be185d" },

  // Generic / fallback
  "entry-point": { label: "Entry point", color: "#2563eb" },
  barrel: { label: "Barrel", color: "#0d9488" },
  module: { label: "Module", color: "#64748b" },
  test: { label: "Test", color: "#9333ea" },
};

/**
 * Fixed reading order per framework adapter: routable surfaces first,
 * then domain/application layers behind them, then plumbing and tests.
 */
export const ADAPTER_ROLE_ORDER: Record<string, readonly string[]> = {
  nextjs: [
    "page-route",
    "api-endpoint",
    "server-action",
    "layout",
    "middleware",
    "component",
    "hook",
    "lib",
    "config",
    "barrel",
    "module",
    "test",
  ],
  nestjs: [
    "controller",
    "gateway",
    "resolver",
    "service",
    "repository",
    "module-def",
    "entity",
    "dto",
    "guard",
    "interceptor",
    "pipe",
    "filter",
    "middleware",
    "entry-point",
    "barrel",
    "module",
    "test",
  ],
  react: [
    "entry-point",
    "component",
    "hook",
    "context",
    "lib",
    "config",
    "barrel",
    "module",
    "test",
  ],
  express: [
    "entry-point",
    "route",
    "controller",
    "middleware",
    "service",
    "repository",
    "model",
    "validator",
    "config",
    "lib",
    "barrel",
    "module",
    "test",
  ],
  fallback: ["entry-point", "barrel", "module", "test"],
};

const FALLBACK_COLORS = ["#d97706", "#db2777", "#059669", "#4f46e5"];

export function getRoleMeta(
  role: string,
  fallbackIndex = 0,
): { label: string; color: string } {
  const preset = ROLE_PALETTE[role];
  if (preset) return preset;
  return {
    label: role,
    color: FALLBACK_COLORS[fallbackIndex % FALLBACK_COLORS.length],
  };
}

export function summarizeFileCategories(
  files: ParsedFile[],
  adapter = "fallback",
): FileCategorySummary[] {
  const counts = new Map<string, number>();
  for (const file of files) {
    counts.set(file.role, (counts.get(file.role) ?? 0) + 1);
  }

  const order = ADAPTER_ROLE_ORDER[adapter] ?? ADAPTER_ROLE_ORDER.fallback;
  const orderIndex = new Map<string, number>();
  order.forEach((role, idx) => orderIndex.set(role, idx));

  const entries = Array.from(counts.entries()).sort(([roleA], [roleB]) => {
    const idxA = orderIndex.get(roleA);
    const idxB = orderIndex.get(roleB);
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
    if (idxA !== undefined) return -1;
    if (idxB !== undefined) return 1;
    return roleA.localeCompare(roleB);
  });

  return entries.map(([role, count], idx) => {
    const meta = getRoleMeta(role, idx);
    return {
      role,
      label: meta.label,
      count,
      color: meta.color,
    };
  });
}
