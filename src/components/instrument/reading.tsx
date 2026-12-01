import type { ReactNode } from "react";

interface ReadingProps {
  /** The margin label: what is being read. */
  label: string;
  /** The unit or method note, set in the margin under the label. */
  note?: string;
  /** Optional right-aligned meta in the rail, e.g. a count. */
  meta?: string;
  children: ReactNode;
  /** Removes the top rule for the first reading after the hero. */
  first?: boolean;
}

/**
 * A single reading: a margin rail on the left, the instrument on the right.
 *
 * This is the page's structural device. It encodes real information (what is
 * measured, in what unit, by what method), so it earns its place; it is not a
 * decorative eyebrow label.
 */
export function Reading({ label, note, meta, children, first }: ReadingProps) {
  return (
    <section
      className={`grid grid-cols-1 md:grid-cols-[minmax(0,22%)_minmax(0,1fr)] gap-x-8 gap-y-3 py-8 md:py-10 ${
        first ? "" : "rule-t"
      }`}
    >
      <div className="md:pt-0.5">
        <h2 className="rail-label font-normal">{label}</h2>
        {meta && (
          <div className="mt-1 font-mono text-[10px] text-ink-3 tnum">{meta}</div>
        )}
        {note && <p className="rail-note mt-2">{note}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
