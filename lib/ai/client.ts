import "server-only";
import { Client as LangSmithClient } from "langsmith";
import { traceable } from "langsmith/traceable";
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

function getLangSmithClient(): LangSmithClient | undefined {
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
 * Wraps an async operation in a LangSmith traceable run.
 * Cache reads happen inside the wrapped function so cache hits are recorded
 * as runs with zero model calls and zero tokens.
 */
export function traceAiOperation<TInput, TResult>(
  name: string,
  fn: (input: TInput) => Promise<TResult>,
  metadata?: Record<string, unknown>,
): (input: TInput) => Promise<TResult> {
  const tracingEnabled = isTracingConfigured();
  const client = getLangSmithClient();

  const wrapped = traceable(
    async (payload: unknown): Promise<unknown> => fn(payload as TInput),
    {
      name,
      run_type: "chain",
      tracingEnabled,
      client,
      project_name: serverEnv.LANGSMITH_PROJECT,
      metadata: {
        model: PINNED_AI_MODEL,
        ...metadata,
      },
      processInputs: (inputs) => {
        const sanitized: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(inputs)) {
          if (key !== "supabase") {
            sanitized[key] = value;
          }
        }
        return sanitized;
      },
    },
  );

  return async (input: TInput): Promise<TResult> => {
    try {
      return (await wrapped(input)) as TResult;
    } finally {
      if (client) {
        await client.awaitPendingTraceBatches().catch(() => undefined);
      }
    }
  };
}
