import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { serverEnv } from "@/lib/env/server";

const TOKEN_VERSION = 1;
const DEFAULT_TTL_SECONDS = 300;
const KEY_DOMAIN = "cartograph-agent-credential-v1";

export interface AgentCredentialPayload {
  v: number;
  analysisId: string;
  organizationId: string;
  iat: number;
  exp: number;
}

export interface VerifiedAgentCredential {
  analysisId: string;
  organizationId: string;
  expiresAt: number;
}

function getSigningKey(): Buffer {
  const explicit = process.env.AGENT_CREDENTIAL_SECRET?.trim();
  if (explicit) {
    return createHmac("sha256", KEY_DOMAIN).update(explicit).digest();
  }
  return createHmac("sha256", KEY_DOMAIN)
    .update(serverEnv.CLERK_SECRET_KEY)
    .digest();
}

function signSegment(encodedPayload: string, key: Buffer): string {
  return createHmac("sha256", key).update(encodedPayload).digest("base64url");
}

/**
 * Mints a short-lived HMAC-SHA256 signed credential scoped to exactly one
 * analysis and its owning organization.
 */
export function mintAgentCredential(params: {
  analysisId: string;
  organizationId: string;
  ttlSeconds?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.max(30, Math.min(params.ttlSeconds ?? DEFAULT_TTL_SECONDS, 900));

  const payload: AgentCredentialPayload = {
    v: TOKEN_VERSION,
    analysisId: params.analysisId,
    organizationId: params.organizationId,
    iat: now,
    exp: now + ttl,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = signSegment(encodedPayload, getSigningKey());
  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies a short-lived agent credential's signature and expiration.
 * Returns null if the token is malformed, expired, or has an invalid signature.
 */
export function verifyAgentCredential(
  token: string,
): VerifiedAgentCredential | null {
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0 || dotIndex !== token.lastIndexOf(".")) {
    return null;
  }

  const encodedPayload = token.slice(0, dotIndex);
  const providedSig = token.slice(dotIndex + 1);
  if (!encodedPayload || !providedSig) {
    return null;
  }

  const expectedSig = signSegment(encodedPayload, getSigningKey());
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  let parsed: unknown;
  try {
    const json = Buffer.from(encodedPayload, "base64url").toString("utf8");
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (
    record.v !== TOKEN_VERSION ||
    typeof record.analysisId !== "string" ||
    record.analysisId.length === 0 ||
    typeof record.organizationId !== "string" ||
    record.organizationId.length === 0 ||
    typeof record.iat !== "number" ||
    typeof record.exp !== "number"
  ) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (record.exp <= now) {
    return null;
  }

  return {
    analysisId: record.analysisId,
    organizationId: record.organizationId,
    expiresAt: record.exp,
  };
}
