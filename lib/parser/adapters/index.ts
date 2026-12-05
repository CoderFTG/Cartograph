import type { FrameworkAdapter } from "../adapter";
import { nestjsAdapter } from "./nestjs";
import { nextjsAdapter } from "./nextjs";
import { reactAdapter } from "./react";

/**
 * Built-in adapters in fixed detection order (first match wins).
 * Next.js precedes React because Next.js repositories also depend on React.
 */
export const DEFAULT_ADAPTERS: FrameworkAdapter[] = [
  nextjsAdapter,
  nestjsAdapter,
  reactAdapter,
];

export { nestjsAdapter, nextjsAdapter, reactAdapter };
