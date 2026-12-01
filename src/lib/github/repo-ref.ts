/**
 * Repository reference parsing.
 *
 * Kept in its own module with no server-only imports, because both client
 * components (the picker) and server code (routes, pages) need it. Importing
 * it from `auth.ts` would drag `next/headers` into the client bundle.
 */

export interface RepoRef {
  owner: string;
  repo: string;
}

/**
 * Parse a repository reference into owner and name.
 *
 * Accepts `owner/repo`, a full GitHub URL, or a URL with a trailing path
 * (which is common when someone copies a link to a file).
 *
 * Returns null for anything that is not a plausible repository reference,
 * including path traversal attempts.
 */
export function parseRepoRef(input: string): RepoRef | null {
  if (!input) return null;

  const cleaned = input
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");

  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length < 2) return null;

  const [owner, repo] = parts;

  // GitHub owner and repo names: alphanumerics, hyphens, underscores, dots.
  const nameRe = /^[A-Za-z0-9._-]+$/;
  if (!nameRe.test(owner) || !nameRe.test(repo)) return null;

  // A dot-only segment (".", "..") is a path traversal attempt, not a name.
  if (/^\.+$/.test(owner) || /^\.+$/.test(repo)) return null;

  // GitHub caps owner at 39 characters and repo at 100.
  if (owner.length > 39 || repo.length > 100) return null;

  return { owner, repo };
}

/** Build the canonical path for a repository. */
export function repoPath(owner: string, repo: string): string {
  return `/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}
