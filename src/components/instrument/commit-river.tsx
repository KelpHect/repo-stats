"use client";

import { useMemo, useState } from "react";
import type { DayActivity, WeekActivity } from "@/lib/github/fetch";
import { formatDate, formatInt } from "@/lib/format";

interface CommitRiverProps {
  weeks: WeekActivity[];
  totalCommits: number;
}

/**
 * The commit river.
 *
 * 53 discrete weekly columns. Each column is a solid human bar from the
 * baseline with the declared-AI portion capped on top in amber. Discrete
 * columns rather than a smoothed area on purpose: weekly commit counts are
 * discrete events, and a bezier through them would imply a continuity the
 * data does not have.
 *
 * The only motion is the one page-load draw, left to right, once.
 */
// A week with no days array, or with a non-finite count, threw or rendered
// NaN. Both are reachable from a malformed activity response, so the guards
// live at module scope where every read can use them.
const daysOf = (w: { days?: unknown }): DayActivity[] =>
  Array.isArray(w.days) ? (w.days as DayActivity[]) : [];
const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);

export function CommitRiver({ weeks, totalCommits }: CommitRiverProps) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const { max, bars } = useMemo(() => {
    // A week with no days array, or with a non-finite count, threw or
    const human = weeks.map((w) =>
      daysOf(w).reduce((acc, d) => acc + (num(d.count) - num(d.aiCount)), 0),
    );
    const ai = weeks.map((w) => daysOf(w).reduce((acc, d) => acc + num(d.aiCount), 0));
    const totals = weeks.map((w) => num(w.total));
    const maxVal = Math.max(1, ...totals);

    const W = 1000;
    const H = 132;
    const gap = 2.2;
    const colW = W / weeks.length;
    const barW = Math.max(1, colW - gap);

    const built = weeks.map((w, i) => {
      const hHuman = (human[i] / maxVal) * H;
      const hAi = (ai[i] / maxVal) * H;
      return {
        x: i * colW,
        barW,
        hHuman,
        hAi,
        total: w.total,
        aiCount: ai[i],
        humanCount: human[i],
        weekStart: w.weekStart,
      };
    });

    return { max: maxVal, bars: built };
  }, [weeks]);

  const active = hoverIndex !== null ? weeks[hoverIndex] : null;
  const activeAi = active ? daysOf(active).reduce((acc, d) => acc + num(d.aiCount), 0) : 0;

  const H = 132;
  const W = 1000;
  const colW = W / weeks.length;

  return (
    <figure className="w-full">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full block"
          style={{ height: "clamp(96px, 12vw, 132px)" }}
          role="img"
          aria-label={`Weekly commit volume across ${weeks.length} weeks. ${formatInt(
            totalCommits,
          )} commits total, peak of ${formatInt(max)} in a week.`}
          preserveAspectRatio="none"
          onMouseLeave={() => setHoverIndex(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const rel = (e.clientX - rect.left) / rect.width;
            const idx = Math.floor(rel * weeks.length);
            setHoverIndex(Math.max(0, Math.min(weeks.length - 1, idx)));
          }}
        >
          {/* Baseline: structural, the zero line of the reading. */}
          <line
            x1={0}
            y1={H}
            x2={W}
            y2={H}
            stroke="var(--rule-strong)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />

          {/* One orchestrated entrance: the columns draw in from the left. */}
          <g className="enter-river">
            {bars.map((b, i) => {
              const humanH = Math.max(b.hHuman, b.total > 0 ? 1.2 : 0);
              return (
                <g key={i}>
                  {/* Human portion, from the baseline up. */}
                  {b.humanCount > 0 && (
                    <rect
                      x={b.x}
                      y={H - humanH}
                      width={b.barW}
                      height={humanH}
                      fill="var(--human)"
                      opacity={hoverIndex === null || hoverIndex === i ? 1 : 0.45}
                      style={{
                        transition: "opacity 120ms var(--ease-out-strong)",
                      }}
                    />
                  )}
                  {/* Declared AI, capped on top of the human bar. */}
                  {b.hAi > 0 && (
                    <rect
                      x={b.x}
                      y={H - humanH - b.hAi}
                      width={b.barW}
                      height={Math.max(b.hAi, 1.2)}
                      fill="var(--ai)"
                      opacity={hoverIndex === null || hoverIndex === i ? 1 : 0.45}
                      style={{
                        transition: "opacity 120ms var(--ease-out-strong)",
                      }}
                    />
                  )}
                  {/* A week with zero commits still gets a hairline tick, so
                      the absence is visible rather than blank. */}
                  {b.total === 0 && (
                    <rect
                      x={b.x}
                      y={H - 1}
                      width={b.barW}
                      height={1}
                      fill="var(--rule)"
                    />
                  )}
                </g>
              );
            })}
          </g>

          {/* Hover rule */}
          {hoverIndex !== null && (
            <line
              x1={hoverIndex * colW + colW / 2}
              y1={0}
              x2={hoverIndex * colW + colW / 2}
              y2={H}
              stroke="var(--ink)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              opacity={0.35}
            />
          )}
        </svg>

        {/* Axis annotations in the margin, not as chrome. */}
        <div className="flex items-baseline justify-between mt-1.5 font-mono text-[10px] text-ink-3 tnum">
          <span>{formatDate(weeks[0]?.weekStart ?? "")}</span>
          <span className="text-ink-2">
            {active ? (
              <span>
                {formatDate(active.weekStart)} · {formatInt(active.total)} commits
                {activeAi > 0 && (
                  <span style={{ color: "var(--ai-text)" }}>
                    {" "}
                    · {formatInt(activeAi)} AI
                  </span>
                )}
              </span>
            ) : (
              <span>peak {formatInt(max)} / week</span>
            )}
          </span>
          <span>{formatDate(weeks[weeks.length - 1]?.weekStart ?? "")}</span>
        </div>
      </div>

      <figcaption className="sr-only">
        Weekly commit volume for the last {weeks.length} weeks. Each column is one
        week: the green portion is human-authored commits, the amber cap is
        commits that declare AI involvement in their metadata.
      </figcaption>
    </figure>
  );
}
