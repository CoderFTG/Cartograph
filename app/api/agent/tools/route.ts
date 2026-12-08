import { NextResponse } from "next/server";
import { verifyAgentCredential } from "@/lib/agent/credential";
import {
  AgentSnapshotLimitError,
  executeAgentTool,
  getAgentAnalysisParseResult,
  type AgentToolName,
} from "@/lib/agent/tools";

const VALID_TOOLS: ReadonlySet<AgentToolName> = new Set([
  "summary",
  "search_files",
  "list_by_role",
  "file_neighbors",
  "walk",
  "routes",
]);

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export async function POST(request: Request) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json(
      { error: "Missing Bearer credential." },
      { status: 401 },
    );
  }

  const credential = verifyAgentCredential(token);
  if (!credential) {
    return NextResponse.json(
      { error: "Invalid or expired credential." },
      { status: 401 },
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

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 },
    );
  }

  const record = rawBody as Record<string, unknown>;
  const toolName = record.tool;
  if (typeof toolName !== "string" || !VALID_TOOLS.has(toolName as AgentToolName)) {
    return NextResponse.json(
      { error: "Unknown or missing tool name." },
      { status: 400 },
    );
  }

  const rawArgs = record.args;
  if (
    rawArgs !== undefined &&
    (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))
  ) {
    return NextResponse.json(
      { error: "Tool args must be a JSON object." },
      { status: 400 },
    );
  }

  try {
    const parseResult = await getAgentAnalysisParseResult(
      credential.analysisId,
      credential.organizationId,
    );
    if (!parseResult) {
      return NextResponse.json(
        { error: "Completed analysis not found." },
        { status: 404 },
      );
    }

    const result = executeAgentTool(
      parseResult,
      toolName as AgentToolName,
      (rawArgs as Record<string, unknown> | undefined) ?? {},
    );

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }

    return NextResponse.json(result.data, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed executing agent tool.";
    return NextResponse.json(
      { error: message },
      { status: err instanceof AgentSnapshotLimitError ? 413 : 500 },
    );
  }
}
