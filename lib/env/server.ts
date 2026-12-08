import "server-only";
import { clientEnv } from "./client";

function requireServerEnv(name: string, value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(
      `Missing required server environment variable: ${name}. Set it in .env.local before starting Cartograph.`,
    );
  }
  return trimmed;
}

function optionalServerEnv(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export const serverEnv = {
  ...clientEnv,
  CLERK_SECRET_KEY: requireServerEnv(
    "CLERK_SECRET_KEY",
    process.env.CLERK_SECRET_KEY,
  ),
  GOOGLE_API_KEY: optionalServerEnv(process.env.GOOGLE_API_KEY),
  LANGSMITH_API_KEY: optionalServerEnv(process.env.LANGSMITH_API_KEY),
  LANGSMITH_PROJECT:
    optionalServerEnv(process.env.LANGSMITH_PROJECT) ?? "cartograph",
  SUPABASE_SERVICE_ROLE_KEY: optionalServerEnv(
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ),
  AGENT_SERVER_URL: (
    optionalServerEnv(process.env.AGENT_SERVER_URL) ?? "http://localhost:2024"
  ).replace(/\/+$/, ""),
} as const;

export function validateServerEnv(): void {
  void serverEnv;
}
