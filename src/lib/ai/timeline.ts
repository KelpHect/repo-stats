/**
 * Authorship over time.
 *
 * Every reading so far answers one question about one window: what share of
 * this repository was machine-written. That is a single number for something
 * that changes. A repository can be entirely human for six years and then be
 * taken over by an agent in a month, and a single share reports the average of
 * those two facts, which describes neither.
 *
 * This splits the commit history into periods and scores each one with the same
 * engine, so the report can say "human until March 2025, then machine" instead
 * of "47%".
 *
 * Two design decisions matter:
 *
 *   1. Periods are SAMPLED across the repository's whole history, not sliced
 *      from the newest commits. This was measured and the first version was
 *      wrong: taking the newest 300 commits of django/django covers one month,
 *      because django commits dozens of times a week. A timeline over one month
 *      is not a timeline. The fetch layer grabs a window of commits at evenly
 *      spaced points in history, so a 15-year repository produces periods that
 *      actually span 15 years.
 *
 *   2. The engine's repo-level signals (velocity, output per day, history
 *      compression) are computed per period, so a period is scored the way a
 *      repository is. That is the honest reading: "if this period were the
 *      whole repository, what would the engine say?"
 */

import { analyzeAiAuthorship, type AiAuthorshipResult } from "./engine";
import type { RawCommit } from "./attribute";

export interface PeriodAuthorship {
  /** 1-based index of this period, oldest first. */
  index: number;
  /** First and last commit dates in the period, ISO. */
  from: string;
  to: string;
  /** Commits in the period. */
  commits: number;
  /** Lines added in the period. */
  additions: number;
  /** Machine-authored share for this period alone, 0..1. */
  share: number;
  confidence: AiAuthorshipResult["confidence"];
  /** The engine result, kept so the UI can show why. */
  result: AiAuthorshipResult;
}

export interface TimelineResult {
  periods: PeriodAuthorship[];
  /** Commits per period actually used. */
  periodSize: number;
  /**
   * The first period whose share crosses the machine threshold and stays
   * above it, or null when the repository never crosses it.
   */
  takeoverIndex: number | null;
  /** ISO date of the first commit in the takeover period. */
  takeoverAt: string | null;
  /** Share before and after the takeover, when there is one. */
  before: number | null;
  after: number | null;
}

interface TimelineOptions {
  /** Target commits per period. Default 40. */
  periodSize?: number;
  /** Minimum periods to attempt. Below this, a timeline is meaningless. */
  minPeriods?: number;
  /** Share at or above which a period counts as machine-dominated. */
  machineThreshold?: number;
  /** Passed through to the engine. */
  paths?: string[];
  createdAt?: string;
  includeBots?: boolean;
  excludeTemplates?: boolean;
}

/**
 * Build a timeline from a commit list.
 *
 * Pure: takes commits, returns periods. No I/O.
 *
 * Commits are sorted oldest-first, then sliced. The engine expects newest-first
 * (it reads gaps backwards), so each slice is reversed before scoring.
 */
export function buildTimeline(
  commits: RawCommit[],
  options: TimelineOptions = {},
): TimelineResult | null {
  return buildTimelineFromWindows([{ commits }], options);
}

/**
 * Build a timeline from pre-sampled windows.
 *
 * Preferred over the flat-list form when the caller sampled history: the
 * sampler skips bands that are too sparse, so a flat list is not a clean
 * multiple of the period size and re-slicing would silently merge two periods
 * into one.
 */
export function buildTimelineFromWindows(
  windows: { commits: RawCommit[] }[],
  options: TimelineOptions = {},
): TimelineResult | null {
  const periodSize = options.periodSize ?? 40;
  const minPeriods = options.minPeriods ?? 3;
  const threshold = options.machineThreshold ?? 0.6;

  const periods: PeriodAuthorship[] = [];
  let index = 0;

  for (const w of windows) {
    // Merge commits aggregate work authored elsewhere; they are excluded from
    // scoring everywhere else, so they must not define period boundaries either.
    const usable = w.commits
      .filter((c) => (c.parentCount ?? 0) <= 1)
      .slice()
      .sort((a, b) => new Date(a.committedAt).getTime() - new Date(b.committedAt).getTime());

    if (usable.length < Math.min(10, periodSize)) continue;

    // The engine reads newest-first.
    const newestFirst = usable.slice().reverse();

    const result = analyzeAiAuthorship({
      commits: newestFirst,
      paths: options.paths ?? [],
      createdAt: options.createdAt,
      includeBots: options.includeBots ?? false,
      excludeTemplates: options.excludeTemplates ?? false,
    });

    index++;
    periods.push({
      index,
      from: usable[0].committedAt,
      to: usable[usable.length - 1].committedAt,
      commits: usable.length,
      // Fuzzing showed negative additions flowing straight through to the
      // period total. The engine sanitises its own copy; this is a separate
      // rollup over the same untrusted input.
      additions: usable.reduce((a, c) => a + (Number.isFinite(c.additions) && c.additions > 0 ? c.additions : 0), 0),
      share: result.share,
      confidence: result.confidence,
      result,
    });
  }

  if (periods.length < minPeriods) return null;

  // Takeover: the first period at or above the threshold that is not followed
  // by a return below it. A single machine-dominated period in the middle of a
  // human history is a burst, not a takeover, and should not be reported as one.
  //
  // The first period is never a takeover, and this was measured rather than
  // assumed. JuDFTteam/aiida-jutools opens with "Initial commit" and "Add
  // general structure" on the same day, which the engine correctly reads as
  // bulk arrival, so its first period scores 60%. That is a scaffold import,
  // not an adoption: there was nothing before it to be taken over. Reporting
  // it would put a takeover date at the repository's creation, which is
  // always wrong.
  let takeoverIndex: number | null = null;
  for (let i = 1; i < periods.length; i++) {
    if (periods[i].share < threshold) continue;
    const rest = periods.slice(i);
    const sustained = rest.filter((p) => p.share >= threshold).length / rest.length;
    if (sustained >= 0.6) { takeoverIndex = i; break; }
  }

  const before =
    takeoverIndex !== null && takeoverIndex > 0
      ? periods.slice(0, takeoverIndex).reduce((a, p) => a + p.share, 0) / takeoverIndex
      : null;
  const after =
    takeoverIndex !== null
      ? periods.slice(takeoverIndex).reduce((a, p) => a + p.share, 0) /
        (periods.length - takeoverIndex)
      : null;

  return {
    periods,
    periodSize,
    takeoverIndex,
    takeoverAt: takeoverIndex !== null ? periods[takeoverIndex].from : null,
    before,
    after,
  };
}