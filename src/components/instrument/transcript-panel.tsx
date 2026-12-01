import type { TranscriptSummary } from "@/lib/ai/transcripts";
import { formatInt } from "@/lib/format";

interface TranscriptPanelProps {
  summary: TranscriptSummary | null;
  note?: string;
}

/**
 * Model-level attribution from committed chat transcripts.
 *
 * Every other reading on this page is an estimate: it infers that a machine
 * wrote something from how the code arrived. This one is different. A
 * committed transcript contains the prompt and the model identifier, so the
 * figures here are counted, not inferred.
 *
 * It only appears when the repository commits transcripts, which most do not.
 * When it does appear it is the most trustworthy number on the page, and it
 * says so.
 */
export function TranscriptPanel({ summary, note }: TranscriptPanelProps) {
  if (!summary) {
    return (
      <div className="w-full">
        <p className="font-mono text-[11px] leading-relaxed text-ink-3 max-w-[62ch]">
          {note ?? "This repository does not commit chat transcripts."}
        </p>
        <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink-4 max-w-[62ch]">
          When a repository commits its assistant history, this panel names the
          exact models used and how many turns each wrote. Nothing is inferred.
        </p>
      </div>
    );
  }

  // Fuzzing the panel with NaN turns rendered the literal string "NaN" into
  // the page, and React warned "Received NaN for the children attribute".
  // The formatters guard their own input, but these divisions bypass them.
  const totalTurns = summary.models.reduce(
    (a, m) => a + (Number.isFinite(m.turns) && m.turns > 0 ? m.turns : 0),
    0,
  );
  const pctOf = (n: number) =>
    totalTurns > 0 && Number.isFinite(n) ? ((n / totalTurns) * 100).toFixed(0) : "0";

  // Vendor rollup, so the reader sees "Anthropic 99%" before the model list.
  const byVendor = new Map<string, number>();
  for (const m of summary.models) {
    const turns = Number.isFinite(m.turns) && m.turns > 0 ? m.turns : 0;
    byVendor.set(m.vendor, (byVendor.get(m.vendor) ?? 0) + turns);
  }
  const vendors = [...byVendor.entries()].sort((a, b) => b[1] - a[1]);

  return (
    <div className="w-full">
      <div className="flex items-baseline gap-2.5 flex-wrap">
        <span
          className="font-mono tnum leading-none text-ink"
          style={{ fontSize: "clamp(1.6rem, 3vw, 2.1rem)" }}
        >
          {formatInt(summary.agentTurns)}
        </span>
        <span className="font-mono text-[11px] text-ink-2">agent turns</span>
        <span className="font-mono text-[11px] text-ink-4">
          across {formatInt(summary.sessions)} session
          {summary.sessions === 1 ? "" : "s"}
        </span>
      </div>

      <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink-3 max-w-[62ch]">
        Counted from {formatInt(summary.files)} committed transcript
        {summary.files === 1 ? "" : "s"}. Each turn names the model that wrote
        it, so these figures are read rather than estimated.
      </p>

      {/* Vendor split */}
      <div className="mt-5">
        <div className="flex h-[6px] w-full overflow-hidden rounded-[1px] bg-rule">
          {vendors.map(([vendor, turns], i) => (
            <div
              key={vendor}
              style={{
                width: `${totalTurns > 0 ? (turns / totalTurns) * 100 : 0}%`,
                backgroundColor: VENDOR_COLOR[i % VENDOR_COLOR.length],
              }}
              title={`${vendor}: ${turns} turns`}
            />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {vendors.map(([vendor, turns], i) => (
            <span key={vendor} className="font-mono text-[10px] text-ink-2">
              <span
                className="mr-1.5 inline-block h-[6px] w-[6px] rounded-full align-middle"
                style={{ backgroundColor: VENDOR_COLOR[i % VENDOR_COLOR.length] }}
              />
              {vendor}{" "}
              <span className="text-ink-4">
                {pctOf(turns)}%
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* Model table */}
      <table className="mt-5 w-full font-mono text-[11px]">
        <thead>
          <tr className="text-ink-4">
            <th className="pb-1.5 text-left font-normal">model</th>
            <th className="pb-1.5 text-right font-normal">turns</th>
            <th className="pb-1.5 text-right font-normal">share</th>
          </tr>
        </thead>
        <tbody>
          {summary.models.map((m) => (
            <tr key={m.model} className="rule-t">
              <td className="py-1.5 text-ink">{m.model}</td>
              <td className="py-1.5 text-right tnum text-ink-2">
                {formatInt(m.turns)}
              </td>
              <td className="py-1.5 text-right tnum text-ink-3">
                {pctOf(m.turns)}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {summary.unparsed > 0 && (
        <p className="mt-3 font-mono text-[10px] text-ink-4">
          {formatInt(summary.unparsed)} transcript
          {summary.unparsed === 1 ? "" : "s"} did not match the expected format
          and were not counted.
        </p>
      )}
    </div>
  );
}

/**
 * Vendor colours. Deliberately not a rainbow: these are identity colours for
 * the three or four vendors that actually appear in transcripts, and the cycle
 * only matters for the long tail.
 */
const VENDOR_COLOR = ["#c2410c", "#1d4ed8", "#15803d", "#7c3aed", "#a16207", "#0e7490"];