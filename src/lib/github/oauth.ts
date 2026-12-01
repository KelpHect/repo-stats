/**
 * GitHub OAuth.
 *
 * Two authentication paths coexist, and they solve different problems:
 *
 *   OAuth   — the visitor signs in with GitHub. Best experience: one click,
 *             no token to paste, scopes chosen at consent time. Requires the
 *             deployment to hold a client id and secret.
 *   Token   — the visitor pastes a personal access token. Works with no
 *             deployment configuration at all, which is why it stays.
 *
 * OAuth is used when GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET are
 * both set. Otherwise the token field is the only path, and the UI says so.
 *
 * Scopes requested: `read:user` and `read:org`. Deliberately NOT `repo`:
 * asking for write access to private repositories to read them is a bigger
 * ask than this app needs, and a user who wants private repos can paste a
 * fine-grained token scoped to exactly what they choose.
 */

export const OAUTH_STATE_COOKIE = "gh_oauth_state";
export const OAUTH_RETURN_COOKIE = "gh_oauth_return";

export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
}

/**
 * Read OAuth configuration from the environment.
 *
 * Returns null when not configured, so callers can fall back to the token
 * path rather than failing.
 */
export function getOAuthConfig(): OAuthConfig | null {
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function isOAuthEnabled(): boolean {
  return getOAuthConfig() !== null;
}

/**
 * Build the callback URL.
 *
 * On Vercel the deployment URL is known from the environment. Locally it is
 * localhost. Getting this wrong is the most common OAuth failure, so it is
 * derived explicitly rather than assumed.
 */
export function callbackUrl(request: Request): string {
  const configured = process.env.GITHUB_OAUTH_REDIRECT_URL?.trim();
  if (configured) return configured;

  const url = new URL(request.url);
  // Vercel sets x-forwarded-host and x-forwarded-proto on proxied requests.
  const host = request.headers.get("x-forwarded-host") ?? url.host;
  const proto =
    request.headers.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}/api/auth/oauth/callback`;
}

/** Cryptographically random state value, to prevent CSRF on the callback. */
export function randomState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
}

/**
 * Exchange an authorization code for an access token, then read the user.
 *
 * Returns null on any failure so the caller can redirect to a real error
 * state rather than throwing a 500.
 */
export async function exchangeCode(
  code: string,
  config: OAuthConfig,
  redirectUri: string,
): Promise<{ token: string; user: GitHubUser } | null> {
  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "repo-instrument",
      },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      cache: "no-store",
    });

    if (!tokenRes.ok) return null;

    const tokenBody = (await tokenRes.json()) as {
      access_token?: string;
      error?: string;
    };

    if (!tokenBody.access_token) return null;

    const userRes = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${tokenBody.access_token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "repo-instrument",
      },
      cache: "no-store",
    });

    if (!userRes.ok) return null;

    const user = (await userRes.json()) as {
      login: string;
      name: string | null;
      avatar_url: string;
    };

    return {
      token: tokenBody.access_token,
      user: {
        login: user.login,
        name: user.name,
        avatarUrl: user.avatar_url,
      },
    };
  } catch {
    return null;
  }
}
