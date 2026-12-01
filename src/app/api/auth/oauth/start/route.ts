import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  OAUTH_RETURN_COOKIE,
  OAUTH_STATE_COOKIE,
  callbackUrl,
  getOAuthConfig,
  randomState,
} from "@/lib/github/oauth";

/**
 * Begin the OAuth flow.
 *
 * Sets a state cookie for CSRF protection and a return cookie so the visitor
 * lands back on the repository they were reading, then redirects to GitHub's
 * consent screen.
 */
export async function GET(request: Request) {
  const config = getOAuthConfig();

  if (!config) {
    return NextResponse.redirect(
      new URL("/?auth=unconfigured", new URL(request.url).origin),
    );
  }

  const url = new URL(request.url);
  const returnTo = url.searchParams.get("return") ?? "/";
  const state = randomState();

  const store = await cookies();
  // Short-lived: the visitor has a few minutes to complete consent.
  store.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 10,
  });
  store.set(OAUTH_RETURN_COOKIE, returnTo, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 10,
  });

  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", config.clientId);
  authorize.searchParams.set("redirect_uri", callbackUrl(request));
  authorize.searchParams.set("scope", "read:user read:org");
  authorize.searchParams.set("state", state);
  // Allow the visitor to pick which account, rather than silently reusing one.
  authorize.searchParams.set("allow_signup", "true");

  return NextResponse.redirect(authorize.toString());
}
