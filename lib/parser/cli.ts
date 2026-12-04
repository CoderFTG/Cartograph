import path from "node:path";
import { parseRepository } from "./parser";
import { readParseResult, writeParseResult } from "./serialize";
import type { ParseResult } from "./types";

interface CliArgs {
  targetDir: string;
  outFile?: string;
  verifyFile?: string;
}

function parseArgs(argv: string[]): CliArgs | null {
  let targetDir: string | undefined;
  let outFile: string | undefined;
  let verifyFile: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" || arg === "-o") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        console.error(`Error: ${arg} requires a file path argument.`);
        process.exitCode = 1;
        return null;
      }
      outFile = next;
      i += 1;
      continue;
    }
    if (arg === "--verify") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        console.error("Error: --verify requires a file path argument.");
        process.exitCode = 1;
        return null;
      }
      verifyFile = next;
      i += 1;
      continue;
    }
    if (!arg.startsWith("-") && !targetDir) {
      targetDir = arg;
    }
  }

  return {
    targetDir: targetDir ?? ".",
    outFile,
    verifyFile,
  };
}

function printSummary(result: ParseResult): void {
  const { coverage, files, edges, folders, adapter, rootDir } = result;
  const { files: fileCov, imports: impCov } = coverage;

  console.log(`Root:       ${rootDir}`);
  console.log(`Adapter:    ${adapter}`);
  console.log(`Folders:    ${folders.length}`);
  console.log(
    `Files:      found=${fileCov.found} parsed=${fileCov.parsed} skipped=${fileCov.skipped} (check: ${fileCov.parsed + fileCov.skipped === fileCov.found ? "OK" : "MISMATCH"})`,
  );

  if (coverage.warnings.length > 0) {
    console.log("Warnings:");
    for (const warning of coverage.warnings) {
      console.log(`  - ${warning}`);
    }
  }

  const skipEntries = Object.entries(fileCov.skippedByReason);
  if (skipEntries.length > 0) {
    console.log("Skipped files by reason:");
    for (const [reason, count] of skipEntries) {
      console.log(`  - ${reason}: ${count}`);
    }
  }

  if (fileCov.skippedDirectories.length > 0) {
    console.log(
      `Skipped directories (${fileCov.skippedDirectories.length}): ${fileCov.skippedDirectories.map((d) => `${d.path} (${d.reason})`).join(", ")}`,
    );
  }

  console.log(`Edges:      ${edges.length} (deduplicated)`);
  console.log(
    `Imports:    total=${impCov.total} resolved=${impCov.resolved} external=${impCov.external} excluded=${impCov.excluded} unresolved=${impCov.unresolved}`,
  );
  console.log("By kind:");
  for (const kind of ["import", "re-export", "dynamic-import", "require"] as const) {
    const k = impCov.byKind[kind];
    console.log(
      `  - ${kind}: total=${k.total} resolved=${k.resolved} external=${k.external} excluded=${k.excluded} unresolved=${k.unresolved}`,
    );
  }

  const extEntries = Object.entries(impCov.externalByReason);
  if (extEntries.length > 0) {
    console.log("External by reason:");
    for (const [reason, count] of extEntries) {
      console.log(`  - ${reason}: ${count}`);
    }
  }

  const exclEntries = Object.entries(impCov.excludedByReason);
  if (exclEntries.length > 0) {
    console.log("Excluded by reason:");
    for (const [reason, count] of exclEntries) {
      console.log(`  - ${reason}: ${count}`);
    }
  }

  const unresEntries = Object.entries(impCov.unresolvedByReason);
  if (unresEntries.length > 0) {
    console.log("Unresolved by reason:");
    for (const [reason, count] of unresEntries) {
      console.log(`  - ${reason}: ${count}`);
    }
  }

  if (impCov.unresolvedExamples.length > 0) {
    console.log("Unresolved examples:");
    for (const ex of impCov.unresolvedExamples) {
      console.log(
        `  - ${ex.from}:${ex.line} [${ex.kind}] "${ex.specifier}" -> ${ex.reason}`,
      );
    }
  }

  const topFanIn = [...files]
    .sort((a, b) => b.fanIn - a.fanIn || a.path.localeCompare(b.path))
    .slice(0, 5);
  if (topFanIn.length > 0) {
    console.log("Top fan-in files:");
    for (const f of topFanIn) {
      console.log(`  - ${f.path} (fanIn=${f.fanIn}, fanOut=${f.fanOut}, lines=${f.lineCount})`);
    }
  }
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (!args) return;

  if (args.verifyFile) {
    const loaded = readParseResult(args.verifyFile);
    console.log(
      `Verified ParseResult file ${path.resolve(args.verifyFile)}: ${loaded.files.length} files, ${loaded.edges.length} edges, ${loaded.folders.length} folders.`,
    );
    return;
  }

  const result = parseRepository(args.targetDir);
  printSummary(result);

  if (args.outFile) {
    writeParseResult(args.outFile, result);
    console.log(`Wrote ParseResult to ${path.resolve(args.outFile)}`);
  }
}

main();
