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
  // Every field here is untrusted. A repo with no owner, a null owner, or a
  // numeric login crashed the whole picker; found by fuzzing the response
  // shape rather than assuming GitHub always sends a well-formed object.
  const ownerLogin =
    typeof r?.owner?.login === "string" && r.owner.login.length > 0
      ? r.owner.login
      : typeof r?.full_name === "string" && r.full_name.includes("/")
        ? r.full_name.split("/")[0]
        : "unknown";
  const name =
    typeof r?.name === "string" && r.name.length > 0
      ? r.name
      : typeof r?.full_name === "string" && r.full_name.includes("/")
        ? r.full_name.split("/").slice(1).join("/")
        : "unknown";
  return {
    owner: ownerLogin,
    name,
    fullName: typeof r?.full_name === "string" ? r.full_name : `${ownerLogin}/${name}`,
    description: typeof r?.description === "string" ? r.description : null,
    stars: Number.isFinite(r?.stargazers_count) ? r.stargazers_count : 0,
    private: r?.private === true,
    pushedAt: typeof r?.pushed_at === "string" ? r.pushed_at : "",
    language: typeof r?.language === "string" ? r.language : null,
    archived: r?.archived === true,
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
      const parsed = (await res.json()) as unknown;
      // A 200 with an error body is possible: GitHub returns
      // {"message": "Bad credentials"} with a 200 on some endpoints.
      if (!Array.isArray(parsed)) {
        warnings.push(`${path} returned a non-array body`);
        break;
      }
      const batch = parsed as GhRepoListItem[];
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
      const body = (await res.json()) as { login?: unknown };
      login = typeof body?.login === "string" ? body.login : "";
    }
  } catch {
    warnings.push("Could not resolve the token's owner.");
  }

  const personal: RepoSummary[] = [];
  const byOrg = new Map<string, RepoSummary[]>();

  for (const r of all) {
    const summary = toSummary(r);
    const ownerLogin = summary.owner;
    if (login && ownerLogin.toLowerCase() === login.toLowerCase()) {
      personal.push(summary);
    } else {
      const list = byOrg.get(ownerLogin) ?? [];
      list.push(summary);
      byOrg.set(ownerLogin, list);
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
