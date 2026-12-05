import type { ParsedFile } from "@/lib/parser/types";
import type { FileCategorySummary } from "./types";

const ROLE_PALETTE: Record<string, { label: string; color: string }> = {
  "entry-point": { label: "Entry point", color: "#2563eb" },
  barrel: { label: "Barrel", color: "#0d9488" },
  module: { label: "Module", color: "#64748b" },
  test: { label: "Test", color: "#9333ea" },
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
): FileCategorySummary[] {
  const counts = new Map<string, number>();
  for (const file of files) {
    counts.set(file.role, (counts.get(file.role) ?? 0) + 1);
  }

  const entries = Array.from(counts.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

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
