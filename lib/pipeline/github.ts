import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import * as tar from "tar";

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 250 * 1024 * 1024;

export interface NormalizedGitHubRepo {
  owner: string;
  repo: string;
  /** Canonical lowercase URL: https://github.com/owner/repo */
  canonicalUrl: string;
  /** Display name: owner/repo */
  fullName: string;
}

export interface FetchedRepository {
  owner: string;
  repo: string;
  canonicalUrl: string;
  fullName: string;
  defaultBranch: string;
  commitSha: string;
  /** Extracted repository root directory on disk. */
  repoDir: string;
  /** Removes the temporary directory created for this fetch. */
  cleanup: () => Promise<void>;
}

const GITHUB_HEADERS = {
  "User-Agent": "Cartograph-App",
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
} as const;

const SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;

/**
 * Parses and normalizes a public GitHub repository URL to `https://github.com/<owner>/<repo>`.
 * Throws a user-readable error if the URL is not a valid GitHub repository URL.
 */
export function normalizeGitHubRepoUrl(input: string): NormalizedGitHubRepo {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Enter a public GitHub repository URL.");
  }

  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    throw new Error(
      "Enter a valid GitHub repository URL like https://github.com/owner/repo.",
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    throw new Error("Only public github.com repositories are supported.");
  }

  const segments = parsed.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length < 2) {
    throw new Error(
      "Enter a full repository URL like https://github.com/owner/repo.",
    );
  }

  const rawOwner = segments[0];
  const rawRepo = segments[1].replace(/\.git$/i, "");

  if (
    !rawOwner ||
    !rawRepo ||
    rawOwner === "." ||
    rawOwner === ".." ||
    rawRepo === "." ||
    rawRepo === ".." ||
    !SEGMENT_RE.test(rawOwner) ||
    !SEGMENT_RE.test(rawRepo)
  ) {
    throw new Error(
      "Repository owner or name contains unsupported characters.",
    );
  }

  const owner = rawOwner.toLowerCase();
  const repo = rawRepo.toLowerCase();

  return {
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
    fullName: `${rawOwner}/${rawRepo}`,
  };
}

interface GitHubRepoMetadata {
  default_branch?: string;
  full_name?: string;
  private?: boolean;
}

async function fetchRepoMetadata(
  owner: string,
  repo: string,
): Promise<{ defaultBranch: string; fullName: string }> {
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
    headers: GITHUB_HEADERS,
    cache: "no-store",
  });

  if (res.status === 404) {
    throw new Error(
      `Repository ${owner}/${repo} was not found or is private.`,
    );
  }
  if (res.status === 403 || res.status === 429) {
    throw new Error(
      `GitHub API rate limit reached while looking up ${owner}/${repo}.`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `GitHub returned HTTP ${res.status} while looking up ${owner}/${repo}.`,
    );
  }

  const data = (await res.json()) as GitHubRepoMetadata;
  if (data.private) {
    throw new Error(`Repository ${owner}/${repo} is private.`);
  }

  const defaultBranch = data.default_branch?.trim();
  if (!defaultBranch) {
    throw new Error(
      `Could not determine default branch for ${owner}/${repo}.`,
    );
  }

  return {
    defaultBranch,
    fullName: data.full_name?.trim() || `${owner}/${repo}`,
  };
}

async function fetchBranchHeadSha(
  owner: string,
  repo: string,
  branch: string,
): Promise<string> {
  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`,
    {
      headers: {
        ...GITHUB_HEADERS,
        Accept: "application/vnd.github.sha",
      },
      cache: "no-store",
    },
  );

  if (!res.ok) {
    throw new Error(
      `Failed to resolve HEAD commit for ${owner}/${repo}@${branch} (HTTP ${res.status}).`,
    );
  }

  const sha = (await res.text()).trim();
  if (!/^[0-9a-f]{40}$/i.test(sha)) {
    throw new Error(
      `Unexpected commit SHA returned for ${owner}/${repo}@${branch}.`,
    );
  }

  return sha;
}

/**
 * Fetches a public GitHub repository as a tarball archive pinned to its HEAD commit SHA
 * and extracts it into a temporary directory. No GitHub token is requested or stored.
 */
export async function fetchGitHubArchive(
  repoUrl: string,
): Promise<FetchedRepository> {
  const normalized = normalizeGitHubRepoUrl(repoUrl);
  const { defaultBranch, fullName } = await fetchRepoMetadata(
    normalized.owner,
    normalized.repo,
  );
  const commitSha = await fetchBranchHeadSha(
    normalized.owner,
    normalized.repo,
    defaultBranch,
  );

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cartograph-"));
  const archivePath = path.join(tempDir, "archive.tar.gz");
  const repoDir = path.join(tempDir, "repo");

  const cleanup = async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  };

  try {
    await fs.mkdir(repoDir, { recursive: true });

    const tarballUrl = `https://api.github.com/repos/${normalized.owner}/${normalized.repo}/tarball/${commitSha}`;
    const res = await fetch(tarballUrl, {
      headers: {
        "User-Agent": "Cartograph-App",
        Accept: "application/vnd.github+json",
      },
      redirect: "follow",
      cache: "no-store",
    });

    if (!res.ok || !res.body) {
      throw new Error(
        `Failed to download archive for ${fullName}@${commitSha.slice(0, 7)} (HTTP ${res.status}).`,
      );
    }

    const contentLengthHeader = res.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_ARCHIVE_BYTES) {
        throw new Error(
          `Repository archive exceeds the ${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024))} MB download limit.`,
        );
      }
    }

    let downloadedBytes = 0;
    const downloadLimiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        downloadedBytes += chunk.length;
        if (downloadedBytes > MAX_ARCHIVE_BYTES) {
          callback(
            new Error(
              `Repository archive exceeds the ${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024))} MB download limit.`,
            ),
          );
          return;
        }
        callback(null, chunk);
      },
    });

    const fileHandle = await fs.open(archivePath, "w");
    try {
      const nodeStream = Readable.fromWeb(
        res.body as unknown as WebReadableStream<Uint8Array>,
      );
      await pipeline(nodeStream, downloadLimiter, fileHandle.createWriteStream());
    } finally {
      await fileHandle.close();
    }

    // Extract regular files and directories only; skipping symlinks avoids
    // Windows privilege errors and keeps the extracted tree self-contained.
    let extractedBytes = 0;
    await tar.x({
      file: archivePath,
      cwd: repoDir,
      strip: 1,
      preservePaths: false,
      strict: true,
      onReadEntry: (entry) => {
        if (entry.type === "File") {
          extractedBytes += entry.size;
          if (extractedBytes > MAX_EXTRACTED_BYTES) {
            throw new Error(
              `Extracted repository exceeds the ${Math.round(MAX_EXTRACTED_BYTES / (1024 * 1024))} MB size limit.`,
            );
          }
        }
      },
      filter: (_entryPath, entry) => {
        if ("type" in entry) {
          return entry.type === "File" || entry.type === "Directory";
        }
        return true;
      },
    });

    await fs.rm(archivePath, { force: true });

    return {
      owner: normalized.owner,
      repo: normalized.repo,
      canonicalUrl: normalized.canonicalUrl,
      fullName,
      defaultBranch,
      commitSha,
      repoDir,
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
