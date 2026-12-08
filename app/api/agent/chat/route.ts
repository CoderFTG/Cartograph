import { NextResponse } from "next/server";
import { mintAgentCredential } from "@/lib/agent/credential";
import { getAnalysisById } from "@/lib/analyses/queries";
import { requireActiveOrganization } from "@/lib/auth/org";
import { serverEnv } from "@/lib/env/server";

interface ChatRequestBody {
  analysisId: string;
  message: string;
  threadId?: string | null;
  selectedContext?: {
    kind: "file" | "node";
    label: string;
  } | null;
}

const AGENT_THREAD_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isAgentThreadId(value: unknown): value is string {
  return typeof value === "string" && AGENT_THREAD_ID_PATTERN.test(value);
}

export type AgentStreamEvent =
  | { type: "thread"; threadId: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      args: Record<string, unknown>;
    }
  | {
      type: "tool_result";
      id: string;
      name: string;
      status: "done" | "error";
    }
  | { type: "token"; text: string }
  | { type: "done" }
  | { type: "error"; error: string };

function parseChatBody(raw: unknown): ChatRequestBody | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.analysisId !== "string" ||
    record.analysisId.trim().length === 0 ||
    typeof record.message !== "string" ||
    record.message.trim().length === 0
  ) {
    return null;
  }

  let selectedContext: ChatRequestBody["selectedContext"] = null;
  if (
    record.selectedContext &&
    typeof record.selectedContext === "object" &&
    !Array.isArray(record.selectedContext)
  ) {
    const ctx = record.selectedContext as Record<string, unknown>;
    if (
      (ctx.kind === "file" || ctx.kind === "node") &&
      typeof ctx.label === "string" &&
      ctx.label.trim().length > 0
    ) {
      selectedContext = { kind: ctx.kind, label: ctx.label.trim() };
    }
  }

  return {
    analysisId: record.analysisId.trim(),
    message: record.message.trim(),
    threadId:
      typeof record.threadId === "string" && record.threadId.trim().length > 0
        ? record.threadId.trim()
        : null,
    selectedContext,
  };
}

function buildAgentHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (serverEnv.LANGSMITH_API_KEY) {
    headers["x-api-key"] = serverEnv.LANGSMITH_API_KEY;
  }
  return headers;
}

function extractTextContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const part of content) {
    if (typeof part === "string") {
      out += part;
    } else if (part && typeof part === "object") {
      const record = part as Record<string, unknown>;
      if (record.type === "text" && typeof record.text === "string") {
        out += record.text;
      }
    }
  }
  return out;
}

function parseSseFrames(
  buffer: string,
): { frames: Array<{ event: string; data: string }>; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  const frames: Array<{ event: string; data: string }> = [];

  for (const part of parts) {
    if (!part.trim()) continue;
    let event = "message";
    const dataLines: string[] = [];
    for (const line of part.split("\n")) {
      if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      frames.push({ event, data: dataLines.join("\n") });
    }
  }

  return { frames, rest };
}

export async function POST(request: Request) {
  const org = await requireActiveOrganization();
  if (!org.orgId) {
    return NextResponse.json(
      { error: "Select an organization before asking questions." },
      { status: 403 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const body = parseChatBody(rawBody);
  if (!body) {
    return NextResponse.json(
      { error: "Provide analysisId and a non-empty message." },
      { status: 400 },
    );
  }
  if (body.threadId && !isAgentThreadId(body.threadId)) {
    return NextResponse.json(
      { error: "threadId must be a valid agent thread ID." },
      { status: 400 },
    );
  }

  const analysis = await getAnalysisById(body.analysisId);
  if (!analysis || analysis.status !== "completed") {
    return NextResponse.json(
      { error: "Completed analysis not found." },
      { status: 404 },
    );
  }

  const credential = mintAgentCredential({
    analysisId: analysis.id,
    organizationId: org.orgId,
  });

  const agentBaseUrl = serverEnv.AGENT_SERVER_URL;
  const headers = buildAgentHeaders();

  let threadId = body.threadId ?? null;
  if (!threadId) {
    let threadRes: Response;
    try {
      threadRes = await fetch(`${agentBaseUrl}/threads`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return NextResponse.json(
        {
          error:
            "The Cartograph agent service is unreachable. Start it with `mda dev` in cartograph-agent/.",
        },
        { status: 503 },
      );
    }

    if (!threadRes.ok) {
      const errText = await threadRes.text().catch(() => "");
      return NextResponse.json(
        {
          error: `Agent service failed creating thread (${threadRes.status}): ${errText.slice(0, 200)}`,
        },
        { status: 502 },
      );
    }

    const threadJson = (await threadRes.json()) as { thread_id?: string };
    if (!isAgentThreadId(threadJson.thread_id)) {
      return NextResponse.json(
        { error: "Agent service did not return a valid thread_id." },
        { status: 502 },
      );
    }
    threadId = threadJson.thread_id;
  }

  const userContent = body.selectedContext
    ? `[Currently selected ${body.selectedContext.kind === "file" ? "file" : "folder"}: ${body.selectedContext.label}]\n\n${body.message}`
    : body.message;

  let runRes: Response;
  try {
    runRes = await fetch(
      `${agentBaseUrl}/threads/${encodeURIComponent(threadId)}/runs/stream`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          assistant_id: "cartograph",
          input: {
            messages: [{ role: "user", content: userContent }],
          },
          config: {
            configurable: {
              cartographToken: credential,
            },
          },
          stream_mode: ["messages-tuple", "updates"],
        }),
      },
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "The Cartograph agent service is unreachable. Start it with `mda dev` in cartograph-agent/.",
      },
      { status: 503 },
    );
  }

  if (!runRes.ok || !runRes.body) {
    const errText = await runRes.text().catch(() => "");
    return NextResponse.json(
      {
        error: `Agent service returned ${runRes.status}: ${errText.slice(0, 200)}`,
      },
      { status: 502 },
    );
  }

  const encoder = new TextEncoder();
  const upstreamBody = runRes.body;
  const resolvedThreadId = threadId;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AgentStreamEvent) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      send({ type: "thread", threadId: resolvedThreadId });

      const seenToolCalls = new Set<string>();
      const seenToolResults = new Set<string>();
      let streamedFromMessages = false;
      const reader = upstreamBody.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";

      const handleMessageObj = (
        msg: Record<string, unknown>,
        source: "messages" | "updates",
      ) => {
        const msgType = typeof msg.type === "string" ? msg.type.toLowerCase() : "";

        if (msgType.includes("tool")) {
          const callId =
            typeof msg.tool_call_id === "string" ? msg.tool_call_id : "";
          const name = typeof msg.name === "string" ? msg.name : "tool";
          if (callId && !seenToolResults.has(callId)) {
            seenToolResults.add(callId);
            const status = msg.status === "error" ? "error" : "done";
            send({ type: "tool_result", id: callId, name, status });
          }
          return;
        }

        if (msgType.includes("ai")) {
          const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
          for (const tc of toolCalls) {
            if (!tc || typeof tc !== "object") continue;
            const call = tc as Record<string, unknown>;
            const id = typeof call.id === "string" ? call.id : "";
            const name = typeof call.name === "string" ? call.name : "";
            if (id && name && !seenToolCalls.has(id)) {
              seenToolCalls.add(id);
              const args =
                call.args &&
                typeof call.args === "object" &&
                !Array.isArray(call.args)
                  ? (call.args as Record<string, unknown>)
                  : {};
              send({ type: "tool_call", id, name, args });
            }
          }

          const text = extractTextContent(msg.content);
          if (text && toolCalls.length === 0) {
            if (source === "messages") {
              streamedFromMessages = true;
              send({ type: "token", text });
            } else if (!streamedFromMessages) {
              send({ type: "token", text });
            }
          }
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          sseBuffer += decoder.decode(value, { stream: true });
          const { frames, rest } = parseSseFrames(sseBuffer);
          sseBuffer = rest;

          for (const frame of frames) {
            if (frame.event === "error") {
              send({ type: "error", error: frame.data });
              continue;
            }

            let parsed: unknown;
            try {
              parsed = JSON.parse(frame.data);
            } catch {
              continue;
            }

            if (frame.event === "messages" && Array.isArray(parsed)) {
              const msg = parsed[0];
              if (msg && typeof msg === "object" && !Array.isArray(msg)) {
                handleMessageObj(msg as Record<string, unknown>, "messages");
              }
            } else if (
              frame.event === "updates" &&
              parsed &&
              typeof parsed === "object" &&
              !Array.isArray(parsed)
            ) {
              for (const nodeUpdate of Object.values(
                parsed as Record<string, unknown>,
              )) {
                if (
                  !nodeUpdate ||
                  typeof nodeUpdate !== "object" ||
                  Array.isArray(nodeUpdate)
                ) {
                  continue;
                }
                const msgs = (nodeUpdate as Record<string, unknown>).messages;
                if (!Array.isArray(msgs)) continue;
                for (const m of msgs) {
                  if (m && typeof m === "object" && !Array.isArray(m)) {
                    handleMessageObj(m as Record<string, unknown>, "updates");
                  }
                }
              }
            }
          }
        }

        send({ type: "done" });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Agent stream interrupted.";
        send({ type: "error", error: message });
      } finally {
        reader.releaseLock();
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}
