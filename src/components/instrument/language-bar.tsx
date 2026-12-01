"use client";

import { useState } from "react";
import type { LanguageStat } from "@/lib/github/fetch";
import { formatCompact, formatInt, formatPercent } from "@/lib/format";

interface LanguageBarProps {
  languages: LanguageStat[];
  /** Total estimated LOC across all languages. */
  totalLoc: number;
}

/**
 * Language composition.
 *
 * A single stacked bar, full width, with the per-language table beneath it.
 * The bar is the reading; the table is the evidence. Bytes are exact (GitHub
 * reports them); LOC is an estimate and is labelled as such.
 */
export function LanguageBar({ languages, totalLoc }: LanguageBarProps) {
  const [active, setActive] = useState<string | null>(null);

  if (languages.length === 0) {
    return (
      <p className="text-sm text-ink-2">
        This repository reports no language breakdown.
      </p>
    );
  }

  return (
    <div className="w-full">
      {/* Stacked bar */}
      <div
        className="flex w-full h-7 overflow-hidden"
        style={{ borderRadius: 1, background: "var(--rule)" }}
        role="img"
        aria-label={`Language composition: ${languages
          .map((l) => `${l.name} ${formatPercent(l.share, 0)}`)
          .join(", ")}`}
      >
        {languages.map((lang) => (
          <div
            key={lang.name}
            className="h-full transition-opacity duration-150"
            style={{
              // A NaN share made the width NaN, which React drops silently
              // but which also broke the tooltip percentage.
              width: `${Math.max((Number.isFinite(lang.share) ? lang.share : 0) * 100, 0.6)}%`,
              background: lang.color,
              opacity: active && active !== lang.name ? 0.35 : 1,
              transitionTimingFunction: "var(--ease-out-strong)",
            }}
            onMouseEnter={() => setActive(lang.name)}
            onMouseLeave={() => setActive(null)}
            title={`${lang.name} · ${formatPercent(lang.share)}`}
          />
        ))}
      </div>

      {/* Table */}
      <table className="w-full mt-3 border-collapse">
        <caption className="sr-only">
          Lines of code by language. Bytes are reported by GitHub; lines are
          estimated from bytes at a per-language average.
        </caption>
        <thead>
          <tr className="rule-b">
            <th
              scope="col"
              className="text-left font-normal rail-label pb-1.5 pr-2"
            >
              Language
            </th>
            <th
              scope="col"
              className="text-right font-normal rail-label pb-1.5 px-2"
            >
              Lines
            </th>
            <th
              scope="col"
              className="text-right font-normal rail-label pb-1.5 px-2 hidden sm:table-cell"
            >
              Bytes
            </th>
            <th
              scope="col"
              className="text-right font-normal rail-label pb-1.5 pl-2"
            >
              Share
            </th>
          </tr>
        </thead>
        <tbody>
          {languages.map((lang) => (
            <tr
              key={lang.name}
              className="rule-b last:border-b-0 transition-colors duration-100"
              style={{
                background:
                  active === lang.name
                    ? "color-mix(in oklab, var(--panel) 70%, var(--paper))"
                    : "transparent",
              }}
              onMouseEnter={() => setActive(lang.name)}
              onMouseLeave={() => setActive(null)}
            >
              <th scope="row" className="text-left font-normal py-1.5 pr-2">
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden
                    style={{
                      width: 7,
                      height: 7,
                      background: lang.color,
                      display: "inline-block",
                      borderRadius: 1,
                      flexShrink: 0,
                    }}
                  />
                  <span className="text-[13px] text-ink">{lang.name}</span>
                </span>
              </th>
              <td className="text-right py-1.5 px-2 font-mono text-[12px] tnum text-ink">
                {formatInt(lang.loc)}
              </td>
              <td className="text-right py-1.5 px-2 font-mono text-[12px] tnum text-ink-2 hidden sm:table-cell">
                {formatCompact(lang.bytes)}
              </td>
              <td className="text-right py-1.5 pl-2 font-mono text-[12px] tnum text-ink-2">
                {formatPercent(lang.share, 1)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="text-left font-normal pt-2 pr-2">
              <span className="text-[13px] text-ink-2">Total</span>
            </th>
            <td className="text-right pt-2 px-2 font-mono text-[12px] tnum text-ink font-medium">
              {formatInt(totalLoc)}
            </td>
            <td className="text-right pt-2 px-2 hidden sm:table-cell" />
            <td className="text-right pt-2 pl-2 font-mono text-[12px] tnum text-ink-2">
              100%
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
