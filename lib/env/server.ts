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

export const serverEnv = {
  ...clientEnv,
  CLERK_SECRET_KEY: requireServerEnv(
    "CLERK_SECRET_KEY",
    process.env.CLERK_SECRET_KEY,
  ),
} as const;

export function validateServerEnv(): void {
  void serverEnv;
}
