import type { FrameworkAdapter } from "../adapter";
import { expressAdapter } from "./express";
import { nestjsAdapter } from "./nestjs";
import { nextjsAdapter } from "./nextjs";
import { reactAdapter } from "./react";

/**
 * Built-in adapters in fixed detection order (first match wins).
 * Next.js precedes React because Next.js repositories also depend on React.
 * NestJS precedes Express because NestJS repositories often depend on Express.
 */
export const DEFAULT_ADAPTERS: FrameworkAdapter[] = [
  nextjsAdapter,
  nestjsAdapter,
  expressAdapter,
  reactAdapter,
];

export { expressAdapter, nestjsAdapter, nextjsAdapter, reactAdapter };
