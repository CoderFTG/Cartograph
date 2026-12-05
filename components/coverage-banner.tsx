"use client";

import { useState } from "react";
import type { CoverageReport } from "@/lib/parser/types";

export function CoverageBanner({ coverage }: { coverage: CoverageReport }) {
  const [expanded, setExpanded] = useState(false);

  const internalImports =
    coverage.imports.resolved + coverage.imports.unresolved;
  const importPct =
    internalImports > 0
      ? Math.round((coverage.imports.resolved / internalImports) * 100)
      : 100;
  const filePct =
    coverage.files.found > 0
      ? Math.round((coverage.files.parsed / coverage.files.found) * 100)
      : 100;
  const completenessPct = Math.min(importPct, filePct);

  const isPartial =
    completenessPct < 100 ||
    coverage.imports.unresolved > 0 ||
    coverage.files.skipped > 0 ||
    coverage.warnings.length > 0;

  if (!isPartial) {
    return null;
  }

  const unresolvedEntries = Object.entries(coverage.imports.unresolvedByReason);
  const skippedEntries = Object.entries(coverage.files.skippedByReason);

  return (
    <div className="shrink-0 border-b border-border bg-surface px-3 py-1.5 text-xs">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0 font-mono text-[11px]">
          <span className="h-1.5 w-1.5 rounded-full bg-outgoing shrink-0" />
          <span className="text-text font-medium shrink-0">
            Partial graph — {completenessPct}% complete
          </span>
          <span className="text-text-muted truncate">
            ({coverage.imports.resolved}/{internalImports} internal imports
            resolved, {coverage.files.parsed}/{coverage.files.found} files
            parsed)
          </span>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="font-mono text-[11px] text-accent hover:underline shrink-0 cursor-pointer"
        >
          {expanded ? "Collapse" : "Details"}
        </button>
      </div>

      {expanded ? (
        <div className="mt-2 pt-2 border-t border-border grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px] text-text-muted">
          <div>
            <div className="text-text-subtle uppercase tracking-wider mb-1">
              Files ({coverage.files.parsed} parsed, {coverage.files.skipped}{" "}
              skipped)
            </div>
            {skippedEntries.length > 0 ? (
              <ul className="space-y-0.5">
                {skippedEntries.map(([reason, count]) => (
                  <li key={reason}>
                    {reason}: {count}
                  </li>
                ))}
              </ul>
            ) : (
              <div>No skipped files.</div>
            )}
            {coverage.files.skippedExamples.length > 0 ? (
              <ul className="mt-1.5 space-y-0.5 max-h-28 overflow-y-auto border-t border-border/60 pt-1.5">
                {coverage.files.skippedExamples.map((ex) => (
                  <li key={`${ex.reason}-${ex.path}`} className="truncate">
                    <span className="text-text">{ex.path}</span> ({ex.reason})
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div>
            <div className="text-text-subtle uppercase tracking-wider mb-1">
              Imports ({coverage.imports.unresolved} unresolved,{" "}
              {coverage.imports.external} external, {coverage.imports.excluded}{" "}
              excluded)
            </div>
            {unresolvedEntries.length > 0 ? (
              <ul className="space-y-0.5">
                {unresolvedEntries.map(([reason, count]) => (
                  <li key={reason}>
                    {reason}: {count}
                  </li>
                ))}
              </ul>
            ) : (
              <div>All internal imports resolved.</div>
            )}
          </div>

          {coverage.imports.unresolvedExamples.length > 0 ? (
            <div className="md:col-span-2">
              <div className="text-text-subtle uppercase tracking-wider mb-1">
                Unresolved examples
              </div>
              <ul className="space-y-0.5 max-h-28 overflow-y-auto">
                {coverage.imports.unresolvedExamples
                  .slice(0, 10)
                  .map((ex, idx) => (
                    <li key={`${ex.from}-${ex.specifier}-${ex.line}-${idx}`}>
                      <span className="text-text">{ex.from}</span>:{ex.line} →{" "}
                      <span className="text-outgoing">{ex.specifier}</span> (
                      {ex.reason})
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          {coverage.warnings.length > 0 ? (
            <div className="md:col-span-2 text-outgoing">
              {coverage.warnings.join(" · ")}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
