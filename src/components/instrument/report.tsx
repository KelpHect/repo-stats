import type { AttributionResult } from "@/lib/ai/attribute";
import type { AiAuthorshipResult } from "@/lib/ai/engine";
import type { RepoDataset } from "@/lib/github/fetch";
import type { RawCommit } from "@/lib/ai/attribute";
import {
  formatCompact,
  formatDate,
  formatInt,
  formatPercent,
  formatRelative,
} from "@/lib/format";

interface ReportProps {
  dataset: RepoDataset;
  attribution: AttributionResult;
  authorship: AiAuthorshipResult;
}

interface Reading {
  label: string;
  value: string;
  unit?: string;
  note: string;
  /** Optional emphasis for readings that are the point of the report. */
  emphasis?: boolean;
}

/**
 * The report.
 *
 * Each row is a reading plus its interpretation. The interpretation column is
 * the reason this exists: a number without a reading is a dashboard, and
 * dashboards are what this is not.
 */
export function Report({ dataset, attribution, authorship }: ReportProps) {
  const { meta, languages, commits, weeks } = dataset;
  const totalLoc = languages.reduce((a, l) => a + l.loc, 0);

  const activeWeeks = weeks.filter((w) => w.total > 0).length;
  const last12 = weeks.slice(-12);
  const prev12 = weeks.slice(-24, -12);
  const last12Total = last12.reduce((a, w) => a + w.total, 0);
  const prev12Total = prev12.reduce((a, w) => a + w.total, 0);
  const trend =
    prev12Total > 0 ? (last12Total - prev12Total) / prev12Total : null;

  const avgPerActiveWeek =
    activeWeeks > 0 ? Math.round(commits.length / activeWeeks) : 0;

  const biggestCommit = commits.reduce<RawCommit | null>(
    (best, c) => (best === null || c.additions > best.additions ? c : best),
    null,
  );

  const busiestDay = weeks
    .flatMap((w) => w.days)
    .reduce((best, d) => (d.count > best.count ? d : best), {
      date: "",
      count: 0,
      shas: [],
      aiCount: 0,
    });

  const humanAuthors = attribution.authors.filter((a) => a.commits > 0).length;

  const readings: Reading[] = [
    {
      label: "Lines of code",
      value: formatInt(totalLoc),
      unit: "estimated",
      note: `Across ${languages.length} ${
        languages.length === 1 ? "language" : "languages"
      }, derived from GitHub's byte totals at a per-language average. Bytes are exact; lines are an estimate.`,
    },
    {
      label: "Commits analysed",
      value: formatInt(commits.length),
      unit: "commits",
      note: `The most recent window. ${
        dataset.warnings.some((w) => w.includes("Analysed"))
          ? "Older history exists and is excluded, so authorship figures describe this window only."
          : "This is the full history available through the API."
      }`,
    },
    {
      label: "Contributors",
      value: formatInt(humanAuthors),
      unit: "authors",
      note: `Distinct author identities in the window, including automation accounts. ${formatInt(
        attribution.byClass.automation.commits,
      )} commits came from automation and are excluded from the authorship split.`,
    },
    {
      label: "Machine-authored lines",
      value: formatPercent(authorship.share, 1),
      unit: "of added lines",
      emphasis: true,
      note: `Computed from how code arrived: ${formatInt(
        authorship.totals.analysed,
      )} commits over ${formatInt(
        authorship.totals.additions,
      )} lines. Scored per commit, then weighted by size.`,
    },
    {
      label: "Authorship confidence",
      value: authorship.confidence,
      unit: `${formatInt(authorship.totals.analysed)} commits analysed`,
      emphasis: true,
      note:
        authorship.confidence === "low"
          ? "Little history to work with, so the figure is indicative rather than measured. The per-commit evidence is shown in full."
          : authorship.confidence === "medium"
            ? "Enough history for a stable reading, though a longer window would sharpen it."
            : "Substantial history with multiple strong signals. The estimate is well supported.",
    },
    {
      label: "Activity trend",
      value:
        trend === null
          ? "—"
          : `${trend >= 0 ? "+" : ""}${formatPercent(trend, 0)}`,
      unit: "last 12 weeks",
      note:
        trend === null
          ? "Not enough history to compare periods."
          : `${formatInt(last12Total)} commits in the last 12 weeks against ${formatInt(
              prev12Total,
            )} in the 12 before.`,
    },
    {
      label: "Commit cadence",
      value: formatInt(avgPerActiveWeek),
      unit: "per active week",
      note: `${activeWeeks} of ${weeks.length} weeks had at least one commit.`,
    },
    {
      label: "Busiest day",
      value: busiestDay.date ? formatDate(busiestDay.date) : "—",
      unit: busiestDay.count ? `${formatInt(busiestDay.count)} commits` : undefined,
      note: busiestDay.date
        ? `The single highest-volume day in the window${
            busiestDay.aiCount > 0
              ? `, with ${formatInt(busiestDay.aiCount)} declared AI commits`
              : ""
          }.`
        : "No activity in the window.",
    },
    {
      label: "Largest change",
      value: biggestCommit ? `+${formatInt(biggestCommit.additions)}` : "—",
      unit: "lines",
      note: (() => {
        if (!biggestCommit) return "No commits in the window.";
        const subject = biggestCommit.message.split("\n")[0].trim();
        if (!subject) return "No commits in the window.";
        return `"${subject.slice(0, 80)}${subject.length > 80 ? "…" : ""}"`;
      })(),
    },
    {
      label: "Repository age",
      value: formatRelative(meta.createdAt),
      unit: `since ${formatDate(meta.createdAt)}`,
      note: `Last push ${formatRelative(meta.pushedAt)}. Default branch ${meta.defaultBranch}.`,
    },
    {
      label: "Adoption",
      value: formatCompact(meta.stars),
      unit: "stars",
      note: `${formatCompact(meta.forks)} forks, ${formatInt(
        meta.openIssues,
      )} open issues, ${formatCompact(meta.sizeKb)} KB on disk.`,
    },
    {
      label: "Licence",
      value: meta.license ?? "None",
      note:
        meta.license === null
          ? "No licence file detected. Reuse rights are undefined."
          : `Declared as ${meta.license}.`,
    },
  ];

  return (
    <div className="w-full">
      <table className="w-full border-collapse">
        <caption className="sr-only">
          Repository readings with interpretation. Every figure is derived from
          the GitHub API for this repository.
        </caption>
        <thead>
          <tr className="rule-b">
            <th scope="col" className="text-left font-normal rail-label pb-2 pr-3 w-[30%]">
              Reading
            </th>
            <th scope="col" className="text-left font-normal rail-label pb-2 pr-3 w-[18%]">
              Value
            </th>
            <th scope="col" className="text-left font-normal rail-label pb-2">
              What it means
            </th>
          </tr>
        </thead>
        <tbody>
          {readings.map((r) => (
            <tr key={r.label} className="rule-b align-top">
              <th
                scope="row"
                className="text-left font-normal py-3 pr-3 text-[13px] text-ink"
              >
                {r.label}
              </th>
              <td className="py-3 pr-3">
                <div className="flex items-baseline gap-1.5 flex-wrap">
                  <span
                    className="font-mono tnum text-[15px] leading-none"
                    style={{
                      color: r.emphasis ? "var(--ai-text)" : "var(--ink)",
                    }}
                  >
                    {r.value}
                  </span>
                  {r.unit && (
                    <span className="font-mono text-[10px] text-ink-3">{r.unit}</span>
                  )}
                </div>
              </td>
              <td className="py-3 text-[12px] leading-relaxed text-ink-2 max-w-[52ch]">
                {r.note}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Author rollup */}
      {attribution.authors.length > 0 && (
        <div className="mt-6">
          <h3 className="text-[13px] font-medium text-ink mb-2">
            Authors in the window
          </h3>
          <table className="w-full border-collapse">
            <caption className="sr-only">
              Commit and line counts per author, with declared AI commits marked.
            </caption>
            <thead>
              <tr className="rule-b">
                <th scope="col" className="text-left font-normal rail-label pb-1.5 pr-3">
                  Author
                </th>
                <th scope="col" className="text-right font-normal rail-label pb-1.5 px-2">
                  Commits
                </th>
                <th scope="col" className="text-right font-normal rail-label pb-1.5 px-2 hidden sm:table-cell">
                  Added
                </th>
                <th scope="col" className="text-right font-normal rail-label pb-1.5 pl-2">
                  Declared AI
                </th>
              </tr>
            </thead>
            <tbody>
              {attribution.authors.slice(0, 12).map((a) => (
                <tr key={a.email || a.name} className="rule-b last:border-b-0">
                  <th scope="row" className="text-left font-normal py-1.5 pr-3">
                    <span className="inline-flex items-center gap-2">
                      <AuthorAvatar
                        name={a.name}
                        avatar={a.avatar}
                        login={a.login}
                      />
                      <span className="text-[13px] text-ink">{a.name}</span>
                      {a.tools.length > 0 && (
                        <span
                          className="font-mono text-[10px]"
                          style={{ color: "var(--ai-text)" }}
                        >
                          {a.tools.length} {a.tools.length === 1 ? "tool" : "tools"}
                        </span>
                      )}
                    </span>
                  </th>
                  <td className="text-right py-1.5 px-2 font-mono text-[12px] tnum text-ink">
                    {formatInt(a.commits)}
                  </td>
                  <td className="text-right py-1.5 px-2 font-mono text-[12px] tnum text-ink-2 hidden sm:table-cell">
                    {formatCompact(a.additions)}
                  </td>
                  <td className="text-right py-1.5 pl-2 font-mono text-[12px] tnum">
                    <span
                      style={{
                        color: a.aiCommits > 0 ? "var(--ai-text)" : "var(--ink-3)",
                      }}
                    >
                      {a.aiCommits > 0 ? formatInt(a.aiCommits) : "—"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * An author's avatar.
 *
 * Providers only supply an avatar when the commit's email maps to an account,
 * so many authors have none. Rather than a broken image or a generic silhouette
 * for everyone, an author without an avatar gets their initials in the
 * instrument's own type, which reads as deliberate rather than missing.
 */
function AuthorAvatar({
  name,
  avatar,
  login,
}: {
  name: string;
  avatar: string | null;
  login: string | null;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  if (avatar) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatar}
        alt=""
        width={18}
        height={18}
        loading="lazy"
        decoding="async"
        className="shrink-0"
        style={{
          borderRadius: 9,
          border: "1px solid var(--rule)",
          objectFit: "cover",
        }}
        title={login ? `${name} (@${login})` : name}
      />
    );
  }

  return (
    <span
      aria-hidden
      className="shrink-0 font-mono text-[8px] inline-flex items-center justify-center"
      title={name}
      style={{
        width: 18,
        height: 18,
        borderRadius: 9,
        border: "1px solid var(--rule)",
        background: "var(--panel)",
        color: "var(--ink-3)",
        lineHeight: 1,
      }}
    >
      {initials || "?"}
    </span>
  );
}