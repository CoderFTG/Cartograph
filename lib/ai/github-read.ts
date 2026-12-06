import "server-only";
import { createHash } from "node:crypto";
import { normalizeGitHubRepoUrl } from "@/lib/pipeline/github";

const MAX_REMOTE_FILE_BYTES = 128 * 1024;

const GITHUB_API_HEADERS = {
  "User-Agent": "Cartograph-App",
  Accept: "application/vnd.github.sha",
  "X-GitHub-Api-Version": "2022-11-28",
} as const;

function encodeRepoPath(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function hashUtf8(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export async function fetchFileContentAtRef(
  repoUrl: string,
  ref: string,
  filePath: string,
): Promise<string | null> {
  const { owner, repo } = normalizeGitHubRepoUrl(repoUrl);
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${encodeRepoPath(filePath)}`;

  const res = await fetch(url, {
    headers: { "User-Agent": "Cartograph-App" },
    cache: "no-store",
  });

  if (!res.ok) {
    return null;
  }

  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") <= MAX_REMOTE_FILE_BYTES) {
    return text;
  }
  return text.slice(0, MAX_REMOTE_FILE_BYTES);
}

export interface StalenessStatus {
  stale: boolean;
  reason: "file_changed" | "repo_advanced" | null;
  message: string | null;
  analysedCommitSha: string | null;
  latestCommitSha: string | null;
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
      reason: null,
      message: null,
      analysedCommitSha: null,
      latestCommitSha: null,
    };
  }

  try {
    const { owner, repo } = normalizeGitHubRepoUrl(repoUrl);
    const branch = defaultBranch || "main";
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`,
      {
        headers: GITHUB_API_HEADERS,
        cache: "no-store",
      },
    );

    if (!res.ok) {
      return {
        stale: false,
        reason: null,
        message: null,
        analysedCommitSha,
        latestCommitSha: null,
      };
    }

    const latestCommitSha = (await res.text()).trim();
    if (!latestCommitSha || latestCommitSha === analysedCommitSha) {
      return {
        stale: false,
        reason: null,
        message: null,
        analysedCommitSha,
        latestCommitSha: latestCommitSha || analysedCommitSha,
      };
    }

    if (filePath && storedContentHash) {
      const currentContent = await fetchFileContentAtRef(
        repoUrl,
        branch,
        filePath,
      );
      if (currentContent === null) {
        return {
          stale: true,
          reason: "file_changed",
          message: `File is no longer present at ${branch} (${latestCommitSha.slice(0, 7)}); analysed at ${analysedCommitSha.slice(0, 7)}.`,
          analysedCommitSha,
          latestCommitSha,
        };
      }

      const currentHash = hashUtf8(currentContent);
      if (currentHash !== storedContentHash) {
        return {
          stale: true,
          reason: "file_changed",
          message: `This file changed on ${branch} (${latestCommitSha.slice(0, 7)}) since it was analysed at ${analysedCommitSha.slice(0, 7)}.`,
          analysedCommitSha,
          latestCommitSha,
        };
      }
    }

    return {
      stale: true,
      reason: "repo_advanced",
      message: `Repository moved to ${latestCommitSha.slice(0, 7)} on ${branch} since this analysis (${analysedCommitSha.slice(0, 7)}).`,
      analysedCommitSha,
      latestCommitSha,
    };
  } catch {
    return {
      stale: false,
      reason: null,
      message: null,
      analysedCommitSha,
      latestCommitSha: null,
    };
  }
}
