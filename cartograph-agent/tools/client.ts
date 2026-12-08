import type { ToolRuntime } from "@langchain/core/tools";

export type CartographToolName =
  | "summary"
  | "search_files"
  | "list_by_role"
  | "file_neighbors"
  | "walk"
  | "routes";

function readToken(runtime: ToolRuntime): string | null {
  const fromConfig = runtime.config?.configurable?.cartographToken;
  if (typeof fromConfig === "string" && fromConfig.length > 0) {
    return fromConfig;
  }
  const fromRoot = runtime.configurable?.cartographToken;
  if (typeof fromRoot === "string" && fromRoot.length > 0) {
    return fromRoot;
  }
  return null;
}

function getApiBaseUrl(): string {
  const raw = process.env.CARTOGRAPH_API_URL?.trim();
  if (!raw) return "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

/**
 * Call Cartograph's read-only tool HTTP surface using the short-lived signed
 * credential from `configurable.cartographToken`. The analysis ID lives inside
 * that token and is never exposed to the model.
 */
export async function callCartographTool(
  tool: CartographToolName,
  args: Record<string, unknown>,
  runtime: ToolRuntime,
): Promise<string> {
  const token = readToken(runtime);
  if (!token) {
    return JSON.stringify({
      error: "Missing analysis credential in run configuration.",
    });
  }

  const url = `${getApiBaseUrl()}/api/agent/tools`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tool, args }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network request failed";
    return JSON.stringify({
      error: `Unable to reach Cartograph API: ${message}`,
    });
  }

  const text = await response.text();
  if (!response.ok) {
    return JSON.stringify({
      error: `Cartograph API returned ${response.status}: ${text.slice(0, 500)}`,
    });
  }

  return text;
}
