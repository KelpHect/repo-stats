"use client";

import { useState } from "react";
import type { DayActivity, WeekActivity } from "@/lib/github/fetch";
import { formatDate, formatInt } from "@/lib/format";

interface ActivityGridProps {
  weeks: WeekActivity[];
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Contribution grid, with authorship encoded in the cell.
 *
 * A cell's fill intensity is its commit count. A cell that contains any
 * declared AI commit carries a small amber tick in the corner, so the reader
 * can see machine involvement without losing the volume reading.
 *
 * Intensity is quantised into five steps, matching how a printed instrument
 * would band a continuous signal.
 */
export function ActivityGrid({ weeks }: ActivityGridProps) {
  const [hover, setHover] = useState<{
    date: string;
    count: number;
    aiCount: number;
  } | null>(null);

  // A week with no days array threw on .map; a NaN count made max NaN and
  // every cell's intensity NaN.
  const daysOf = (w: { days?: unknown }): DayActivity[] =>
    Array.isArray(w.days) ? (w.days as DayActivity[]) : [];
  const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
  const max = Math.max(1, ...weeks.flatMap((w) => daysOf(w).map((d) => num(d.count))));

  const level = (count: number): number => {
    if (count === 0) return 0;
    const ratio = count / max;
    if (ratio <= 0.15) return 1;
    if (ratio <= 0.35) return 2;
    if (ratio <= 0.6) return 3;
    if (ratio <= 0.85) return 4;
    return 5;
  };

  const fillFor = (lvl: number): string => {
    switch (lvl) {
      case 0:
        return "color-mix(in oklab, var(--rule) 45%, var(--paper))";
      case 1:
        return "color-mix(in oklab, var(--human) 22%, var(--paper))";
      case 2:
        return "color-mix(in oklab, var(--human) 42%, var(--paper))";
      case 3:
        return "color-mix(in oklab, var(--human) 64%, var(--paper))";
      case 4:
        return "color-mix(in oklab, var(--human) 84%, var(--paper))";
      default:
        return "var(--human)";
    }
  };

  // Month markers: the first week whose Sunday lands in a new month.
  // Labels are skipped when the previous one is fewer than 4 columns away,
  // which is what causes the "NovDec" collision at narrow widths.
  const monthMarkers: { index: number; label: string }[] = [];
  let lastMonth = -1;
  let lastLabelIndex = -10;
  weeks.forEach((w, i) => {
    const d = new Date(w.weekStart + "T00:00:00Z");
    const m = d.getUTCMonth();
    if (m !== lastMonth) {
      if (i - lastLabelIndex >= 4) {
        monthMarkers.push({ index: i, label: MONTHS[m] });
        lastLabelIndex = i;
      }
      lastMonth = m;
    }
  });

  return (
    <div className="w-full">
      <div className="overflow-x-auto pb-1">
        <div className="inline-block min-w-full">
          {/* Month rail: each label sits in a cell-width slot so it aligns
              with the column beneath it. */}
          <div className="flex mb-1 ml-[26px]" style={{ gap: "var(--cell-gap)" }}>
            {weeks.map((_, i) => {
              const marker = monthMarkers.find((m) => m.index === i);
              return (
                <div
                  key={i}
                  className="font-mono text-[9px] text-ink-3 leading-none whitespace-nowrap overflow-visible"
                  style={{ width: "var(--cell)", flexShrink: 0 }}
                >
                  {marker ? marker.label : ""}
                </div>
              );
            })}
          </div>

          <div className="flex">
            {/* Day rail */}
            <div
              className="flex flex-col mr-1.5 shrink-0"
              style={{ gap: "var(--cell-gap)" }}
            >
              {DAY_LABELS.map((d, i) => (
                <div
                  key={d}
                  className="font-mono text-[9px] text-ink-3 leading-none flex items-center"
                  style={{ height: "var(--cell)" }}
                >
                  {i % 2 === 1 ? d.slice(0, 1) : ""}
                </div>
              ))}
            </div>

            {/* Grid */}
            <div className="flex" style={{ gap: "var(--cell-gap)" }}>
              {weeks.map((week, wi) => (
                <div
                  key={wi}
                  className="flex flex-col"
                  style={{ gap: "var(--cell-gap)" }}
                >
                  {daysOf(week).map((day) => {
                    const count = num(day.count);
                    const aiCount = num(day.aiCount);
                    const lvl = level(count);
                    return (
                      <button
                        key={day.date}
                        type="button"
                        className="relative block focus-visible:outline-2 focus-visible:outline-offset-1"
                        style={{
                          width: "var(--cell)",
                          height: "var(--cell)",
                          background: fillFor(lvl),
                          borderRadius: "1px",
                          outlineColor: "var(--human)",
                        }}
                        onMouseEnter={() =>
                          setHover({
                            date: day.date,
                            count,
                            aiCount,
                          })
                        }
                        onMouseLeave={() => setHover(null)}
                        onFocus={() =>
                          setHover({
                            date: day.date,
                            count: day.count,
                            aiCount: day.aiCount,
                          })
                        }
                        onBlur={() => setHover(null)}
                        aria-label={`${formatDate(day.date)}: ${count} commits${
                          aiCount > 0 ? `, ${aiCount} declared AI` : ""
                        }`}
                      >
                        {aiCount > 0 && (
                          <span
                            aria-hidden
                            className="absolute"
                            style={{
                              right: 0,
                              bottom: 0,
                              width: 3,
                              height: 3,
                              background: "var(--ai)",
                            }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Readout. Fixed height so the layout does not jump on hover. */}
      <div className="mt-2 flex items-center justify-between gap-3 min-h-[18px]">
        <div className="font-mono text-[10px] tnum text-ink-2">
          {hover ? (
            <span>
              {formatDate(hover.date)} · {formatInt(hover.count)} commits
              {hover.aiCount > 0 && (
                <span style={{ color: "var(--ai-text)" }}>
                  {" "}
                  · {formatInt(hover.aiCount)} AI
                </span>
              )}
            </span>
          ) : (
            <span className="text-ink-3">Hover a day to read it</span>
          )}
        </div>

        {/* Scale legend */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-mono text-[9px] text-ink-3">less</span>
          {[0, 1, 2, 3, 4, 5].map((l) => (
            <span
              key={l}
              style={{
                width: 9,
                height: 9,
                background: fillFor(l),
                borderRadius: 1,
                display: "inline-block",
              }}
            />
          ))}
          <span className="font-mono text-[9px] text-ink-3">more</span>
          <span
            aria-hidden
            className="ml-1.5 inline-block"
            style={{ width: 9, height: 9, background: "var(--ai)", borderRadius: 1 }}
          />
          <span className="font-mono text-[9px] text-ink-3">AI</span>
        </div>
      </div>
    </div>
  );
}
