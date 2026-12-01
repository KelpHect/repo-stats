"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { RepoMeta } from "@/lib/github/fetch";
import { formatCompact, formatDate, formatRelative } from "@/lib/format";

interface MastheadProps {
  meta: RepoMeta;
  mode: "live" | "demo";
  fetchedAt: string;
  commitCount: number;
  /** Token connection and repository picker, rendered in the right column. */
  connect: React.ReactNode;
}

/**
 * The masthead.
 *
 * One hard fact, the repository identity, and the picker. No hero headline,
 * no gradient, no marketing. The page opens on the instrument, not on a
 * promise about the instrument.
 */
export function Masthead({ meta, mode, fetchedAt, commitCount, connect }: MastheadProps) {
  const router = useRouter();
  const [value, setValue] = useState(meta.fullName);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
    const parts = trimmed.split("/").filter(Boolean);
    if (parts.length !== 2) {
      setError("Use the form owner/repository.");
      return;
    }
    setError(null);
    startTransition(() => {
      router.push(`/repo/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`);
    });
  }

  return (
    <header className="pt-8 md:pt-12 pb-6">
      <div className="flex items-start justify-between gap-6 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="font-mono text-[11px] text-ink-3">{meta.owner} /</span>
            <h1
              className="text-[clamp(1.75rem,4vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.02em] text-ink"
              style={{ fontVariationSettings: '"wdth" 100' }}
            >
              {meta.name}
            </h1>
            {meta.archived && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rule-l rule-r rule-t rule-b text-ink-2">
                archived
              </span>
            )}
          </div>

          {meta.description && (
            <p className="mt-2 text-[13px] leading-relaxed text-ink-2 max-w-[62ch]">
              {meta.description}
            </p>
          )}

          {/* One hard fact, set in mono, with units. */}
          <div className="mt-3 flex items-center gap-x-4 gap-y-1 flex-wrap font-mono text-[11px] text-ink-2 tnum">
            <span>
              <span className="text-ink">{formatCompact(meta.stars)}</span> stars
            </span>
            <span className="text-rule-strong">/</span>
            <span>
              <span className="text-ink">{formatCompact(meta.forks)}</span> forks
            </span>
            <span className="text-rule-strong">/</span>
            <span>
              <span className="text-ink">{commitCount.toLocaleString("en-US")}</span> commits
              analysed
            </span>
            <span className="text-rule-strong">/</span>
            <span>pushed {formatRelative(meta.pushedAt)}</span>
            <span className="text-rule-strong">/</span>
            <span>created {formatDate(meta.createdAt)}</span>
          </div>
        </div>

        {/* Right column: token connection, repo browsing, and a manual field
            for any public repository. */}
        <div className="shrink-0 w-full sm:w-[300px] space-y-4">
          <div>
            <label htmlFor="repo-input" className="rail-label block mb-1.5">
              Read a public repository
            </label>
            <form onSubmit={submit} className="flex items-stretch">
              <input
                id="repo-input"
                type="text"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="owner/repository"
                spellCheck={false}
                autoComplete="off"
                className="font-mono text-[12px] px-2.5 py-1.5 bg-transparent rule-t rule-b rule-l text-ink placeholder:text-ink-3 w-full focus-visible:outline-2 focus-visible:-outline-offset-1"
                style={{ outlineColor: "var(--human)" }}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "repo-error" : undefined}
              />
              <button
                type="submit"
                disabled={isPending}
                className="font-mono text-[11px] px-3 py-1.5 rule-t rule-b rule-r text-ink transition-colors duration-100 disabled:opacity-50"
                style={{
                  background: "var(--panel)",
                  transitionTimingFunction: "var(--ease-out-strong)",
                }}
              >
                {isPending ? "reading" : "read"}
              </button>
            </form>
            {error && (
              <p
                id="repo-error"
                className="mt-1 font-mono text-[10px]"
                style={{ color: "var(--ai-text)" }}
              >
                {error}
              </p>
            )}
          </div>

          <div className="pt-3 rule-t">{connect}</div>
        </div>
      </div>

      {/* Provenance line. Always present, always honest. */}
      <div className="mt-6 pt-3 rule-t flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 font-mono text-[10px] text-ink-3">
          <span
            aria-hidden
            style={{
              width: 5,
              height: 5,
              borderRadius: "50%",
              background: mode === "live" ? "var(--human)" : "var(--ai)",
              display: "inline-block",
            }}
          />
          <span>
            {mode === "live"
              ? "Live GitHub data"
              : "Demo data · synthetic, fixed seed"}
          </span>
          <span className="text-rule-strong">/</span>
          <span>read {formatRelative(fetchedAt)}</span>
        </div>

        <a
          href={`https://github.com/${meta.fullName}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-[10px] text-ink-2 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2 hover:decoration-ink"
          style={{ transitionTimingFunction: "var(--ease-out-strong)" }}
        >
          github.com/{meta.fullName}
        </a>
      </div>
    </header>
  );
}
