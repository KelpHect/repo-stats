"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import type { RepoListing, RepoSummary } from "@/lib/github/discover";
import { formatCompact } from "@/lib/format";

interface TokenIdentity {
  login: string;
  name: string | null;
  avatarUrl: string;
  scopes: string[];
  orgs: { login: string; avatarUrl: string }[];
}

interface ConnectPanelProps {
  /** Identity already resolved server-side, if a token is connected. */
  initialIdentity: TokenIdentity | null;
  currentRepo: string;
  /** True when the deployment has OAuth credentials configured. */
  oauthEnabled?: boolean;
}

/**
 * Token connection and repository picker.
 *
 * Two states: disconnected (paste a token) and connected (browse personal and
 * organisation repositories). The token is posted to the server and stored in
 * an httpOnly cookie; it never lives in client state beyond the submit.
 */
export function ConnectPanel({
  initialIdentity,
  currentRepo,
  oauthEnabled = false,
}: ConnectPanelProps) {
  const router = useRouter();
  const [identity, setIdentity] = useState<TokenIdentity | null>(initialIdentity);
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listing, setListing] = useState<RepoListing | null>(null);
  const [filter, setFilter] = useState("");

  const loadRepos = useCallback(async () => {
    try {
      const res = await fetch("/api/repos");
      if (!res.ok) return;
      setListing((await res.json()) as RepoListing);
    } catch {
      // Non-fatal: the manual field still works.
    }
  }, []);

  // Repositories are loaded on demand when the browser is opened, rather than
  // in an effect on mount: fetching them eagerly would spend API budget on a
  // list most visitors never open.
  const [loadingRepos, setLoadingRepos] = useState(false);

  async function openBrowser() {
    const next = !open;
    setOpen(next);
    if (next && !listing && !loadingRepos) {
      setLoadingRepos(true);
      try {
        await loadRepos();
      } finally {
        setLoadingRepos(false);
      }
    }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not connect that token.");
        return;
      }
      setIdentity({
        login: data.login,
        name: data.name,
        avatarUrl: data.avatarUrl,
        scopes: data.scopes ?? [],
        orgs: data.orgs ?? [],
      });
      setToken("");
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await fetch("/api/auth", { method: "DELETE" });
      setIdentity(null);
      setListing(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function go(fullName: string) {
    setOpen(false);
    router.push(`/repo/${fullName.split("/").map(encodeURIComponent).join("/")}`);
  }

  const matches = (r: RepoSummary) =>
    filter.trim() === "" ||
    r.fullName.toLowerCase().includes(filter.trim().toLowerCase());

  return (
    <div className="w-full">
      {!identity ? (
        <div className="w-full">
          {oauthEnabled && (
            <div className="mb-3">
              <a
                href={`/api/auth/oauth/start?return=${encodeURIComponent(
                  currentRepo ? `/repo/${currentRepo}` : "/",
                )}`}
                className="flex items-center justify-center gap-2 w-full font-mono text-[11px] px-3 py-2 rule-t rule-b rule-l rule-r text-ink transition-colors duration-100 hover:bg-paper"
                style={{
                  background: "var(--panel)",
                  transitionTimingFunction: "var(--ease-out-strong)",
                }}
              >
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  width="13"
                  height="13"
                  fill="currentColor"
                >
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
                </svg>
                Sign in with GitHub
              </a>
              <div className="mt-2 flex items-center gap-2">
                <span className="h-px flex-1" style={{ background: "var(--rule)" }} />
                <span className="font-mono text-[9px] text-ink-3">or use a token</span>
                <span className="h-px flex-1" style={{ background: "var(--rule)" }} />
              </div>
            </div>
          )}

          <form onSubmit={connect} className="w-full">
            <label htmlFor="token-input" className="rail-label block mb-1.5">
              GitHub token
            </label>
            <div className="flex items-stretch">
              <input
                id="token-input"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="ghp_… or github_pat_…"
                spellCheck={false}
                autoComplete="off"
                className="font-mono text-[12px] px-2.5 py-1.5 bg-transparent rule-t rule-b rule-l text-ink placeholder:text-ink-3 w-full focus-visible:outline-2 focus-visible:-outline-offset-1"
                style={{ outlineColor: "var(--human)" }}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "token-error" : "token-hint"}
              />
              <button
                type="submit"
                disabled={busy || token.length === 0}
                className="font-mono text-[11px] px-3 py-1.5 rule-t rule-b rule-r text-ink transition-colors duration-100 disabled:opacity-40"
                style={{ background: "var(--panel)" }}
              >
                {busy ? "checking" : "connect"}
              </button>
            </div>
            {error ? (
              <p
                id="token-error"
                className="mt-1 font-mono text-[10px] leading-relaxed"
                style={{ color: "var(--ai-text)" }}
              >
                {error}
              </p>
            ) : (
              <p id="token-hint" className="mt-1.5 text-[11px] leading-relaxed text-ink-3 max-w-[46ch]">
                Read private repositories and your organisations. Needs{" "}
                <span className="font-mono">repo</span> scope, or{" "}
                <span className="font-mono">Contents: read</span> on a fine-grained
                token. Stored in an httpOnly cookie, never in the page.
              </p>
            )}
          </form>
        </div>
      ) : (
        <div className="w-full">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <span
                aria-hidden
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: "var(--human)",
                  flexShrink: 0,
                }}
              />
              <span className="font-mono text-[11px] text-ink truncate">
                {identity.login}
              </span>
              <span className="font-mono text-[10px] text-ink-3">
                {identity.orgs.length > 0
                  ? `${identity.orgs.length} org${identity.orgs.length === 1 ? "" : "s"}`
                  : "personal"}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={openBrowser}
                aria-expanded={open}
                className="font-mono text-[10px] text-ink-2 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
              >
                {open ? "close" : "browse repos"}
              </button>
              <button
                type="button"
                onClick={disconnect}
                disabled={busy}
                className="font-mono text-[10px] text-ink-3 hover:text-ink transition-colors duration-100"
              >
                disconnect
              </button>
            </div>
          </div>

          {open && (
            <div className="mt-3 rule-t rule-b rule-l rule-r" style={{ background: "var(--panel)" }}>
              <div className="p-2 rule-b">
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter repositories"
                  spellCheck={false}
                  className="font-mono text-[11px] px-2 py-1 bg-transparent rule-t rule-b rule-l rule-r text-ink placeholder:text-ink-3 w-full"
                  aria-label="Filter repositories"
                />
              </div>

              <div className="max-h-[280px] overflow-y-auto">
                {(!listing || loadingRepos) && (
                  <p className="p-3 font-mono text-[10px] text-ink-3">
                    Reading repositories…
                  </p>
                )}

                {listing && listing.personal.filter(matches).length > 0 && (
                  <div>
                    <div className="px-2 py-1 rail-label rule-b">
                      Your repositories
                    </div>
                    {listing.personal.filter(matches).map((r) => (
                      <RepoRow
                        key={r.fullName}
                        repo={r}
                        current={r.fullName === currentRepo}
                        onPick={go}
                      />
                    ))}
                  </div>
                )}

                {listing?.orgs.map((org) => {
                  const repos = org.repos.filter(matches);
                  if (repos.length === 0) return null;
                  return (
                    <div key={org.login}>
                      <div className="px-2 py-1 rail-label rule-b rule-t">
                        {org.login}
                      </div>
                      {repos.map((r) => (
                        <RepoRow
                          key={r.fullName}
                          repo={r}
                          current={r.fullName === currentRepo}
                          onPick={go}
                        />
                      ))}
                    </div>
                  );
                })}

                {listing &&
                  listing.personal.filter(matches).length === 0 &&
                  listing.orgs.every((o) => o.repos.filter(matches).length === 0) && (
                    <p className="p-3 font-mono text-[10px] text-ink-3">
                      No repositories match.
                    </p>
                  )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function RepoRow({
  repo,
  current,
  onPick,
}: {
  repo: RepoSummary;
  current: boolean;
  onPick: (fullName: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(repo.fullName)}
      className="w-full text-left px-2 py-1.5 rule-b last:border-b-0 transition-colors duration-100 hover:bg-paper"
      style={{
        background: current ? "color-mix(in oklab, var(--human) 8%, var(--panel))" : undefined,
      }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-[11px] text-ink truncate">
          {repo.name}
          {repo.private && (
            <span className="ml-1.5 text-[9px] text-ink-3">private</span>
          )}
        </span>
        <span className="font-mono text-[10px] text-ink-3 tnum shrink-0">
          {formatCompact(repo.stars)}
        </span>
      </div>
      {repo.description && (
        <div className="text-[10px] text-ink-3 truncate mt-0.5">
          {repo.description}
        </div>
      )}
    </button>
  );
}
