import type { FileCategorySummary } from "@/lib/graph/types";

export function CategoryRail({
  categories,
}: {
  categories: FileCategorySummary[];
}) {
  return (
    <ul className="py-1.5 px-1.5 space-y-0.5">
      {categories.map((cat) => (
        <li
          key={cat.role}
          className="h-7 px-2 rounded flex items-center justify-between gap-2 text-xs select-none"
        >
          <span className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-[2px] shrink-0"
              style={{ backgroundColor: cat.color }}
            />
            <span className="truncate text-text">{cat.label}</span>
          </span>
          <span className="font-mono text-[11px] tabular-nums text-text-muted shrink-0">
            {cat.count}
          </span>
        </li>
      ))}
    </ul>
  );
}
