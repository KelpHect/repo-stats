"use client";

import { useState } from "react";
import type { AiAuthorshipResult, CommitAnalysis } from "@/lib/ai/engine";
import { formatInt, formatPercentInt, formatDate } from "@/lib/format";

interface AttributionPanelProps {
  result: AiAuthorshipResult;
}

/**
 * The authorship reading.
 *
 * One headline number, because the question has one answer: what share of the
 * code did a machine write. It is line-weighted, so it means "of the lines in
 * this repository, this fraction arrived in a way that indicates machine
 * authorship".
 *
 * Beneath it, the evidence: every commit with its score and the signals that
 * produced it. A reader who disagrees with the number can see exactly which
 * commits drove it and why.
 */
export function AttributionPanel({ result }: AttributionPanelProps) {
  const [openEvidence, setOpenEvidence] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const pct = result.share * 100;
  const aiLines = Math.round(result.totals.additions * result.share);
  const humanLines = result.totals.additions - aiLines;

  // The bar's two segments. Kept simple: this is a split, not a spectrum.
  const aiWidth = Math.max(0, Math.min(100, pct));

  // A share computed from a handful of commits is not a measurement. The
  // engine says so in its caveats, but a reader skims the headline and not the
  // caveats, so the headline itself has to be honest. Measured case: the
  // anonymous API path caps at 30 commits, and django/django's newest 30
  // commits produced a confident-looking 35% for a repository that is 0%
  // across twelve years when sampled properly.
  const thinSample = result.totals.analysed < 50;

  return (
    <div className="w-full">
      {/* Headline */}
      <div className="flex items-baseline gap-2.5 flex-wrap">
        {thinSample ? (
          <>
            <span
              className="font-mono leading-none text-ink-3"
              style={{ fontSize: "clamp(1.3rem, 2.4vw, 1.7rem)" }}
            >
              too little history
            </span>
            <span className="font-mono text-[11px] text-ink-4">
              {formatInt(result.totals.analysed)} commits analysed
            </span>
          </>
        ) : (
          <>
            <span
              className="font-mono tnum leading-none text-ink"
              style={{ fontSize: "clamp(2rem, 4vw, 2.75rem)" }}
            >
              {formatPercentInt(result.share)}
            </span>
            <span className="font-mono text-[11px] text-ink-3">of lines</span>
          </>
        )}
        <span
          className="font-mono text-[10px] px-1.5 py-0.5 ml-1"
          style={{
            background: "var(--panel)",
            color: "var(--ink-2)",
            border: "1px solid var(--rule)",
          }}
        >
          {result.confidence} confidence
        </span>
      </div>

      {thinSample && (
        <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink-3 max-w-[56ch]">
          A share computed from {formatInt(result.totals.analysed)} commits is not
          a measurement. Connect a GitHub token to raise the window to 300
          commits, or switch on the timeline below, which samples across the
          repository&apos;s whole history.
        </p>
      )}

      <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2 max-w-[52ch]">
        {aiLines > 0 ? (
          <>
            About <span className="font-mono tnum text-ink">{formatInt(aiLines)}</span> of{" "}
            <span className="font-mono tnum text-ink">{formatInt(result.totals.additions)}</span>{" "}
            added lines arrived in a pattern consistent with machine authorship.
          </>
        ) : (
          <>
            No evidence of machine authorship in{" "}
            <span className="font-mono tnum text-ink">
              {formatInt(result.totals.additions)}
            </span>{" "}
            added lines.
          </>
        )}
      </p>

      {/* Split bar */}
      <div className="mt-4">
        <div
          className="flex w-full h-2.5 overflow-hidden"
          style={{ borderRadius: 1, background: "var(--rule)" }}
          role="img"
          aria-label={`${formatPercentInt(result.share)} of lines machine-authored, ${formatPercentInt(
            1 - result.share,
          )} human-authored`}
        >
          <div style={{ width: `${aiWidth}%`, background: "var(--ai)" }} />
          <div style={{ width: `${100 - aiWidth}%`, background: "var(--human)" }} />
        </div>

        <dl className="mt-2.5 grid grid-cols-2 gap-x-4">
          <div>
            <dt className="rail-label flex items-center gap-1.5">
              <span
                aria-hidden
                style={{ width: 6, height: 6, background: "var(--ai)", display: "inline-block" }}
              />
              Machine-authored
            </dt>
            <dd className="font-mono text-[12px] tnum text-ink mt-0.5">
              {formatInt(aiLines)}
            </dd>
          </div>
          <div>
            <dt className="rail-label flex items-center gap-1.5">
              <span
                aria-hidden
                style={{ width: 6, height: 6, background: "var(--human)", display: "inline-block" }}
              />
              Human-authored
            </dt>
            <dd className="font-mono text-[12px] tnum text-ink mt-0.5">
              {formatInt(humanLines)}
            </dd>
          </div>
        </dl>
      </div>

      {/* Repository-level signals */}
      {result.signals.length > 0 && (
        <div className="mt-5 pt-4 rule-t">
          <div className="rail-label mb-2">Repository signals</div>
          <ul className="space-y-2">
            {result.signals.map((s) => (
              <li key={s.id} className="text-[12px] leading-relaxed text-ink-2">
                <span className="text-ink font-medium">{s.name}.</span> {s.detail}
                {s.impact > 0.05 && (
                  <span className="font-mono text-[10px] text-ink-3">
                    {" "}
                    (+{s.impact.toFixed(1)}pp)
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Declared metadata, as a sub-finding */}
      {result.declared.commits > 0 && (
        <div className="mt-4 pt-3 rule-t">
          <div className="rail-label mb-1">Also declared in metadata</div>
          <p className="text-[12px] leading-relaxed text-ink-2">
            <span className="font-mono tnum text-ink">
              {formatPercentInt(result.declared.share)}
            </span>{" "}
            of lines come from {formatInt(result.declared.commits)} commit
            {result.declared.commits === 1 ? "" : "s"} that name an AI tool
            {result.declared.tools.length > 0 && (
              <> ({result.declared.tools.join(", ")})</>
            )}
            . This is a separate, stricter measure: it counts only what the
            repository states about itself.
          </p>
        </div>
      )}

      {/* Caveats */}
      {result.caveats.length > 0 && (
        <div className="mt-4 pt-3 rule-t">
          <ul className="space-y-1.5">
            {result.caveats.map((c) => (
              <li key={c} className="text-[11px] leading-relaxed text-ink-3">
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Evidence */}
      {result.commits.length > 0 && (
        <div className="mt-5 pt-4 rule-t">
          <button
            type="button"
            onClick={() => setOpenEvidence((v) => !v)}
            aria-expanded={openEvidence}
            className="flex items-center gap-2 text-[12px] text-ink-2 hover:text-ink transition-colors duration-100"
            style={{ transitionTimingFunction: "var(--ease-out-strong)" }}
          >
            <span
              aria-hidden
              className="inline-block transition-transform duration-150"
              style={{
                transform: openEvidence ? "rotate(90deg)" : "rotate(0deg)",
                transitionTimingFunction: "var(--ease-out-strong)",
              }}
            >
              ▸
            </span>
            {openEvidence ? "Hide" : "Show"} the {formatInt(result.commits.length)} commits
            behind this
          </button>

          {openEvidence && (
            <ul className="mt-3 space-y-0">
              {result.commits.slice(0, 60).map((c) => (
                <CommitRow
                  key={c.sha}
                  commit={c}
                  expanded={expanded === c.sha}
                  onToggle={() => setExpanded(expanded === c.sha ? null : c.sha)}
                />
              ))}
              {result.commits.length > 60 && (
                <li className="py-2 font-mono text-[10px] text-ink-3">
                  Showing 60 of {formatInt(result.commits.length)}.
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      <p className="mt-4 text-[11px] leading-relaxed text-ink-3">
        Paste velocity gates the score: a commit that adds thousands of lines
        within minutes of the same author&apos;s previous commit is the one thing
        human work does not produce. Size signals corroborate it but cannot
        stand alone, because refactors, releases and vendored drops look the
        same. Merge commits, lockfiles and build output are excluded entirely.
      </p>
    </div>
  );
}

function CommitRow({
  commit,
  expanded,
  onToggle,
}: {
  commit: CommitAnalysis;
  expanded: boolean;
  onToggle: () => void;
}) {
  const pct = Math.round(commit.score * 100);

  return (
    <li className="rule-b last:border-b-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full text-left py-2 hover:bg-panel/60 transition-colors duration-100"
        style={{ transitionTimingFunction: "var(--ease-out-strong)" }}
      >
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="font-mono text-[11px] text-ink-3">{commit.shortSha}</span>
          <span className="text-[12px] text-ink leading-snug flex-1 min-w-0 truncate">
            {commit.subject || "(no message)"}
          </span>
          <span
            className="font-mono text-[11px] tnum shrink-0"
            style={{
              color:
                commit.excluded
                  ? "var(--ink-3)"
                  : pct >= 70
                    ? "var(--ai-text)"
                    : pct >= 35
                      ? "var(--ink-2)"
                      : "var(--human)",
            }}
          >
            {commit.excluded ? "excluded" : `${pct}%`}
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2 flex-wrap font-mono text-[10px] text-ink-3">
          <span>{commit.authorName}</span>
          <span>·</span>
          <span>{formatDate(commit.committedAt)}</span>
          <span>·</span>
          <span className="tnum">
            +{formatInt(commit.additions)} / −{formatInt(commit.deletions)}
          </span>
          <span>·</span>
          <span>
            {commit.files} file{commit.files === 1 ? "" : "s"}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="pb-2.5 pl-3">
          {commit.excluded ? (
            <p className="text-[11px] text-ink-3">{commit.excludedReason}</p>
          ) : commit.signals.length === 0 ? (
            <p className="text-[11px] text-ink-3">
              No signals fired. This commit looks like ordinary human work.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {commit.signals.map((s) => (
                <li key={s.id} className="text-[11px] leading-relaxed text-ink-2">
                  <span
                    className="font-mono text-[9px] px-1 py-0.5 mr-1.5"
                    style={{
                      background: "var(--panel)",
                      border: "1px solid var(--rule)",
                      color: s.score < 0 ? "var(--human)" : "var(--ai-text)",
                    }}
                  >
                    {s.strength}
                  </span>
                  <span className="text-ink">{s.name}.</span> {s.detail}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
