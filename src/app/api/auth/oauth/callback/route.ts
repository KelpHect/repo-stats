import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  OAUTH_RETURN_COOKIE,
  OAUTH_STATE_COOKIE,
  callbackUrl,
  exchangeCode,
  getOAuthConfig,
} from "@/lib/github/oauth";
import { TOKEN_COOKIE } from "@/lib/github/auth";

/**
 * OAuth callback.
 *
 * Verifies the state parameter against the cookie, exchanges the code for a
 * token, and stores the token in the same httpOnly cookie the manual token
 * path uses. Downstream code does not need to know which path was taken.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  // The visitor declined consent, or GitHub rejected the request.
  if (error || !code) {
    return NextResponse.redirect(new URL("/?auth=denied", origin));
  }

  const config = getOAuthConfig();
  if (!config) {
    return NextResponse.redirect(new URL("/?auth=unconfigured", origin));
  }

  const store = await cookies();
  const expectedState = store.get(OAUTH_STATE_COOKIE)?.value;
  const returnTo = store.get(OAUTH_RETURN_COOKIE)?.value ?? "/";

  // CSRF check. A missing or mismatched state means the callback did not
  // originate from a flow this browser started.
  if (!state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(new URL("/?auth=state", origin));
  }

  const result = await exchangeCode(code, config, callbackUrl(request));

  if (!result) {
    return NextResponse.redirect(new URL("/?auth=failed", origin));
  }

  store.set(TOKEN_COOKIE, result.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });

  // One-shot values, cleared now that they have been used.
  store.delete(OAUTH_STATE_COOKIE);
  store.delete(OAUTH_RETURN_COOKIE);

  // Only allow same-origin relative paths, so a crafted `return` cannot turn
  // this into an open redirect.
  const safeReturn = returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/";

  return NextResponse.redirect(new URL(safeReturn, origin));
}
