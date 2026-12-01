import { NextResponse } from "next/server";

/**
 * Manifest flow completion.
 *
 * GitHub redirects here with a one-time `code` after the user approves the
 * app. Exchanging it returns the app's id, client id, client secret and
 * private key — everything needed for OAuth.
 *
 * The credentials are shown once, with copy-ready environment variables,
 * because this deployment cannot write its own environment. That is the
 * honest boundary: the app can obtain the credentials but only the operator
 * can install them.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const origin = url.origin;

  if (!code) {
    return NextResponse.redirect(new URL("/?setup=denied", origin));
  }

  let payload: {
    id?: number;
    slug?: string;
    client_id?: string;
    client_secret?: string;
    pem?: string;
    html_url?: string;
  };

  try {
    const res = await fetch(
      `https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "repo-instrument",
        },
        cache: "no-store",
      },
    );

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return renderError(
        origin,
        `GitHub returned ${res.status}. The code may have expired — manifest codes are single-use and short-lived.`,
        body.slice(0, 300),
      );
    }

    payload = await res.json();
  } catch (e) {
    return renderError(origin, "Could not reach GitHub to convert the manifest.", (e as Error).message);
  }

  if (!payload.client_id || !payload.client_secret) {
    return renderError(origin, "GitHub did not return OAuth credentials.", JSON.stringify(payload).slice(0, 300));
  }

  const envBlock = [
    `GITHUB_OAUTH_CLIENT_ID=${payload.client_id}`,
    `GITHUB_OAUTH_CLIENT_SECRET=${payload.client_secret}`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>GitHub sign-in created</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root { color-scheme: light; }
  body { margin:0; min-height:100vh; display:grid; place-items:center;
         background:#e9ece3; color:#141a16;
         font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 62ch; padding: 2rem; }
  h1 { font-size:1.25rem; margin:0 0 .4rem; letter-spacing:-.01em; }
  p { font-size:.875rem; line-height:1.6; color:#566058; margin:0 0 1rem; }
  pre { font-family: ui-monospace,"SF Mono",Menlo,monospace; font-size:.8125rem;
        background:#f2f4ec; border:1px solid #c7cebf; padding:.85rem; overflow-x:auto;
        margin:0 0 1rem; line-height:1.6; }
  .warn { border-left:2px solid #b26a12; padding-left:.75rem; color:#8a4f0a; }
  ol { font-size:.875rem; line-height:1.7; color:#566058; padding-left:1.2rem; margin:0 0 1rem; }
  code { font-family: ui-monospace,"SF Mono",Menlo,monospace; font-size:.8125rem; }
  a { color:#1b5e45; }
</style>
</head>
<body>
<main>
  <h1>GitHub App created</h1>
  <p>
    <strong>${escapeHtml(payload.slug ?? "Repository Instrument")}</strong> is now
    owned by your account. Add these two variables to your deployment, then
    redeploy:
  </p>
  <pre id="env">${escapeHtml(envBlock)}</pre>
  <p class="warn">
    This is the only time the client secret is shown. Copy it now. If you lose
    it, generate a new one in the app's settings on GitHub.
  </p>
  <p>On Vercel:</p>
  <ol>
    <li>Project → Settings → Environment Variables</li>
    <li>Add both variables for Production, Preview and Development</li>
    <li>Redeploy</li>
  </ol>
  <p>
    Then <a href="${origin}/?setup=complete">return to the app</a> and sign in
    with GitHub. Until then the token field still works.
  </p>
  <p style="font-size:.75rem;color:#626c61">
    App settings: <a href="${escapeHtml(payload.html_url ?? "https://github.com/settings/apps")}">github.com/settings/apps</a>
  </p>
</main>
</body>
</html>`;

  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // The secret is in this page. Never let anything cache it.
      "Cache-Control": "no-store, max-age=0",
    },
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderError(origin: string, message: string, detail: string) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Setup failed</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#e9ece3;color:#141a16;
font-family:ui-sans-serif,system-ui,sans-serif}main{max-width:56ch;padding:2rem}
h1{font-size:1.15rem;margin:0 0 .5rem}p{font-size:.875rem;line-height:1.6;color:#566058}
pre{font-family:ui-monospace,Menlo,monospace;font-size:.75rem;background:#f2f4ec;border:1px solid #c7cebf;
padding:.75rem;overflow-x:auto}a{color:#1b5e45}</style></head>
<body><main>
<h1>Setup failed</h1>
<p>${escapeHtml(message)}</p>
<pre>${escapeHtml(detail)}</pre>
<p><a href="${origin}/api/auth/oauth/manifest">Try again</a> · <a href="${origin}/">Back to the app</a></p>
</main></body></html>`;
  return new NextResponse(html, {
    status: 400,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
