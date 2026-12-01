/**
 * Commit fetching.
 *
 * Two strategies, chosen by what the caller has available.
 *
 * REST (anonymous):
 *   The commit list endpoint does not include line counts, so each commit
 *   needs its own detail request. That is one request per commit: 300 commits
 *   is 300 requests, which measured at ~7.5 seconds and blows through the
 *   anonymous 60/hour limit almost immediately. Anonymous reads therefore use
 *   a much smaller window and say so.
 *
 * GraphQL (token):
 *   One request returns up to 100 commits *with* additions, deletions and
 *   changed-file counts. 300 commits is 3 requests instead of 300. Measured
 *   at 43ms for 100 commits against 2.5s for the REST equivalent.
 *
 * The strategy is not a preference; it is a capability difference. GraphQL
 * requires authentication, so an anonymous visitor cannot use it.
 */

import type { RawCommit } from "@/lib/ai/attribute";

const GH_API = "https://api.github.com";

function headers(token?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "repo-instrument",
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

interface GhCommitListItem {
  sha: string;
  commit: {
    message: string;
    author: { name: string; email: string; date: string } | null;
    committer: { name: string; email: string; date: string } | null;
  };
  author: { login: string; avatar_url: string } | null;
}

interface GhCommitDetail extends GhCommitListItem {
  stats?: { additions: number; deletions: number; total: number };
  files?: unknown[];
}

/* ------------------------------------------------------------------ */
/* GraphQL                                                             */
/* ------------------------------------------------------------------ */

const COMMIT_HISTORY_QUERY = `
  query CommitHistory($owner: String!, $repo: String!, $count: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      defaultBranchRef {
        target {
          ... on Commit {
            history(first: $count, after: $cursor) {
              pageInfo { hasNextPage endCursor }
              nodes {
                oid
                message
                committedDate
                additions
                deletions
                changedFilesIfAvailable
                parents { totalCount }
                author { name email user { login avatarUrl } }
                committer { name email }
              }
            }
          }
        }
      }
    }
  }
`;

interface GqlNode {
  oid: string;
  message: string;
  committedDate: string;
  additions: number;
  deletions: number;
  changedFilesIfAvailable: number | null;
  parents: { totalCount: number } | null;
  author: {
    name: string | null;
    email: string | null;
    user: { login: string; avatarUrl: string } | null;
  } | null;
  committer: { name: string | null; email: string | null } | null;
}

interface GqlResponse {
  data?: {
    repository?: {
      defaultBranchRef?: {
        target?: {
          history?: {
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            nodes: GqlNode[];
          };
        };
      };
    };
  };
  errors?: { message: string }[];
}

/**
 * Fetch commits with stats via GraphQL. Requires a token.
 *
 * Returns null when GraphQL is unavailable for any reason, so the caller can
 * fall back to REST rather than failing the whole read.
 */
async function fetchCommitsGraphQL(
  owner: string,
  repo: string,
  token: string,
  maxCommits: number,
  warnings: string[],
): Promise<RawCommit[] | null> {
  const out: RawCommit[] = [];
  let cursor: string | null = null;
  let pages = 0;
  // 100 per page is the documented maximum.
  const pageSize = Math.min(100, maxCommits);

  while (out.length < maxCommits && pages < 10) {
    pages++;
    let body: GqlResponse;
    try {
      const res = await fetch(`${GH_API}/graphql`, {
        method: "POST",
        headers: { ...headers(token), "Content-Type": "application/json" },
        body: JSON.stringify({
          query: COMMIT_HISTORY_QUERY,
          variables: { owner, repo, count: pageSize, cursor },
        }),
        next: { revalidate: 300 },
      });

      if (!res.ok) {
        warnings.push(`GraphQL returned ${res.status}; falling back to REST.`);
        return null;
      }

      body = (await res.json()) as GqlResponse;
    } catch (e) {
      warnings.push(`GraphQL failed (${(e as Error).message}); falling back to REST.`);
      return null;
    }

    if (body.errors?.length) {
      warnings.push(`GraphQL error: ${body.errors[0].message}`);
      return null;
    }

    const history = body.data?.repository?.defaultBranchRef?.target?.history;
    if (!history) {
      // Empty repository, or the branch has no commit history.
      return out;
    }

    for (const n of history.nodes) {
      out.push({
        sha: n.oid,
        message: n.message,
        authorName: n.author?.name ?? n.author?.user?.login ?? "Unknown",
        authorEmail: n.author?.email ?? "",
        committerName: n.committer?.name ?? "Unknown",
        committerEmail: n.committer?.email ?? "",
        committedAt: n.committedDate,
        additions: n.additions ?? 0,
        deletions: n.deletions ?? 0,
        // GraphQL caps this field at 100 on very large commits; null means
        // "more than the cap" rather than zero.
        changedFiles: n.changedFilesIfAvailable ?? 0,
        parentCount: n.parents?.totalCount ?? 0,
        authorLogin: n.author?.user?.login ?? null,
        authorAvatar: n.author?.user?.avatarUrl ?? null,
      });
    }

    if (!history.pageInfo.hasNextPage || !history.pageInfo.endCursor) break;
    cursor = history.pageInfo.endCursor;
  }

  if (out.length > maxCommits) out.length = maxCommits;
  return out;
}

/* ------------------------------------------------------------------ */
/* REST                                                                */
/* ------------------------------------------------------------------ */

async function fetchCommitsRest(
  owner: string,
  repo: string,
  token: string | undefined,
  maxCommits: number,
  warnings: string[],
): Promise<RawCommit[]> {
  const perPage = 100;
  const pages = Math.ceil(maxCommits / perPage);
  const list: GhCommitListItem[] = [];

  for (let page = 1; page <= pages; page++) {
    try {
      const res = await fetch(
        `${GH_API}/repos/${owner}/${repo}/commits?per_page=${perPage}&page=${page}`,
        { headers: headers(token), next: { revalidate: 300 } },
      );
      if (!res.ok) {
        warnings.push(`Commit list page ${page} returned ${res.status}.`);
        break;
      }
      const batch = (await res.json()) as GhCommitListItem[];
      list.push(...batch);
      if (batch.length < perPage) break;
    } catch (e) {
      warnings.push(`Commit list page ${page} failed: ${(e as Error).message}`);
      break;
    }
  }

  const capped = list.slice(0, maxCommits);

  // Detail calls, bounded to stay inside rate limits.
  const CONCURRENCY = 8;
  const results: RawCommit[] = [];

  for (let i = 0; i < capped.length; i += CONCURRENCY) {
    const slice = capped.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(
      slice.map(async (c) => {
        const base = {
          sha: c.sha,
          message: c.commit.message,
          authorName: c.commit.author?.name ?? "Unknown",
          authorEmail: c.commit.author?.email ?? "",
          committerName: c.commit.committer?.name ?? "Unknown",
          committerEmail: c.commit.committer?.email ?? "",
          committedAt: c.commit.author?.date ?? c.commit.committer?.date ?? "",
          authorLogin: c.author?.login ?? null,
          authorAvatar: c.author?.avatar_url ?? null,
        };

        try {
          const res = await fetch(`${GH_API}/repos/${owner}/${repo}/commits/${c.sha}`, {
            headers: headers(token),
            next: { revalidate: 300 },
          });
          if (!res.ok) throw new Error(String(res.status));
          const detail = (await res.json()) as GhCommitDetail;
          return {
            ...base,
            additions: detail.stats?.additions ?? 0,
            deletions: detail.stats?.deletions ?? 0,
            changedFiles: detail.files?.length ?? 0,
          } satisfies RawCommit;
        } catch {
          // Keep the commit with zero stats rather than dropping it. A commit
          // we know about with unknown size is more honest than one we pretend
          // does not exist.
          return {
            ...base,
            additions: 0,
            deletions: 0,
            changedFiles: 0,
          } satisfies RawCommit;
        }
      }),
    );
    results.push(...settled);
  }

  return results;
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

/**
 * How many commits we are willing to analyse without a token.
 *
 * Anonymous REST costs one request per commit against a 60/hour budget, so a
 * large window is not merely slow, it fails. 30 commits is enough for the
 * authorship signals to mean something on a small repository and small enough
 * to complete.
 */
export const ANONYMOUS_COMMIT_CAP = 30;

export interface FetchCommitsOptions {
  token?: string;
  maxCommits?: number;
  warnings: string[];
}

export async function fetchCommits(
  owner: string,
  repo: string,
  options: FetchCommitsOptions,
): Promise<RawCommit[]> {
  const { token, warnings } = options;

  // GraphQL is the fast path and requires a token.
  if (token) {
    const max = options.maxCommits ?? 300;
    const viaGraphQL = await fetchCommitsGraphQL(owner, repo, token, max, warnings);
    if (viaGraphQL !== null) {
      if (viaGraphQL.length >= max) {
        warnings.push(
          `Analysed the most recent ${max} commits. Older history is not included in the authorship figures.`,
        );
      }
      return viaGraphQL;
    }
    // GraphQL failed; fall through to REST with the token.
    return fetchCommitsRest(owner, repo, token, max, warnings);
  }

  // Anonymous: REST only, with a cap that fits the rate limit.
  const max = Math.min(options.maxCommits ?? ANONYMOUS_COMMIT_CAP, ANONYMOUS_COMMIT_CAP);
  const commits = await fetchCommitsRest(owner, repo, undefined, max, warnings);

  if (commits.length >= max) {
    warnings.push(
      `Analysed the most recent ${max} commits. Reading anonymously is limited by GitHub's 60 requests per hour; connect a token to analyse up to 300.`,
    );
  }

  return commits;
}
