"use client";

import type { TimelineResult } from "@/lib/ai/timeline";
import { formatInt } from "@/lib/format";

interface TimelinePanelProps {
  timeline: TimelineResult;
}

/**
 * Authorship over time.
 *
 * A single share is the average of a history that probably was not uniform. A
 * repository can be entirely human for six years and then be taken over by an
 * agent in a month, and one number describes neither half.
 *
 * Each bar is a period of the repository's real history, scored the same way
 * the repository is. The periods are sampled across the whole life of the
 * repository, so a fifteen-year project shows fifteen years.
 */
export function TimelinePanel({ timeline }: TimelinePanelProps) {
  const { periods, takeoverIndex, takeoverAt, before, after } = timeline;
  const max = Math.max(...periods.map((p) => p.share), 0.01);

  return (
    <div className="w-full">
      {takeoverIndex !== null && takeoverAt ? (
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span className="font-mono text-[11px] text-ink-2">Taken over</span>
          <span
            className="font-mono tnum leading-none text-ink"
            style={{ fontSize: "clamp(1.4rem, 2.6vw, 1.9rem)" }}
          >
            {new Date(takeoverAt).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}
          </span>
          <span className="font-mono text-[11px] text-ink-3">
            {((before ?? 0) * 100).toFixed(0)}% before, {((after ?? 0) * 100).toFixed(0)}% after
          </span>
        </div>
      ) : (
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span
            className="font-mono tnum leading-none text-ink"
            style={{ fontSize: "clamp(1.4rem, 2.6vw, 1.9rem)" }}
          >
            No takeover
          </span>
          <span className="font-mono text-[11px] text-ink-3">
            machine share stays low across {periods.length} periods
          </span>
        </div>
      )}

      <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink-3 max-w-[62ch]">
        {formatInt(periods.length)} periods sampled across the repository&apos;s
        whole history, each scored the same way the repository is. A period is
        the answer to &ldquo;if this stretch of time were the whole
        repository, what would the engine say?&rdquo;
      </p>

      {/* Bars */}
      <div className="mt-5 space-y-1">
        {periods.map((p) => {
          const isTakeover = takeoverIndex !== null && p.index - 1 >= takeoverIndex;
          const width = (p.share / max) * 100;
          return (
            <div key={p.index} className="flex items-center gap-2.5">
              <span className="font-mono text-[10px] text-ink-4 w-[52px] shrink-0 tnum">
                {p.from.slice(0, 7)}
              </span>
              <div className="flex-1 h-[14px] relative bg-rule/40 rounded-[1px] overflow-hidden">
                <div
                  className="h-full rounded-[1px]"
                  style={{
                    width: `${Math.max(width, 1)}%`,
                    background: isTakeover ? "var(--machine)" : "var(--ink-3)",
                    opacity: isTakeover ? 1 : 0.55,
                  }}
                />
              </div>
              <span className="font-mono text-[10px] tnum text-ink-2 w-[34px] text-right shrink-0">
                {(p.share * 100).toFixed(0)}%
              </span>
              <span className="font-mono text-[10px] text-ink-4 w-[44px] text-right shrink-0">
                {p.commits}c
              </span>
            </div>
          );
        })}
      </div>

      <p className="mt-3 font-mono text-[10px] text-ink-4">
        Periods with fewer than ten commits are skipped rather than reported:
        a period built from four commits is noise, not evidence.
      </p>
    </div>
  );
}