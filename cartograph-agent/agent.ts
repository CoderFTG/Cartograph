import { createMiddleware } from "langchain";
import { defineDeepAgent } from "managed-deepagents";
import { cartographTools } from "./tools/index.js";

const ALLOWED_TOOL_NAMES = new Set<string>(cartographTools.map((t) => t.name));

interface ToolLike {
  name: string;
}

interface ModelRequestLike {
  tools: ToolLike[];
  [key: string]: unknown;
}

const onlyCartographTools = createMiddleware({
  name: "onlyCartographTools",
  wrapModelCall(
    request: ModelRequestLike,
    handler: (req: ModelRequestLike) => unknown,
  ) {
    const tools = request.tools.filter((t) => ALLOWED_TOOL_NAMES.has(t.name));
    return handler({ ...request, tools });
  },
});

export const agent = defineDeepAgent({
  name: "cartograph",
  model: "google:gemini-3.5-flash-lite",
  tools: cartographTools,
  middleware: [onlyCartographTools],
});
