import "server-only";
import { Client as LangSmithClient } from "langsmith";
import type { TraceableConfig } from "langsmith/traceable";
import { wrapOpenAI } from "langsmith/wrappers/openai";
import OpenAI from "openai";
import { serverEnv } from "@/lib/env/server";

/**
 * Exact pinned model version. Never use a moving alias here:
 * changing this constant invalidates only the cache entries for the new model.
 */
export const PINNED_AI_MODEL = "gemini-3.5-flash-lite";

const GEMINI_OPENAI_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/";

export function isTracingConfigured(): boolean {
  return Boolean(serverEnv.LANGSMITH_API_KEY);
}

export function isAiConfigured(): boolean {
  return Boolean(serverEnv.GOOGLE_API_KEY);
}

let cachedLangSmithClient: LangSmithClient | null = null;

export function getLangSmithClient(): LangSmithClient | undefined {
  if (!serverEnv.LANGSMITH_API_KEY) {
    return undefined;
  }
  if (!cachedLangSmithClient) {
    cachedLangSmithClient = new LangSmithClient({
      apiKey: serverEnv.LANGSMITH_API_KEY,
    });
  }
  return cachedLangSmithClient;
}

type WrappedOpenAIClient = ReturnType<typeof wrapOpenAI<OpenAI>>;

let cachedAiClient: WrappedOpenAIClient | null = null;

/**
 * The single place in the entire codebase that constructs the AI client.
 * Every call through it is wrapped with LangSmith when `LANGSMITH_API_KEY` is
 * present, and still succeeds when tracing is unconfigured.
 */
export function getAiClient(): WrappedOpenAIClient {
  if (!serverEnv.GOOGLE_API_KEY) {
    throw new Error(
      "Missing GOOGLE_API_KEY in .env.local. Set it before requesting AI explanations.",
    );
  }

  if (!cachedAiClient) {
    const raw = new OpenAI({
      apiKey: serverEnv.GOOGLE_API_KEY,
      baseURL: GEMINI_OPENAI_BASE_URL,
    });

    const tracingEnabled = isTracingConfigured();
    const client = getLangSmithClient();

    cachedAiClient = wrapOpenAI(raw, {
      tracingEnabled,
      client,
      project_name: serverEnv.LANGSMITH_PROJECT,
    });
  }

  return cachedAiClient;
}

/**
 * Returns typed LangSmith `traceable` options with `supabase` stripped from
 * serialized inputs. Callers pass their concrete function directly to
 * `traceable(fn, getAiTraceConfig(...))` so TypeScript checks all argument
 * and return types without casts.
 */
export function getAiTraceConfig<Func extends (...args: never[]) => unknown>(
  name: string,
  metadata?: Record<string, unknown>,
): TraceableConfig<Func> {
  return {
    name,
    run_type: "chain",
    tracingEnabled: isTracingConfigured(),
    client: getLangSmithClient(),
    project_name: serverEnv.LANGSMITH_PROJECT,
    metadata: {
      model: PINNED_AI_MODEL,
      ...metadata,
    },
    processInputs: (inputs) => {
      const sanitized: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(inputs)) {
        if (key !== "supabase" && key !== "loadContent") {
          sanitized[key] = value;
        }
      }
      return sanitized;
    },
  };
}

export async function withTraceFlush<T>(fn: () => Promise<T>): Promise<T> {
  const client = getLangSmithClient();
  try {
    return await fn();
  } finally {
    if (client) {
      await client.awaitPendingTraceBatches().catch(() => undefined);
    }
  }
}
