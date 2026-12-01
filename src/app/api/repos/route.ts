import { NextResponse } from "next/server";
import { resolveAuth } from "@/lib/github/auth";
import { listAccessibleRepos } from "@/lib/github/discover";

/**
 * List repositories the current token can read, grouped for the picker.
 */
export async function GET() {
  const auth = await resolveAuth();

  if (!auth.token) {
    return NextResponse.json(
      {
        error: "No token connected.",
        hint: "Connect a GitHub token to browse your repositories and organisations.",
      },
      { status: 401 },
    );
  }

  try {
    const listing = await listAccessibleRepos(auth.token);
    return NextResponse.json(listing);
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error).message },
      { status: 502 },
    );
  }
}
