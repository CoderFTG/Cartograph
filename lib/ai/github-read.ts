import "server-only";
import { createHash } from "node:crypto";
import { normalizeGitHubRepoUrl } from "@/lib/pipeline/github";

const MAX_PROMPT_FILE_BYTES = 128 * 1024;

const GITHUB_API_HEADERS = {
  "User-Agent": "Cartograph-App",
  Accept: "application/vnd.github.sha",
  "X-GitHub-Api-Version": "2022-11-28",
} as const;

const GITHUB_JSON_HEADERS = {
  "User-Agent": "Cartograph-App",
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
} as const;

function encodeRepoPath(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function hashBytes(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

type RawFileFetchResult =
  | { status: "ok"; bytes: Uint8Array }
  | { status: "not_found" }
  | { status: "error" };

async function fetchRawFileBytesAtRef(
  repoUrl: string,
  ref: string,
  filePath: string,
): Promise<RawFileFetchResult> {
  try {
    const { owner, repo } = normalizeGitHubRepoUrl(repoUrl);
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${encodeRepoPath(filePath)}`;

    const res = await fetch(url, {
      headers: { "User-Agent": "Cartograph-App" },
      cache: "no-store",
    });

    if (res.status === 404) {
      return { status: "not_found" };
    }
    if (!res.ok) {
      return { status: "error" };
    }

    const buffer = await res.arrayBuffer();
    return { status: "ok", bytes: new Uint8Array(buffer) };
  } catch {
    return { status: "error" };
  }
}

export async function fetchFileContentAtRef(
  repoUrl: string,
  ref: string,
  filePath: string,
): Promise<string | null> {
  const result = await fetchRawFileBytesAtRef(repoUrl, ref, filePath);
  if (result.status !== "ok") {
    return null;
  }

  const text = Buffer.from(result.bytes).toString("utf8");
  if (Buffer.byteLength(text, "utf8") <= MAX_PROMPT_FILE_BYTES) {
    return text;
  }
  return text.slice(0, MAX_PROMPT_FILE_BYTES);
}

export interface StalenessStatus {
  stale: boolean;
  unavailable: boolean;
  reason: "file_changed" | "repo_advanced" | "check_unavailable" | null;
  message: string | null;
  analysedCommitSha: string | null;
  latestCommitSha: string | null;
}

async function resolveDefaultBranch(
  owner: string,
  repo: string,
): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: GITHUB_JSON_HEADERS,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { default_branch?: unknown };
    return typeof data.default_branch === "string" && data.default_branch
      ? data.default_branch
      : null;
  } catch {
    return null;
  }
}

/**
 * Checks whether the analysed commit or the specific file's content hash has
 * changed on the repository's default branch on GitHub.
 */
export async function checkTargetStaleness(input: {
  repoUrl: string;
  defaultBranch: string;
  analysedCommitSha: string | null;
  filePath?: string;
  storedContentHash?: string;
}): Promise<StalenessStatus> {
  const {
    repoUrl,
    defaultBranch,
    analysedCommitSha,
    filePath,
    storedContentHash,
  } = input;

  if (!analysedCommitSha) {
    return {
      stale: false,
      unavailable: true,
      reason: "check_unavailable",
      message: "Could not verify staleness: analysed commit SHA is missing.",
      analysedCommitSha: null,
      latestCommitSha: null,
    };
  }

  const unavailableStatus = (message: string): StalenessStatus => ({
    stale: false,
    unavailable: true,
    reason: "check_unavailable",
    message,
    analysedCommitSha,
    latestCommitSha: null,
  });

  try {
    const { owner, repo } = normalizeGitHubRepoUrl(repoUrl);
    let branch = defaultBranch || "main";

    let commitRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`,
      {
        headers: GITHUB_API_HEADERS,
        cache: "no-store",
      },
    );

    if (commitRes.status === 404 || commitRes.status === 422) {
      const actualBranch = await resolveDefaultBranch(owner, repo);
      if (actualBranch && actualBranch !== branch) {
        branch = actualBranch;
        commitRes = await fetch(
          `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`,
          {
            headers: GITHUB_API_HEADERS,
            cache: "no-store",
          },
        );
      }
    }

    if (!commitRes.ok) {
      return unavailableStatus(
        "Could not check repository freshness on GitHub right now.",
      );
    }

    const latestCommitSha = (await commitRes.text()).trim();
    if (!latestCommitSha) {
      return unavailableStatus(
        "Could not read latest commit SHA from GitHub.",
      );
    }

    if (latestCommitSha === analysedCommitSha) {
      return {
        stale: false,
        unavailable: false,
        reason: null,
        message: null,
        analysedCommitSha,
        latestCommitSha,
      };
    }

    if (filePath && storedContentHash) {
      const currentFile = await fetchRawFileBytesAtRef(
        repoUrl,
        branch,
        filePath,
      );
      if (currentFile.status === "not_found") {
        return {
          stale: true,
          unavailable: false,
          reason: "file_changed",
          message: `File is no longer present at ${branch} (${latestCommitSha.slice(0, 7)}); analysed at ${analysedCommitSha.slice(0, 7)}.`,
          analysedCommitSha,
          latestCommitSha,
        };
      }

      if (currentFile.status === "ok") {
        const currentHash = hashBytes(currentFile.bytes);
        if (currentHash !== storedContentHash) {
          return {
            stale: true,
            unavailable: false,
            reason: "file_changed",
            message: `This file changed on ${branch} (${latestCommitSha.slice(0, 7)}) since it was analysed at ${analysedCommitSha.slice(0, 7)}.`,
            analysedCommitSha,
            latestCommitSha,
          };
        }
      }
    }

    return {
      stale: true,
      unavailable: false,
      reason: "repo_advanced",
      message: `Repository moved to ${latestCommitSha.slice(0, 7)} on ${branch} since this analysis (${analysedCommitSha.slice(0, 7)}).`,
      analysedCommitSha,
      latestCommitSha,
    };
  } catch {
    return unavailableStatus(
      "Could not check repository freshness on GitHub right now.",
    );
  }
}
