/**
 * Sample commit history across a repository's whole life.
 *
 * The problem this solves was measured: the newest 300 commits of
 * django/django span one month, because django commits dozens of times a week.
 * A timeline built from those 300 commits covers August to November 2026 and
 * says nothing about the fifteen years before it.
 *
 * The fix: find the repository's real age, then fetch a window of commits at
 * evenly spaced points across that age. Each window is a period. A repository
 * that is 15 years old produces periods that span 15 years, regardless of how
 * busy it is.
 *
 * Cost: one list request per period to locate the boundary, plus the window
 * itself. Six periods is about twelve requests, which is cheaper than the
 * single 300-commit fetch it replaces.
 */

import type { RawCommit } from "./attribute";

export interface HistoryWindow {
  /** Commits in this window, newest first (what the engine expects). */
  commits: RawCommit[];
  /** ISO date of the oldest commit in the window. */
  from: string;
  /** ISO date of the newest commit in the window. */
  to: string;
}

export interface SampledHistory {
  windows: HistoryWindow[];
  /** Repository creation date, ISO. */
  createdAt: string;
  /** Total commits found across all windows. */
  totalCommits: number;
}

interface SamplerOptions {
  /** How many periods to sample. Default 6. */
  periods?: number;
  /** Commits per period. Default 40. */
  perPeriod?: number;
}

/**
 * @param listCommits  fetch commits, optionally bounded by an `until` date,
 *                     newest first. Must support `until` for the sampler to
 *                     place boundaries.
 * @param createdAt    repository creation date
 */
export async function sampleHistory(
  listCommits: (args: { until?: string; limit: number }) => Promise<RawCommit[]>,
  createdAt: string,
  options: SamplerOptions = {},
): Promise<SampledHistory | null> {
  const periods = Math.max(2, options.periods ?? 6);
  const perPeriod = Math.max(10, options.perPeriod ?? 40);

  const start = new Date(createdAt).getTime();
  const end = Date.now();
  if (!Number.isFinite(start) || end - start < 1000 * 60 * 60 * 24 * 30) return null;

  const span = end - start;
  const windows: HistoryWindow[] = [];

  for (let i = 0; i < periods; i++) {
    // Boundaries run oldest to newest. Window i covers
    // [start + i/periods * span, start + (i+1)/periods * span).
    const upper = new Date(start + ((i + 1) / periods) * span).toISOString();

    // Ask for commits up to the END of this band, then keep only those at or
    // after its START. Two list calls per band would be exact, but one call
    // plus a filter is enough: the band is wide and the window is small.
    let batch: RawCommit[];
    try {
      batch = await listCommits({ until: upper, limit: perPeriod * 3 });
    } catch {
      // One unreadable band should not fail the whole timeline. Skip it, the
      // same way a sparse band is skipped.
      continue;
    }
    if (!Array.isArray(batch) || batch.length === 0) continue;

    const lower = start + (i / periods) * span;
    const inBand = batch
      .filter((c) => new Date(c.committedAt).getTime() >= lower)
      .slice(0, perPeriod);

    // A band with too few commits is not a period. Skipping it is honest:
    // reporting a period built from four commits would be noise.
    if (inBand.length < Math.min(10, perPeriod)) continue;

    windows.push({
      commits: inBand,
      from: inBand[inBand.length - 1].committedAt,
      to: inBand[0].committedAt,
    });
  }

  if (windows.length < 2) return null;

  return {
    windows,
    createdAt,
    totalCommits: windows.reduce((a, w) => a + w.commits.length, 0),
  };
}