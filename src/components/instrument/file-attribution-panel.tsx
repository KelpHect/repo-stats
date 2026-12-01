"use client";

import { useState } from "react";
import type { FileAuthorship, DirectoryAuthorship } from "@/lib/ai/file-attribution";
import { formatInt } from "@/lib/format";

interface FileAttributionPanelProps {
  files: FileAuthorship[];
  directories: DirectoryAuthorship[];
  commitsWithFiles: number;
  commitsFailed: number;
}

/**
 * Per-file authorship.
 *
 * The repository total answers "how much". This answers "which files", which
 * is the question a reader actually has when they open a file and wonder.
 *
 * Two readings, in order of usefulness:
 *
 *   Directories first, because a directory is how people think about a
 *   codebase. "src/lib/ai is 94% machine-written" is actionable; a list of
 *   four hundred files is not.
 *
 *   Then the files themselves, sorted by how machine-written they are, with
 *   the commit that contributed most to each so the number can be checked.
 */
export function FileAttributionPanel({
  files,
  directories,
  commitsWithFiles,
  commitsFailed,
}: FileAttributionPanelProps) {
  const [showAll, setShowAll] = useState(false);

  const machine = files.filter((f) => f.score >= 0.6);
  const mixed = files.filter((f) => f.score >= 0.3 && f.score < 0.6);
  const human = files.filter((f) => f.score < 0.3);

  // An empty file list divided by zero and rendered NaN into the bar widths.
  const total = files.length;
  const shareOf = (n: number) => (total > 0 ? (n / total) * 100 : 0);
  const pct = (n: number) => (Number.isFinite(n) ? (n * 100).toFixed(0) : "0");
  // Raw counts rendered into JSX bypass formatInt, so a NaN reached the
  // table as "NaN/NaN". Guard them the same way.
  const count = (n: number) => (Number.isFinite(n) && n >= 0 ? String(Math.round(n)) : "\u2014");
  const shown = showAll ? files : files.slice(0, 24);

  return (
    <div className="w-full">
      <div className="flex items-baseline gap-2.5 flex-wrap">
        <span
          className="font-mono tnum leading-none text-ink"
          style={{ fontSize: "clamp(1.6rem, 3vw, 2.1rem)" }}
        >
          {formatInt(machine.length)}
        </span>
        <span className="font-mono text-[11px] text-ink-2">
          of {formatInt(files.length)} files machine-written
        </span>
      </div>

      <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink-3 max-w-[62ch]">
        Attributed from {formatInt(commitsWithFiles)} commits
        {commitsFailed > 0 ? `, ${formatInt(commitsFailed)} unreadable` : ""}.
        A file scores high when most of its lines arrived in commits the engine
        read as machine-shaped; a file with little history inherits the
        repository estimate instead of being guessed at.
      </p>

      {/* Three-way split */}
      <div className="mt-4 flex h-[6px] w-full overflow-hidden rounded-[1px] bg-rule">
        <div style={{ width: `${shareOf(machine.length)}%`, background: "var(--machine)" }} />
        <div style={{ width: `${shareOf(mixed.length)}%`, background: "var(--mixed, #a16207)" }} />
        <div style={{ width: `${shareOf(human.length)}%`, background: "var(--human)" }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-ink-2">
        <span><span className="mr-1.5 inline-block h-[6px] w-[6px] rounded-full align-middle" style={{ background: "var(--machine)" }} />machine {machine.length}</span>
        <span><span className="mr-1.5 inline-block h-[6px] w-[6px] rounded-full align-middle" style={{ background: "var(--mixed, #a16207)" }} />mixed {mixed.length}</span>
        <span><span className="mr-1.5 inline-block h-[6px] w-[6px] rounded-full align-middle" style={{ background: "var(--human)" }} />human {human.length}</span>
      </div>

      {/* Directories */}
      <div className="mt-6">
        <div className="rail-label mb-2">By directory</div>
        <table className="w-full font-mono text-[11px]">
          <thead>
            <tr className="text-ink-4">
              <th className="pb-1.5 text-left font-normal">directory</th>
              <th className="pb-1.5 text-right font-normal">machine</th>
              <th className="pb-1.5 text-right font-normal">files</th>
              <th className="pb-1.5 text-right font-normal">lines</th>
            </tr>
          </thead>
          <tbody>
            {directories.slice(0, 12).map((d) => (
              <tr key={d.dir} className="rule-t">
                <td className="py-1.5 text-ink truncate max-w-[280px]" title={d.dir}>{d.dir}</td>
                <td className="py-1.5 text-right tnum" style={{ color: d.score >= 0.6 ? "var(--machine)" : undefined }}>
                  {pct(d.score)}%
                </td>
                <td className="py-1.5 text-right tnum text-ink-3">{count(d.machineFiles)}/{count(d.files)}</td>
                <td className="py-1.5 text-right tnum text-ink-4">{formatInt(d.lines)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Files */}
      <div className="mt-6">
        <div className="rail-label mb-2">Most machine-written files</div>
        <table className="w-full font-mono text-[11px]">
          <thead>
            <tr className="text-ink-4">
              <th className="pb-1.5 text-left font-normal">file</th>
              <th className="pb-1.5 text-right font-normal">score</th>
              <th className="pb-1.5 text-right font-normal">lines</th>
              <th className="pb-1.5 text-right font-normal">commits</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((f) => (
              <tr key={f.path} className="rule-t">
                <td className="py-1.5 text-ink truncate max-w-[320px]" title={`${f.path}\n${f.dominantSubject}`}>
                  {f.path}
                </td>
                <td className="py-1.5 text-right tnum" style={{ color: f.score >= 0.6 ? "var(--machine)" : undefined }}>
                  {pct(f.score)}%
                </td>
                <td className="py-1.5 text-right tnum text-ink-3">{formatInt(f.lines)}</td>
                <td className="py-1.5 text-right tnum text-ink-4">{count(f.commits)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {files.length > 24 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="mt-2 font-mono text-[10px] text-ink-3 hover:text-ink underline decoration-rule-strong underline-offset-2"
          >
            {showAll ? "show fewer" : `show all ${formatInt(files.length)} files`}
          </button>
        )}
      </div>
    </div>
  );
}