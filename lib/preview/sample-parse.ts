import { isParseResult } from "@/lib/parser/serialize";
import type { ParseResult } from "@/lib/parser/types";
import rawSample from "./sample-parse.json";

if (!isParseResult(rawSample)) {
  throw new Error("Invalid sample-parse.json fixture.");
}

export const sampleParseResult: ParseResult = rawSample;
