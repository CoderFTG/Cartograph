"use client";

import { useMemo } from "react";
import { summarizeFileCategories } from "@/lib/graph/categories";
import type { FileCategorySummary } from "@/lib/graph/types";
import { useOptionalMapWorkspace } from "./map/map-context";

export function CategoryRail({
  categories,
}: {
  categories: FileCategorySummary[];
}) {
  const workspace = useOptionalMapWorkspace();
  const effectiveCategories = useMemo(
    () =>
      workspace
        ? summarizeFileCategories(
            workspace.parseResult.files,
            workspace.parseResult.adapter,
          )
        : categories,
    [workspace, categories],
  );
  const selectedCategory = workspace?.selectedCategory ?? null;
  const toggleCategory = workspace?.toggleCategory;

  return (
    <ul className="py-1.5 px-1.5 space-y-0.5">
      {effectiveCategories.map((cat) => {
        const isActive = selectedCategory === cat.role;
        const isDimmed = selectedCategory !== null && !isActive;

        return (
          <li key={cat.role}>
            <button
              type="button"
              aria-pressed={isActive}
              onClick={() => toggleCategory?.(cat.role)}
              className={`w-full h-7 px-2 rounded flex items-center justify-between gap-2 text-xs select-none transition-colors ${
                toggleCategory ? "cursor-pointer" : "cursor-default"
              } ${
                isActive
                  ? "bg-accent/15 text-text ring-1 ring-inset ring-accent/50 font-medium"
                  : isDimmed
                    ? "opacity-45 hover:opacity-100 hover:bg-surface-muted text-text-muted"
                    : "hover:bg-surface-muted text-text"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: cat.color }}
                />
                <span className="truncate">{cat.label}</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-text-muted shrink-0">
                {cat.count}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
