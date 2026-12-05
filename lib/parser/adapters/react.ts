import type {
  AdapterContext,
  FileClassification,
  FileClassificationInput,
  FrameworkAdapter,
} from "../adapter";
import {
  isBarrelPath,
  isComponentPath,
  isConfigPath,
  isHookPath,
  isLibPath,
  isTestPath,
  posixBasename,
  readPackageDependencies,
} from "./shared";

const REACT_ENTRY_PATTERN =
  /^(?:src\/)?(?:main|index|app)\.[cm]?[jt]sx?$/i;
const CONTEXT_FILE_PATTERN = /(\.context|Context)\.[jt]sx?$/;

export const reactAdapter: FrameworkAdapter = {
  name: "react",

  matches(context: AdapterContext): boolean {
    const deps = readPackageDependencies(context.rootDir);
    if (deps.has("react") || deps.has("react-dom")) {
      return true;
    }
    return context.files.some((f) => f.endsWith(".tsx") || f.endsWith(".jsx"));
  },

  classifyFile(file: FileClassificationInput): FileClassification {
    if (isTestPath(file.path)) {
      return { role: "test", isEntryPoint: false };
    }

    if (REACT_ENTRY_PATTERN.test(file.path)) {
      return { role: "entry-point", isEntryPoint: true };
    }

    if (isConfigPath(file.path)) {
      return { role: "config", isEntryPoint: false };
    }

    if (isHookPath(file.path)) {
      return { role: "hook", isEntryPoint: false };
    }

    const base = posixBasename(file.path);
    if (
      CONTEXT_FILE_PATTERN.test(base) ||
      file.folder === "context" ||
      file.folder === "contexts" ||
      file.folder.includes("/context")
    ) {
      return { role: "context", isEntryPoint: false };
    }

    if (isComponentPath(file.path, file.extension)) {
      return { role: "component", isEntryPoint: false };
    }

    if (isBarrelPath(file.path, file.reExportCount)) {
      return { role: "barrel", isEntryPoint: false };
    }

    if (isLibPath(file.folder)) {
      return { role: "lib", isEntryPoint: false };
    }

    return { role: "module", isEntryPoint: false };
  },
};
