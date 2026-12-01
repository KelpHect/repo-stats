import { NextResponse } from "next/server";

/**
 * GitHub App manifest flow.
 *
 * GitHub has no API for creating OAuth apps. The only supported automation is
 * the App Manifest flow: POST a manifest to GitHub, the user approves it once
 * in the browser, and GitHub redirects back with a one-time code that is
 * exchanged for the app's credentials.
 *
 * This route renders a self-submitting form that starts that flow. It is only
 * reachable when the deployment has no OAuth credentials yet, so it cannot be
 * used to replace a working configuration.
 *
 * The resulting app is a GitHub App with OAuth enabled, which is strictly
 * better than a classic OAuth app: it can be installed per-organisation, and
 * its permissions are explicit rather than scope strings.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;

  // Refuse to run when credentials already exist. Re-running the manifest
  // flow would silently create a second app and orphan the first.
  if (process.env.GITHUB_OAUTH_CLIENT_ID && process.env.GITHUB_OAUTH_CLIENT_SECRET) {
    return NextResponse.redirect(new URL("/?setup=already-configured", origin));
  }

  const manifest = {
    name: "Repository Instrument",
    url: origin,
    hook_attributes: { active: false },
    redirect_url: `${origin}/api/auth/oauth/callback`,
    // Public read access is all this app needs. No write permissions at all.
    default_permissions: {
      contents: "read",
      metadata: "read",
    },
    // Members read lets the app list organisations the user belongs to.
    default_events: [],
    public: false,
    request_oauth_on_install: true,
    setup_url: `${origin}/?setup=complete`,
  };

  const action = `https://github.com/settings/apps/new?state=${encodeURIComponent(
    "manifest",
  )}`;

  // A plain HTML form. GitHub requires a real POST from the browser, so this
  // cannot be done server-side.
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Set up GitHub sign-in</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root { color-scheme: light; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: #e9ece3; color: #141a16;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  main { max-width: 46ch; padding: 2rem; }
  h1 { font-size: 1.25rem; margin: 0 0 0.5rem; letter-spacing: -0.01em; }
  p { font-size: 0.875rem; line-height: 1.6; color: #566058; margin: 0 0 1rem; }
  code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.8125rem;
         background: #f2f4ec; border: 1px solid #c7cebf; padding: 0.1rem 0.3rem; }
  button {
    font: inherit; font-size: 0.8125rem; padding: 0.55rem 1.1rem; cursor: pointer;
    background: #f2f4ec; color: #141a16; border: 1px solid #c7cebf; border-radius: 2px;
  }
  button:hover { background: #e9ece3; }
  .note { font-size: 0.75rem; color: #626c61; margin-top: 1.25rem; }
</style>
</head>
<body>
<main>
  <h1>Set up GitHub sign-in</h1>
  <p>
    This creates a GitHub App owned by your account, with read-only access to
    repository contents and metadata. No write permissions are requested.
  </p>
  <p>
    GitHub will show you the permissions before anything is created. After you
    approve, it redirects back here and the credentials are stored automatically.
  </p>
  <form id="f" method="post" action="${action}">
    <input type="hidden" name="manifest" value='${JSON.stringify(manifest).replace(/'/g, "&#39;")}'>
    <button type="submit">Continue to GitHub</button>
  </form>
  <p class="note">
    If you would rather not create an app, the token field works without any
    setup at all.
  </p>
</main>
</body>
</html>`;

  return new NextResponse(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
