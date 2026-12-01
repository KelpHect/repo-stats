/**
 * Repository discovery.
 *
 * Lists repositories a token can actually read: the signed-in user's own
 * repositories, and the repositories of any organisation the token has
 * access to. This is what makes the app usable for a personal profile or an
 * org without typing a name each time.
 */

export interface RepoSummary {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  stars: number;
  private: boolean;
  pushedAt: string;
  language: string | null;
  archived: boolean;
}

export interface RepoListing {
  /** Repositories owned by the signed-in user. */
  personal: RepoSummary[];
  /** Repositories grouped by organisation. */
  orgs: { login: string; repos: RepoSummary[] }[];
  /** True when the token could not list orgs (fine-grained PATs often can't). */
  orgsUnavailable: boolean;
}

interface GhRepoListItem {
  name: string;
  full_name: string;
  owner: { login: string };
  description: string | null;
  stargazers_count: number;
  private: boolean;
  pushed_at: string;
  language: string | null;
  archived: boolean;
}

function ghHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "repo-instrument",
  };
}

function toSummary(r: GhRepoListItem): RepoSummary {
  return {
    owner: r.owner.login,
    name: r.name,
    fullName: r.full_name,
    description: r.description,
    stars: r.stargazers_count,
    private: r.private,
    pushedAt: r.pushed_at,
    language: r.language,
    archived: r.archived,
  };
}

async function listRepos(
  path: string,
  token: string,
  warnings: string[],
): Promise<GhRepoListItem[]> {
  const out: GhRepoListItem[] = [];
  // Two pages is enough for a picker; more would be slow and the search field
  // covers the long tail.
  for (let page = 1; page <= 2; page++) {
    try {
      const res = await fetch(
        `https://api.github.com${path}?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`,
        { headers: ghHeaders(token), cache: "no-store" },
      );
      if (!res.ok) {
        warnings.push(`${path} returned ${res.status}`);
        break;
      }
      const batch = (await res.json()) as GhRepoListItem[];
      out.push(...batch);
      if (batch.length < 100) break;
    } catch (e) {
      warnings.push(`${path} failed: ${(e as Error).message}`);
      break;
    }
  }
  return out;
}

/**
 * List every repository the token can read, grouped for the picker.
 */
export async function listAccessibleRepos(token: string): Promise<RepoListing> {
  const warnings: string[] = [];

  // The authenticated user's own repositories, including org membership.
  const all = await listRepos("/user/repos", token, warnings);

  // Resolve the login so we can separate personal from org-owned.
  let login = "";
  try {
    const res = await fetch("https://api.github.com/user", {
      headers: ghHeaders(token),
      cache: "no-store",
    });
    if (res.ok) {
      login = ((await res.json()) as { login: string }).login;
    }
  } catch {
    warnings.push("Could not resolve the token's owner.");
  }

  const personal: RepoSummary[] = [];
  const byOrg = new Map<string, RepoSummary[]>();

  for (const r of all) {
    const summary = toSummary(r);
    if (login && r.owner.login.toLowerCase() === login.toLowerCase()) {
      personal.push(summary);
    } else {
      const list = byOrg.get(r.owner.login) ?? [];
      list.push(summary);
      byOrg.set(r.owner.login, list);
    }
  }

  return {
    personal,
    orgs: Array.from(byOrg.entries())
      .map(([orgLogin, repos]) => ({ login: orgLogin, repos }))
      .sort((a, b) => a.login.localeCompare(b.login)),
    orgsUnavailable: login === "",
  };
}
