/**
 * GitHub authentication.
 *
 * Three sources, in precedence order:
 *
 *  1. A token supplied for this request (from the UI's token field, held in
 *     an httpOnly cookie). This is how a visitor reads a private repository
 *     or an organisation they belong to without the deployment holding a
 *     credential for them.
 *  2. GITHUB_TOKEN from the environment. Used for public repositories and,
 *     if the operator sets it, for a specific org's private repositories.
 *  3. No token: public repositories only, subject to the anonymous rate
 *     limit (60 requests/hour, which is not enough for a full read).
 *
 * Token scopes that matter:
 *   - public_repo / repo        read repository contents and metadata
 *   - read:org                  list an organisation's repositories
 *   - read:user                 read the signed-in user's profile
 *
 * A fine-grained PAT needs "Contents: read" and "Metadata: read" on the
 * repositories it should see.
 */

import { cookies } from "next/headers";

export const TOKEN_COOKIE = "gh_token";

export type TokenSource = "request" | "environment" | "none";

export interface AuthContext {
  token: string | undefined;
  source: TokenSource;
  /** Login of the token's owner, when it could be resolved. */
  login?: string;
  /** Scopes GitHub reported for the token. */
  scopes?: string[];
}

/**
 * Resolve the token for the current request.
 *
 * The cookie is httpOnly and set by the server, so the token is never in the
 * client bundle or in a URL.
 */
export async function resolveAuth(): Promise<AuthContext> {
  const store = await cookies();
  const fromCookie = store.get(TOKEN_COOKIE)?.value?.trim();

  if (fromCookie) {
    return { token: fromCookie, source: "request" };
  }

  const fromEnv = process.env.GITHUB_TOKEN?.trim();
  if (fromEnv) {
    return { token: fromEnv, source: "environment" };
  }

  return { token: undefined, source: "none" };
}

export interface TokenIdentity {
  login: string;
  name: string | null;
  avatarUrl: string;
  scopes: string[];
  /** Organisations the token can see. */
  orgs: { login: string; avatarUrl: string }[];
}

/**
 * Verify a token and read the identity behind it.
 *
 * Returns null when the token is invalid, so the caller can show a real
 * error rather than a generic failure.
 */
export async function verifyToken(token: string): Promise<TokenIdentity | null> {
  try {
    const res = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "repo-instrument",
      },
      cache: "no-store",
    });

    if (!res.ok) return null;

    const scopesHeader = res.headers.get("x-oauth-scopes") ?? "";
    const scopes = scopesHeader
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const user = (await res.json()) as {
      login: string;
      name: string | null;
      avatar_url: string;
    };

    // Organisations are best-effort: a fine-grained token may not be allowed
    // to list them, and that is not a reason to reject the token.
    let orgs: { login: string; avatarUrl: string }[] = [];
    try {
      const orgRes = await fetch("https://api.github.com/user/orgs?per_page=100", {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "repo-instrument",
        },
        cache: "no-store",
      });
      if (orgRes.ok) {
        const raw = (await orgRes.json()) as {
          login: string;
          avatar_url: string;
        }[];
        orgs = raw.map((o) => ({ login: o.login, avatarUrl: o.avatar_url }));
      }
    } catch {
      // Ignored on purpose: org listing is optional context.
    }

    return {
      login: user.login,
      name: user.name,
      avatarUrl: user.avatar_url,
      scopes,
      orgs,
    };
  } catch {
    return null;
  }
}

/**
 * Repository reference parsing lives in `repo-ref.ts`, which has no
 * server-only imports so client components can use it too. Re-exported here
 * for callers that already import from this module.
 */
export { parseRepoRef, repoPath } from "./repo-ref";
export type { RepoRef } from "./repo-ref";
