"use client";

import type { ReactNode } from "react";

function normalizeCandidatePath(raw: string): string {
  return raw.replace(/^\.\//, "").replace(/^\/+/, "");
}

function stripStrayMarkers(text: string): string {
  return text.replace(/[`*#]/g, "");
}

function renderNonPathSegment(
  text: string,
  renderAsCode: boolean,
  stripMarkers: boolean,
  key: string,
): ReactNode {
  const cleaned = stripMarkers ? stripStrayMarkers(text) : text;
  if (renderAsCode) {
    return (
      <code
        key={key}
        className="font-mono text-[11px] px-1 py-0.5 rounded bg-surface-muted text-text"
      >
        {cleaned}
      </code>
    );
  }
  return cleaned;
}

function splitTextWithKnownPaths(
  text: string,
  knownPathsSet: ReadonlySet<string>,
  sortedPaths: readonly string[],
  onSelectFile: (path: string) => void,
  onHoverFile: (path: string | null) => void,
  keyPrefix: string,
  renderAsCode: boolean,
  stripMarkersInProse: boolean,
): ReactNode[] {
  const trimmed = normalizeCandidatePath(text.trim());
  if (knownPathsSet.has(trimmed)) {
    return [
      <button
        key={`${keyPrefix}-exact`}
        type="button"
        onClick={() => onSelectFile(trimmed)}
        onMouseEnter={() => onHoverFile(trimmed)}
        onMouseLeave={() => onHoverFile(null)}
        className="font-mono text-[11px] text-accent hover:underline underline-offset-2 cursor-pointer break-all text-left"
      >
        {text}
      </button>,
    ];
  }

  if (sortedPaths.length === 0 || !text) {
    return [
      renderNonPathSegment(
        text,
        renderAsCode,
        stripMarkersInProse,
        `${keyPrefix}-plain`,
      ),
    ];
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  let matchIndex = 0;

  while (cursor < text.length) {
    let bestStart = -1;
    let bestPath = "";

    for (const candidate of sortedPaths) {
      let searchFrom = cursor;
      while (searchFrom < text.length) {
        const idx = text.indexOf(candidate, searchFrom);
        if (idx === -1) break;

        const prevChar = idx > 0 ? text[idx - 1] : " ";
        const nextChar =
          idx + candidate.length < text.length
            ? text[idx + candidate.length]
            : " ";
        const validBoundary =
          /[\s(`"'[\{,:;]/.test(prevChar) &&
          /[\s)`"'\]\},.:;!?]/.test(nextChar);

        if (validBoundary) {
          if (
            bestStart === -1 ||
            idx < bestStart ||
            (idx === bestStart && candidate.length > bestPath.length)
          ) {
            bestStart = idx;
            bestPath = candidate;
          }
          break;
        }

        searchFrom = idx + 1;
      }
    }

    if (bestStart === -1) {
      const rest = text.slice(cursor);
      nodes.push(
        renderNonPathSegment(
          rest,
          renderAsCode,
          stripMarkersInProse,
          `${keyPrefix}-rest-${matchIndex}`,
        ),
      );
      break;
    }

    if (bestStart > cursor) {
      const before = text.slice(cursor, bestStart);
      nodes.push(
        renderNonPathSegment(
          before,
          renderAsCode,
          stripMarkersInProse,
          `${keyPrefix}-before-${matchIndex}`,
        ),
      );
    }

    const matched = bestPath;
    nodes.push(
      <button
        key={`${keyPrefix}-path-${matchIndex}`}
        type="button"
        onClick={() => onSelectFile(matched)}
        onMouseEnter={() => onHoverFile(matched)}
        onMouseLeave={() => onHoverFile(null)}
        className="font-mono text-[11px] text-accent hover:underline underline-offset-2 cursor-pointer break-all text-left"
      >
        {matched}
      </button>,
    );

    cursor = bestStart + matched.length;
    matchIndex += 1;
  }

  return nodes;
}

function renderInline(
  line: string,
  knownPathsSet: ReadonlySet<string>,
  sortedPaths: readonly string[],
  onSelectFile: (path: string) => void,
  onHoverFile: (path: string | null) => void,
  keyPrefix: string,
): ReactNode[] {
  const result: ReactNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let tokenIdx = 0;

  for (const match of line.matchAll(tokenRegex)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      const plain = line.slice(lastIndex, start);
      result.push(
        ...splitTextWithKnownPaths(
          plain,
          knownPathsSet,
          sortedPaths,
          onSelectFile,
          onHoverFile,
          `${keyPrefix}-p-${tokenIdx}`,
          false,
          true,
        ),
      );
    }

    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      const inner = token.slice(1, -1);
      result.push(
        ...splitTextWithKnownPaths(
          inner,
          knownPathsSet,
          sortedPaths,
          onSelectFile,
          onHoverFile,
          `${keyPrefix}-c-${tokenIdx}`,
          true,
          false,
        ),
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      const inner = token.slice(2, -2);
      result.push(
        <strong
          key={`${keyPrefix}-b-${tokenIdx}`}
          className="font-semibold text-text"
        >
          {splitTextWithKnownPaths(
            inner,
            knownPathsSet,
            sortedPaths,
            onSelectFile,
            onHoverFile,
            `${keyPrefix}-bi-${tokenIdx}`,
            false,
            true,
          )}
        </strong>,
      );
    }

    lastIndex = start + token.length;
    tokenIdx += 1;
  }

  if (lastIndex < line.length) {
    const tail = line.slice(lastIndex);
    result.push(
      ...splitTextWithKnownPaths(
        tail,
        knownPathsSet,
        sortedPaths,
        onSelectFile,
        onHoverFile,
        `${keyPrefix}-tail`,
        false,
        true,
      ),
    );
  }

  return result;
}

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; items: string[] };

function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let currentParagraph: string[] = [];
  let currentList: string[] = [];

  const flushParagraph = () => {
    if (currentParagraph.length > 0) {
      blocks.push({ kind: "paragraph", lines: currentParagraph });
      currentParagraph = [];
    }
  };

  const flushList = () => {
    if (currentList.length > 0) {
      blocks.push({ kind: "list", items: currentList });
      currentList = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    if (trimmed.startsWith("```")) {
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      flushList();
      flushParagraph();
      blocks.push({ kind: "paragraph", lines: [`**${headingMatch[1]}**`] });
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      currentList.push(bulletMatch[1]);
      continue;
    }

    flushList();
    currentParagraph.push(trimmed);
  }

  flushParagraph();
  flushList();

  return blocks;
}

export function ExplanationRenderer({
  summary,
  knownPathsSet,
  sortedPaths,
  onSelectFile,
  onHoverFile,
}: {
  summary: string;
  knownPathsSet: ReadonlySet<string>;
  sortedPaths: readonly string[];
  onSelectFile: (path: string) => void;
  onHoverFile: (path: string | null) => void;
}) {
  const blocks = parseBlocks(summary);

  return (
    <div className="space-y-2.5 text-xs leading-relaxed text-text-muted">
      {blocks.map((block, idx) => {
        if (block.kind === "list") {
          return (
            <ul key={`list-${idx}`} className="space-y-1.5 pl-4 list-disc">
              {block.items.map((item, itemIdx) => (
                <li key={`li-${idx}-${itemIdx}`}>
                  {renderInline(
                    item,
                    knownPathsSet,
                    sortedPaths,
                    onSelectFile,
                    onHoverFile,
                    `li-${idx}-${itemIdx}`,
                  )}
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p key={`p-${idx}`}>
            {renderInline(
              block.lines.join(" "),
              knownPathsSet,
              sortedPaths,
              onSelectFile,
              onHoverFile,
              `p-${idx}`,
            )}
          </p>
        );
      })}
    </div>
  );
}
