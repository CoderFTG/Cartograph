import fs from "node:fs";
import path from "node:path";
import { loadEnvConfig } from "@next/env";

function resolveAppRoot(): string {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, "package.json"))) {
    return cwd;
  }
  const nested = path.join(cwd, "cartograph");
  if (fs.existsSync(path.join(nested, "package.json"))) {
    return nested;
  }
  return cwd;
}

const appRoot = resolveAppRoot();
loadEnvConfig(appRoot, process.env.NODE_ENV !== "production");

export { appRoot };
