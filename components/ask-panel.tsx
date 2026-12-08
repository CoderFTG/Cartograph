"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AgentStreamEvent } from "@/app/api/agent/chat/route";
import { ExplanationRenderer } from "./explanation-renderer";
import { useMapWorkspace } from "./map/map-context";

interface ToolCallStep {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: "running" | "done" | "error";
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools: ToolCallStep[];
  error?: string | null;
}

const TOOL_LABELS: Record<string, string> = {
  get_analysis_summary: "Summarizing repository",
  search_files: "Searching files",
  list_files_by_role: "Listing files by role",
  get_file_neighbors: "Inspecting neighbors",
  walk_dependencies: "Walking graph",
  get_routes: "Checking routes",
};

function formatToolArgs(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case "search_files":
      return typeof args.query === "string" ? args.query : "";
    case "list_files_by_role":
      return typeof args.role === "string" ? args.role : "";
    case "get_file_neighbors":
      return typeof args.filePath === "string" ? args.filePath : "";
    case "walk_dependencies": {
      const dir = typeof args.direction === "string" ? args.direction : "";
      const start = typeof args.startPath === "string" ? args.startPath : "";
      return dir && start ? `${dir} from ${start}` : start || dir;
    }
    case "get_routes":
      return typeof args.pathPrefix === "string" && args.pathPrefix
        ? args.pathPrefix
        : "all";
    default:
      return "";
  }
}

const EXAMPLE_PROMPTS = [
  "Where is authentication handled?",
  "What are the main entry points?",
  "List the HTTP routes in this repo.",
];

export function AskPanel() {
  const {
    analysisId,
    parseResult,
    selection,
    nodesById,
    selectFileFromPane,
    setHoveredPaneFile,
  } = useMapWorkspace();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const lastAnalysisIdRef = useRef<string | undefined>(analysisId);
  const nextIdRef = useRef(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (lastAnalysisIdRef.current !== analysisId) {
      lastAnalysisIdRef.current = analysisId;
      setMessages([]);
      setThreadId(null);
      setInput("");
      setIsStreaming(false);
      setRequestError(null);
    }
  }, [analysisId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, isStreaming]);

  const { knownPathsSet, sortedPaths } = useMemo(() => {
    const paths = parseResult.files.map((f) => f.path);
    return {
      knownPathsSet: new Set(paths),
      sortedPaths: [...paths].sort((a, b) => b.length - a.length),
    };
  }, [parseResult.files]);

  const selectedContext = useMemo(() => {
    if (!selection) return null;
    if (selection.kind === "file") {
      return { kind: "file" as const, label: selection.filePath };
    }
    const node = nodesById.get(selection.nodeId);
    return { kind: "node" as const, label: node?.label ?? selection.nodeId };
  }, [selection, nodesById]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !analysisId || isStreaming) return;

    setRequestError(null);
    setInput("");

    const seq = ++nextIdRef.current;
    const userMsgId = `user-${seq}`;
    const assistantMsgId = `assistant-${seq}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", content: trimmed, tools: [] },
      { id: assistantMsgId, role: "assistant", content: "", tools: [] },
    ]);
    setIsStreaming(true);

    try {
      const response = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          analysisId,
          message: trimmed,
          threadId,
          selectedContext,
        }),
      });

      if (!response.ok || !response.body) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        const message =
          errBody?.error ?? `Agent request failed (${response.status}).`;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, error: message } : m,
          ),
        );
        setRequestError(message);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          let evt: AgentStreamEvent;
          try {
            evt = JSON.parse(line) as AgentStreamEvent;
          } catch {
            continue;
          }

          if (evt.type === "thread") {
            setThreadId(evt.threadId);
          } else if (evt.type === "tool_call") {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m;
                if (m.tools.some((t) => t.id === evt.id)) return m;
                return {
                  ...m,
                  tools: [
                    ...m.tools,
                    {
                      id: evt.id,
                      name: evt.name,
                      args: evt.args,
                      status: "running",
                    },
                  ],
                };
              }),
            );
          } else if (evt.type === "tool_result") {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m;
                return {
                  ...m,
                  tools: m.tools.map((t) =>
                    t.id === evt.id ? { ...t, status: evt.status } : t,
                  ),
                };
              }),
            );
          } else if (evt.type === "token") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: m.content + evt.text }
                  : m,
              ),
            );
          } else if (evt.type === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, error: evt.error } : m,
              ),
            );
          }
        }
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to reach agent.";
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId ? { ...m, error: message } : m,
        ),
      );
      setRequestError(message);
    } finally {
      setIsStreaming(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="px-3 py-1.5 border-b border-border flex items-center justify-between gap-2 shrink-0 bg-surface-muted/40">
        <div className="flex-1 min-w-0 flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="text-[10px] uppercase tracking-wider text-text-subtle shrink-0 leading-none">
            Scope
          </span>
          <span
            title={selectedContext?.label ?? "Entire repository"}
            className="font-mono text-[11px] text-text-muted truncate leading-none"
          >
            {selectedContext ? selectedContext.label : "entire repository"}
          </span>
        </div>
        {messages.length > 0 ? (
          <button
            type="button"
            disabled={isStreaming}
            onClick={() => {
              setMessages([]);
              setThreadId(null);
              setRequestError(null);
            }}
            className="text-[11px] text-text-muted hover:text-text cursor-pointer disabled:opacity-40 shrink-0"
          >
            New thread
          </button>
        ) : null}
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {messages.length === 0 ? (
          <div className="space-y-2.5">
            <p className="text-xs text-text-muted leading-relaxed">
              Ask about where features live, file roles, dependencies, blast
              radius, or HTTP routes.
            </p>
            <div className="space-y-1">
              {EXAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={!analysisId || isStreaming}
                  onClick={() => void sendMessage(prompt)}
                  className="w-full text-left px-2 py-1.5 rounded border border-border bg-surface-muted/40 hover:bg-surface-muted text-[11px] text-text-muted hover:text-text cursor-pointer transition-colors disabled:opacity-40"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === "user") {
              return (
                <div
                  key={msg.id}
                  className="rounded border border-border bg-surface-muted/60 px-2.5 py-2 text-xs text-text whitespace-pre-wrap"
                >
                  {msg.content}
                </div>
              );
            }

            return (
              <div key={msg.id} className="space-y-2">
                {msg.tools.length > 0 ? (
                  <div className="space-y-1">
                    {msg.tools.map((step) => {
                      const label = TOOL_LABELS[step.name] ?? step.name;
                      const argText = formatToolArgs(step.name, step.args);
                      const statusGlyph =
                        step.status === "running"
                          ? "…"
                          : step.status === "error"
                            ? "×"
                            : "✓";
                      const statusColor =
                        step.status === "error"
                          ? "text-red-500"
                          : step.status === "done"
                            ? "text-accent"
                            : "text-text-subtle";

                      return (
                        <div
                          key={step.id}
                          className="flex items-center gap-1.5 px-2 py-1 rounded bg-surface-muted/50 border border-border/60 font-mono text-[10px]"
                        >
                          <span className={`w-3 text-center shrink-0 ${statusColor}`}>
                            {statusGlyph}
                          </span>
                          <span className="text-text shrink-0">{label}</span>
                          {argText ? (
                            <span
                              title={argText}
                              className="text-text-subtle truncate"
                            >
                              {argText}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {msg.error ? (
                  <div className="rounded border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-xs text-red-500">
                    {msg.error}
                  </div>
                ) : msg.content ? (
                  <ExplanationRenderer
                    summary={msg.content}
                    knownPathsSet={knownPathsSet}
                    sortedPaths={sortedPaths}
                    onSelectFile={selectFileFromPane}
                    onHoverFile={setHoveredPaneFile}
                  />
                ) : isStreaming ? (
                  <div className="text-[11px] text-text-subtle font-mono animate-pulse">
                    Thinking…
                  </div>
                ) : null}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {requestError && messages.length === 0 ? (
        <div className="mx-3 mb-2 rounded border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-500">
          {requestError}
        </div>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="p-2.5 border-t border-border shrink-0 space-y-1.5"
      >
        <textarea
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={!analysisId || isStreaming}
          placeholder={
            analysisId
              ? "Ask about this repository…"
              : "Analysis required to ask questions."
          }
          className="w-full resize-none rounded border border-border bg-surface px-2.5 py-1.5 text-xs text-text placeholder:text-text-subtle focus:outline-none focus:border-accent disabled:opacity-50"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-text-subtle">
            Enter to send · Shift+Enter for newline
          </span>
          <button
            type="submit"
            disabled={!analysisId || isStreaming || !input.trim()}
            className="px-2.5 py-1 rounded bg-accent text-white text-xs font-medium cursor-pointer hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isStreaming ? "Running…" : "Ask"}
          </button>
        </div>
      </form>
    </div>
  );
}
