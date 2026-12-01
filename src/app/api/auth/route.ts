import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { TOKEN_COOKIE, verifyToken } from "@/lib/github/auth";

/**
 * Connect a GitHub token.
 *
 * The token is verified against GitHub before it is stored, so an invalid
 * token fails here rather than producing a confusing error later. It is
 * written to an httpOnly, sameSite=lax cookie: never in localStorage, never
 * in a URL, never in the client bundle.
 */
export async function POST(request: Request) {
  let token: string | undefined;

  try {
    const body = (await request.json()) as { token?: string };
    token = body.token?.trim();
  } catch {
    return NextResponse.json({ error: "Send a JSON body with a token." }, { status: 400 });
  }

  if (!token) {
    return NextResponse.json({ error: "A token is required." }, { status: 400 });
  }

  // Basic shape check before spending a request on it.
  if (token.length < 20 || /\s/.test(token)) {
    return NextResponse.json(
      { error: "That does not look like a GitHub token." },
      { status: 400 },
    );
  }

  const identity = await verifyToken(token);
  if (!identity) {
    return NextResponse.json(
      { error: "GitHub rejected that token. Check it has not expired and has repo read access." },
      { status: 401 },
    );
  }

  const store = await cookies();
  store.set(TOKEN_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // 30 days. The token itself may expire sooner; GitHub will then reject it
    // and the UI will ask for a new one.
    maxAge: 60 * 60 * 24 * 30,
  });

  return NextResponse.json({
    ok: true,
    login: identity.login,
    name: identity.name,
    avatarUrl: identity.avatarUrl,
    scopes: identity.scopes,
    orgs: identity.orgs,
  });
}

/** Disconnect: clear the cookie. */
export async function DELETE() {
  const store = await cookies();
  store.delete(TOKEN_COOKIE);
  return NextResponse.json({ ok: true });
}
