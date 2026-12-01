/**
 * Fetch per-commit file lists with bounded concurrency.
 *
 * Kept out of the engine so the engine stays pure. The caller supplies the
 * fetch primitive, which means this works against the app's ghFetch, against
 * a Gitea/Forgejo API, or against a test double.
 */

export interface RawFileChange {
  filename: string;
  additions: number;
  deletions: number;
  status?: string;
}

export interface CommitFiles {
  sha: string;
  subject: string;
  score: number;
  files: RawFileChange[];
}

interface FetchOptions {
  /** Parallel requests. 8 keeps well inside GitHub's secondary rate limits. */
  concurrency?: number;
  /** Called after each commit resolves, for progress reporting. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * Resolve file lists for a set of already-scored commits.
 *
 * A commit that fails to resolve is skipped rather than failing the whole
 * analysis: one unreadable commit should not blank the report.
 */
export async function fetchCommitFiles(
  commits: { sha: string; subject: string; score: number }[],
  getCommit: (sha: string) => Promise<{ files?: RawFileChange[] } | null>,
  options: FetchOptions = {},
): Promise<{ commits: CommitFiles[]; failed: number }> {
  const concurrency = Math.max(1, options.concurrency ?? 8);
  const out: CommitFiles[] = [];
  let failed = 0;
  let done = 0;

  let cursor = 0;
  async function worker() {
    while (cursor < commits.length) {
      const i = cursor++;
      const c = commits[i];
      try {
        const detail = await getCommit(c.sha);
        if (!detail) { failed++; continue; }
        out.push({
          sha: c.sha,
          subject: c.subject,
          score: c.score,
          files: detail.files ?? [],
        });
      } catch {
        failed++;
      } finally {
        done++;
        options.onProgress?.(done, commits.length);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, commits.length) }, worker));
  return { commits: out, failed };
}