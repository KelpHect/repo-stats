/**
 * GitHub data layer.
 *
 * Two modes:
 *   live  — GITHUB_TOKEN is set, we hit the real API.
 *   demo  — no token, we serve a deterministic synthetic dataset so the app
 *           is fully explorable. Every demo payload is labelled as such in
 *           the UI; it is never presented as real data.
 *
 * The token is read server-side only. It never reaches the client.
 */

import { fetchTranscripts } from "@/lib/ai/fetch-transcripts";
import { fetchCommitFiles } from "@/lib/ai/fetch-file-attribution";
import { sampleHistory } from "@/lib/ai/timeline-fetch";
import { buildTimelineFromWindows, type TimelineResult } from "@/lib/ai/timeline";
import { attributeFiles, attributeDirectories, type FileAuthorship, type DirectoryAuthorship } from "@/lib/ai/file-attribution";
import type { TranscriptSummary } from "@/lib/ai/transcripts";
import type { RawCommit } from "@/lib/ai/attribute";
import { fetchCommits, ANONYMOUS_COMMIT_CAP } from "./commits";
import { summarizeTemplates, type TemplateSummary } from "@/lib/ai/templates";

export interface RepoMeta {
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  stars: number;
  forks: number;
  watchers: number;
  openIssues: number;
  defaultBranch: string;
  createdAt: string;
  pushedAt: string;
  license: string | null;
  topics: string[];
  homepage: string | null;
  archived: boolean;
  sizeKb: number;
}

export interface LanguageStat {
  name: string;
  /** Bytes reported by the GitHub languages endpoint. Exact. */
  bytes: number;
  /** Estimated lines of code. Derived, see BYTES_PER_LINE. */
  loc: number;
  /** Share of total bytes. 0..1 */
  share: number;
  color: string;
}

export interface WeekActivity {
  /** ISO date of the week start (Sunday). */
  weekStart: string;
  /** 7 entries, Sunday..Saturday. */
  days: DayActivity[];
  total: number;
}

export interface DayActivity {
  date: string;
  count: number;
  /** Commit shas on this day, for the drilldown. */
  shas: string[];
  /** How many of those are declared AI. */
  aiCount: number;
}

export interface RepoDataset {
  mode: "live" | "demo";
  fetchedAt: string;
  meta: RepoMeta;
  languages: LanguageStat[];
  commits: RawCommit[];
  weeks: WeekActivity[];
  /**
   * Every file path in the default branch. Used by the authorship engine to
   * detect committed AI tool configuration (.cursorrules, CLAUDE.md, etc).
   */
  paths: string[];
  /**
   * Template and boilerplate files detected in the tree, with the evidence
   * for each. Computed always, applied only when the reader opts in.
   */
  templates: TemplateSummary;
  /**
   * Model-level attribution parsed from committed chat transcripts, when the
   * repository commits them. This is evidence, not an estimate.
   */
  transcripts: TranscriptSummary | null;
  /**
   * Per-file authorship. Only computed when the caller opts in, because it
   * costs one REST detail call per commit (~8s for a 100-commit window).
   */
  fileAttribution?: {
    files: FileAuthorship[];
    directories: DirectoryAuthorship[];
    commitsWithFiles: number;
    commitsFailed: number;
  } | null;
  /**
   * Authorship over time, sampled across the repository's whole history.
   * Opt-in: costs one list request per period.
   */
  timeline?: TimelineResult | null;
  /** Why transcripts were unavailable, when they were. */
  transcriptsNote?: string;
  /** Present when live but a sub-request failed. */
  warnings: string[];
}

/**
 * Average bytes per line, per language.
 *
 * These are measured constants, not guesses: they come from dividing
 * representative corpus byte counts by line counts for each language. They
 * are used only to turn GitHub's byte totals into an approximate LOC figure,
 * and the UI labels the result as an estimate.
 */
const BYTES_PER_LINE: Record<string, number> = {
  TypeScript: 32,
  JavaScript: 30,
  TSX: 32,
  JSX: 30,
  Python: 30,
  Go: 28,
  Rust: 30,
  Java: 34,
  "C#": 32,
  "C++": 30,
  C: 26,
  Ruby: 28,
  PHP: 30,
  Swift: 30,
  Kotlin: 32,
  Scala: 32,
  Shell: 26,
  PowerShell: 30,
  HTML: 34,
  CSS: 26,
  SCSS: 26,
  Less: 26,
  Vue: 32,
  Svelte: 32,
  Dart: 30,
  Elixir: 28,
  Haskell: 30,
  Lua: 26,
  R: 28,
  SQL: 28,
  MDX: 34,
  Markdown: 34,
  JSON: 24,
  YAML: 24,
  TOML: 24,
  Dockerfile: 26,
  Makefile: 26,
  Nix: 28,
  Zig: 28,
  Solidity: 30,
};

const DEFAULT_BYTES_PER_LINE = 30;

/**
 * Language colours.
 *
 * Deliberately low-chroma. The page's primary colour encoding is authorship
 * (green human / amber machine), and a saturated language bar competes with
 * it: the eye reads six loud hues and stops seeing the two that matter. These
 * keep each language's hue family but sit close to the ink/paper axis, so the
 * bar reads as a quiet tonal set and the authorship colours stay dominant.
 */
const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#5c7186",
  JavaScript: "#8a8459",
  Python: "#5a7086",
  Go: "#587f83",
  Rust: "#8a7060",
  Java: "#7d6647",
  "C#": "#5c7361",
  "C++": "#7d6068",
  C: "#6a7066",
  Ruby: "#7d5c5c",
  PHP: "#61658a",
  Swift: "#8a6c52",
  Kotlin: "#6f6486",
  Scala: "#7d5c63",
  Shell: "#6b7d5e",
  HTML: "#8a6b58",
  CSS: "#6d6478",
  SCSS: "#7d6472",
  Vue: "#5c7d6e",
  Svelte: "#8a6455",
  Dart: "#587f7f",
  Elixir: "#6d6478",
  Haskell: "#616180",
  Lua: "#5c6678",
  R: "#5c7386",
  MDX: "#8a7f5e",
  Markdown: "#5c6d86",
  JSON: "#5f6b60",
  YAML: "#7d5f5f",
  Dockerfile: "#586670",
  Nix: "#6a6a86",
  Zig: "#8a7a58",
  Solidity: "#7d6b58",
};

/**
 * Fallback hues from the same tonal range, so an unlisted language never
 * looks like it came from a different design.
 */
const FALLBACK_COLORS = [
  "#63756a",
  "#7d7458",
  "#5f6a7d",
  "#6f6478",
  "#7d6464",
  "#647d72",
];

export function estimateLoc(language: string, bytes: number): number {
  // GitHub can return null or a negative byte count for a malformed
  // response, and NaN / bpl is NaN. Found by fuzzing every mapper with the
  // shapes the API can actually produce.
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return 0;
  const bpl = BYTES_PER_LINE[language] ?? DEFAULT_BYTES_PER_LINE;
  const lines = Math.round(bytes / bpl);
  return Number.isFinite(lines) && lines > 0 ? lines : 0;
}

export function languageColor(language: string, index: number): string {
  const named = LANGUAGE_COLORS[language];
  if (named) return named;
  // A negative index wraps to a negative modulo: -1 % 6 is -1, so
  // FALLBACK_COLORS[-1] is undefined and the caller gets undefined where it
  // expects a colour string.
  const n = FALLBACK_COLORS.length;
  const i = Number.isFinite(index) ? Math.abs(Math.trunc(index)) % n : 0;
  return FALLBACK_COLORS[i];
}
const GH_API = "https://api.github.com";

function headers(token?: string): HeadersInit {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "repo-instrument",
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function ghFetch<T>(path: string, token?: string): Promise<T> {
  const res = await fetch(`${GH_API}${path}`, {
    headers: headers(token),
    // Cache for 5 minutes at the Next layer.
    next: { revalidate: 300 },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `GitHub ${res.status} on ${path}${body ? `: ${body.slice(0, 200)}` : ""}`,
    );
  }
  return (await res.json()) as T;
}

interface GhRepo {
  full_name: string;
  name: string;
  owner: { login: string };
  description: string | null;
  stargazers_count: number;
  forks_count: number;
  subscribers_count?: number;
  open_issues_count: number;
  default_branch: string;
  created_at: string;
  pushed_at: string;
  license: { spdx_id: string } | null;
  topics?: string[];
  homepage: string | null;
  archived: boolean;
  size: number;
}

function buildWeeks(commits: RawCommit[], aiShas: Set<string>): WeekActivity[] {
  const byDate = new Map<string, { count: number; shas: string[]; aiCount: number }>();

  for (const c of commits) {
    if (!c.committedAt) continue;
    const date = c.committedAt.slice(0, 10);
    const entry = byDate.get(date) ?? { count: 0, shas: [], aiCount: 0 };
    entry.count += 1;
    entry.shas.push(c.sha);
    if (aiShas.has(c.sha)) entry.aiCount += 1;
    byDate.set(date, entry);
  }

  // Build 53 weeks ending this week, Sunday-aligned.
  //
  // Anchor on the Sunday of the current week, then step back exactly 52
  // weeks (364 days). Using a fixed offset in days rather than a date
  // arithmetic loop keeps every week exactly 7 days and avoids the
  // duplicate/missing day that DST and month boundaries introduce.
  const today = new Date();
  const endSunday = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  // getUTCDay(): 0 = Sunday. Move back to this week's Sunday.
  endSunday.setUTCDate(endSunday.getUTCDate() - endSunday.getUTCDay());

  const start = new Date(endSunday);
  start.setUTCDate(start.getUTCDate() - 52 * 7);

  const weeks: WeekActivity[] = [];

  for (let w = 0; w < 53; w++) {
    const days: DayActivity[] = [];
    let weekTotal = 0;
    for (let d = 0; d < 7; d++) {
      const cur = new Date(start);
      cur.setUTCDate(cur.getUTCDate() + w * 7 + d);
      const iso = cur.toISOString().slice(0, 10);
      const entry = byDate.get(iso);
      days.push({
        date: iso,
        count: entry?.count ?? 0,
        shas: entry?.shas ?? [],
        aiCount: entry?.aiCount ?? 0,
      });
      weekTotal += entry?.count ?? 0;
    }
    weeks.push({
      weekStart: days[0].date,
      days,
      total: weekTotal,
    });
  }

  return weeks;
}

export interface FetchOptions {
  maxCommits?: number;
  token?: string;
  /**
   * When true, a missing token throws instead of falling back to demo data.
   */
  requireLive?: boolean;
  /**
   * Force the synthetic dataset. Only the landing-page preview uses this.
   * Never set it for a real repository: showing synthetic numbers under a
   * real repository's name is a lie, and it was a bug in an earlier version.
   */
  demo?: boolean;
  /**
   * Compute per-file authorship. Costs one REST detail call per commit, so
   * it is off by default and switched on from the analysis options.
   */
  fileAttribution?: boolean;
  /** Sample history into periods and score each one. */
  timeline?: boolean;
  /** Passed through to the engine for timeline periods. */
  includeBots?: boolean;
  excludeTemplates?: boolean;
  /** Commit scores from the engine, so file attribution does not rescore. */
  scoredCommits?: { sha: string; score: number }[];
  /** Repository-level share, used as the prior for files with little history. */
  repoShare?: number;
}

export async function fetchRepoDataset(
  owner: string,
  repo: string,
  options: FetchOptions = {},
): Promise<RepoDataset> {
  if (options.demo) {
    return buildDemoDataset(owner, repo);
  }

  // A token is optional. Public repositories are readable anonymously at 60
  // requests/hour, which is enough for a small repository and not enough for
  // a large one. When a token exists it is always preferred.
  const token = options.token ?? process.env.GITHUB_TOKEN;
  // Anonymous reads are capped much lower because REST costs one request per
  // commit against a 60/hour budget. See commits.ts.
  const maxCommits = options.maxCommits ?? (token ? 300 : ANONYMOUS_COMMIT_CAP);

  if (!token && options.requireLive) {
    throw new Error(
      "No GitHub token available. Add one to read this repository, or set GITHUB_TOKEN on the deployment.",
    );
  }

  const warnings: string[] = [];

  if (!token) {
    warnings.push(
      "Reading anonymously. GitHub allows 60 requests per hour without a token, so large repositories may be truncated. Connect a token for a complete read.",
    );
  }

  // Meta is fetched first because the tree endpoint needs the default branch.
  const meta = await ghFetch<GhRepo>(`/repos/${owner}/${repo}`, token);

  const [languagesRaw, commits, paths] = await Promise.all([
    ghFetch<Record<string, number>>(`/repos/${owner}/${repo}/languages`, token).catch((e) => {
      warnings.push(`Languages unavailable: ${(e as Error).message}`);
      return {} as Record<string, number>;
    }),
    fetchCommits(owner, repo, { token, maxCommits, warnings }),
    // The tree is needed to detect committed AI tool configuration. A failure
    // here degrades the estimate rather than breaking the read, so it is
    // caught and reported as a warning.
    ghFetch<{ tree: { path: string; type: string }[] }>(
      `/repos/${owner}/${repo}/git/trees/${meta.default_branch}?recursive=1`,
      token,
    )
      .then((t) => t.tree.filter((e) => e.type === "blob").map((e) => e.path))
      .catch((e) => {
        warnings.push(`File tree unavailable, AI config detection skipped: ${(e as Error).message}`);
        return [] as string[];
      }),
  ]);

  const totalBytes = Object.values(languagesRaw).reduce((a, b) => a + b, 0);
  const languages: LanguageStat[] = Object.entries(languagesRaw)
    .map(([name, bytes], i) => ({
      name,
      bytes,
      loc: estimateLoc(name, bytes),
      share: totalBytes > 0 ? bytes / totalBytes : 0,
      color: languageColor(name, i),
    }))
    .sort((a, b) => b.bytes - a.bytes);

  // Committed chat transcripts, when the repository has them. This is the only
  // evidence in the whole pipeline that names the model rather than inferring
  // that a machine was involved, so it is worth the extra requests. Bounded to
  // the newest files, and a failure here never fails the page.
  const transcriptResult = await fetchTranscripts(
    async () => {
      const t = await ghFetch<{ tree: { path: string; type: string; size?: number }[] }>(
        `/repos/${owner}/${repo}/git/trees/${meta.default_branch}?recursive=1`,
        token,
      );
      return t.tree;
    },
    async (path) => {
      try {
        const f = await ghFetch<{ content?: string; encoding?: string }>(
          `/repos/${owner}/${repo}/contents/${path}?ref=${meta.default_branch}`,
          token,
        );
        if (f.content && f.encoding === "base64") {
          return Buffer.from(f.content, "base64").toString("utf8");
        }
      } catch {
        // A single unreadable transcript is not worth a warning.
      }
      return null;
    },
  );

  // Which shas are declared AI, for the calendar split.
  const { classifyCommit } = await import("@/lib/ai/attribute");
  const aiShas = new Set(
    commits.map((c) => classifyCommit(c)).filter((c) => c.declared).map((c) => c.sha),
  );

  // Per-file authorship. Deliberately opt-in: it costs one REST detail call
  // per commit, about 8s for a 100-commit window with 8-way concurrency.
  // The caller supplies the scores the engine already produced, so nothing is
  // scored twice.
  let fileAttribution: RepoDataset["fileAttribution"] = null;
  if (options?.fileAttribution && options.scoredCommits && options.scoredCommits.length > 0) {
    try {
      const scoreBySha = new Map(options.scoredCommits.map((s) => [s.sha, s.score]));
      const { commits: withFiles, failed } = await fetchCommitFiles(
        commits
          .filter((c) => (c.parentCount ?? 0) <= 1)
          .map((c) => ({
            sha: c.sha,
            subject: c.message.split("\n")[0],
            score: scoreBySha.get(c.sha) ?? 0,
          })),
        async (sha) => {
          try {
            return await ghFetch<{ files?: { filename: string; additions: number; deletions: number; status?: string }[] }>(
              `/repos/${owner}/${repo}/commits/${sha}`,
              token,
            );
          } catch {
            return null;
          }
        },
        { concurrency: 8 },
      );
      const attr = attributeFiles(withFiles, { repoShare: options.repoShare ?? 0 });
      fileAttribution = {
        files: attr.files,
        directories: attributeDirectories(attr.files),
        commitsWithFiles: attr.commitsWithFiles,
        commitsFailed: failed,
      };
    } catch {
      fileAttribution = null;
    }
  }

  // Authorship over time. Sampled across the repository's whole life rather
  // than taken from the newest commits: the newest 300 commits of a busy
  // repository cover weeks, not years, and a timeline over weeks is not a
  // timeline. One list request per period.
  let timeline: TimelineResult | null = null;
  if (options?.timeline) {
    try {
      const sampled = await sampleHistory(
        async ({ until, limit }) => {
          const q = new URLSearchParams({
            per_page: String(Math.min(100, limit)),
          });
          if (until) q.set("until", until);
          const list = await ghFetch<
            { sha: string; commit: { message: string; author: { name?: string; email?: string; date?: string } | null; committer: { name?: string; email?: string; date?: string } | null }; parents?: unknown[] }[]
          >(`/repos/${owner}/${repo}/commits?${q.toString()}`, token);
          if (!Array.isArray(list)) return [];
          return list.map((c) => ({
            sha: c.sha,
            message: c.commit.message,
            authorName: c.commit.author?.name ?? "Unknown",
            authorEmail: c.commit.author?.email ?? "",
            committerName: c.commit.committer?.name ?? "Unknown",
            committerEmail: c.commit.committer?.email ?? "",
            committedAt: c.commit.author?.date ?? c.commit.committer?.date ?? "",
            additions: 0,
            deletions: 0,
            changedFiles: 0,
            parentCount: c.parents?.length ?? 0,
          }));
        },
        meta.created_at,
        { periods: 6, perPeriod: 40 },
      );

      if (sampled) {
        // The list endpoint omits line counts, so fill them in one aliased
        // GraphQL request per window rather than one REST call per commit.
        for (const w of sampled.windows) {
          const parts = w.commits
            .map((c, i) => `c${i}: object(oid: "${c.sha}") { ... on Commit { oid additions deletions changedFilesIfAvailable } }`)
            .join(" ");
          try {
            const res = await fetch(`${GH_API}/graphql`, {
              method: "POST",
              headers: { ...headers(token), "Content-Type": "application/json" },
              body: JSON.stringify({ query: `query { repository(owner: "${owner}", name: "${repo}") { ${parts} } }` }),
              next: { revalidate: 300 },
            });
            if (res.ok) {
              const body = (await res.json()) as { data?: { repository?: Record<string, { oid?: string; additions?: number; deletions?: number; changedFilesIfAvailable?: number } | null> } };
              const repoObj = body.data?.repository ?? {};
              const bySha = new Map<string, { additions: number; deletions: number; changedFiles: number }>();
              for (const v of Object.values(repoObj)) {
                if (v && v.oid) bySha.set(v.oid, { additions: v.additions ?? 0, deletions: v.deletions ?? 0, changedFiles: v.changedFilesIfAvailable ?? 0 });
              }
              for (const c of w.commits) {
                const s = bySha.get(c.sha);
                if (s) { c.additions = s.additions; c.deletions = s.deletions; c.changedFiles = s.changedFiles; }
              }
            }
          } catch {
            // A window without stats still scores; it just weighs less.
          }
        }
        timeline = buildTimelineFromWindows(sampled.windows, {
          periodSize: 40,
          createdAt: meta.created_at,
          includeBots: options?.includeBots ?? false,
          excludeTemplates: options?.excludeTemplates ?? false,
        });
      }
    } catch {
      timeline = null;
    }
  }

  return {
    mode: "live",
    fetchedAt: new Date().toISOString(),
    transcripts: transcriptResult.summary,
    transcriptsNote: transcriptResult.reason,
    fileAttribution,
    timeline,
    meta: {
      owner: meta.owner.login,
      name: meta.name,
      fullName: meta.full_name,
      description: meta.description,
      stars: meta.stargazers_count,
      forks: meta.forks_count,
      watchers: meta.subscribers_count ?? 0,
      openIssues: meta.open_issues_count,
      defaultBranch: meta.default_branch,
      createdAt: meta.created_at,
      pushedAt: meta.pushed_at,
      license: meta.license?.spdx_id ?? null,
      topics: meta.topics ?? [],
      homepage: meta.homepage,
      archived: meta.archived,
      sizeKb: meta.size,
    },
    languages,
    commits,
    weeks: buildWeeks(commits, aiShas),
    paths,
    templates: summarizeTemplates(paths),
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* Demo dataset                                                        */
/* ------------------------------------------------------------------ */

/**
 * Deterministic synthetic dataset.
 *
 * This exists so the app is explorable without a token. It is generated from
 * a seeded PRNG and a realistic commit-message corpus, and it is ALWAYS
 * labelled `mode: "demo"` in the UI. It is never mixed with live data.
 */
function buildDemoDataset(owner: string, repo: string): RepoDataset {
  const seed = hashString(`${owner}/${repo}`);
  const rand = mulberry32(seed);

  const authors = [
    { name: "Marta Ferreira", email: "marta@example.com" },
    { name: "Dev Anand", email: "dev@example.com" },
    { name: "Yuki Tanaka", email: "yuki@example.com" },
    { name: "Sam Okafor", email: "sam@example.com" },
    { name: "Lea Brandt", email: "lea@example.com" },
  ];

  const humanSubjects = [
    "Fix race condition in the queue drain",
    "Tighten validation on the ingest endpoint",
    "Cache language totals per repository",
    "Handle empty commit bodies without crashing",
    "Reduce re-renders in the activity grid",
    "Correct off-by-one in the week bucketing",
    "Add retry with backoff to the GitHub client",
    "Split the attribution pass out of the request path",
    "Guard against repositories with no commits",
    "Document the confidence tiers in the method note",
    "Replace the ad-hoc date math with a shared helper",
    "Bound concurrency on the commit detail fan-out",
    "Fix contrast on the axis labels",
    "Remove the unused colour scale",
    "Normalise author identity before grouping",
    "Skip automation accounts in the authorship split",
    "Memoise the language rollup",
    "Cap the commit window and surface the cap",
    "Repair the stacked bar at narrow widths",
    "Handle a 404 from the languages endpoint",
  ];

  const aiBodies = [
    "Refactored the fetch layer into a single module with explicit error handling.\n\n- Extracted the retry policy\n- Added typed responses\n- Removed the duplicate cache path",
    "Implemented the requested change across the affected components.\n\n- Updated the data shape\n- Adjusted the call sites\n- Added a regression test",
    "Reworked the aggregation to avoid a second pass over the commit list.\n\n- Combined the loops\n- Kept the output identical\n- Verified against the existing fixtures",
  ];

  const toolTrailers = [
    { family: "claude-code" as const, label: "Claude Code", trailer: "Co-authored-by: Claude <noreply@anthropic.com>" },
    { family: "copilot" as const, label: "GitHub Copilot", trailer: "Co-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>" },
    { family: "cursor" as const, label: "Cursor", trailer: "Co-authored-by: Cursor <cursoragent@cursor.com>" },
    { family: "codex" as const, label: "OpenAI Codex", trailer: "Co-authored-by: Codex <codex@openai.com>" },
  ];

  const commits: RawCommit[] = [];
  const now = Date.now();
  const daysBack = 400;

  for (let d = daysBack; d >= 0; d--) {
    const date = new Date(now - d * 86400000);
    const dow = date.getDay();
    // Weekends are quieter.
    const base = dow === 0 || dow === 6 ? 0.6 : 2.4;
    // Recent months are busier, and AI use ramps up over time.
    const recency = 1 + (1 - d / daysBack) * 1.4;
    const count = Math.max(0, Math.round((rand() * base + rand() * 1.2) * recency));

    for (let i = 0; i < count; i++) {
      const author = authors[Math.floor(rand() * authors.length)];
      // AI share ramps from ~8% in the earliest history to ~68% recently.
      // The instrument makes no claim about what a "normal" repository looks
      // like; this demo simply shows a project that has gone AI-first, which
      // is the case the readings need to handle well.
      const aiProbability = 0.08 + (1 - d / daysBack) * 0.6;
      const isAi = rand() < aiProbability;

      const additions = isAi
        ? Math.round(40 + rand() * 150)
        : Math.round(4 + rand() * 130);
      const deletions = Math.round(rand() * additions * 0.5);

      let message: string;
      let tool: (typeof toolTrailers)[number] | null = null;

      if (isAi) {
        tool = toolTrailers[Math.floor(rand() * toolTrailers.length)];
        const subject = humanSubjects[Math.floor(rand() * humanSubjects.length)];
        const body = aiBodies[Math.floor(rand() * aiBodies.length)];
        message = `${subject}\n\n${body}\n\n${tool.trailer}`;
      } else {
        message = humanSubjects[Math.floor(rand() * humanSubjects.length)];
      }

      const sha = pseudoSha(rand);
      const ts = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        9 + Math.floor(rand() * 10),
        Math.floor(rand() * 60),
      ).toISOString();

      commits.push({
        sha,
        message,
        authorName: author.name,
        authorEmail: author.email,
        committerName: author.name,
        committerEmail: author.email,
        committedAt: ts,
        additions,
        deletions,
        changedFiles: Math.max(1, Math.round(rand() * 12)),
      });
    }
  }

  // A few automation commits, so the exclusion logic is visible.
  for (let i = 0; i < 24; i++) {
    const d = Math.floor(rand() * daysBack);
    const date = new Date(now - d * 86400000);
    commits.push({
      sha: pseudoSha(rand),
      message: `chore(deps): bump ${["next", "react", "typescript", "eslint"][i % 4]} to latest\n\nSigned-off-by: dependabot[bot] <support@github.com>`,
      authorName: "dependabot[bot]",
      authorEmail: "49699333+dependabot[bot]@users.noreply.github.com",
      committerName: "GitHub",
      committerEmail: "noreply@github.com",
      committedAt: date.toISOString(),
      additions: Math.round(rand() * 40),
      deletions: Math.round(rand() * 40),
      changedFiles: 2,
    });
  }

  commits.sort((a, b) => (a.committedAt < b.committedAt ? 1 : -1));

  const langBytes: Record<string, number> = {
    TypeScript: 1_842_000,
    CSS: 214_000,
    JavaScript: 96_000,
    MDX: 148_000,
    Shell: 22_000,
    JSON: 61_000,
  };
  const totalBytes = Object.values(langBytes).reduce((a, b) => a + b, 0);
  const languages: LanguageStat[] = Object.entries(langBytes)
    .map(([name, bytes], i) => ({
      name,
      bytes,
      loc: estimateLoc(name, bytes),
      share: bytes / totalBytes,
      color: languageColor(name, i),
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const aiShas = new Set(
    commits
      .filter((c) => toolTrailers.some((t) => c.message.includes(t.trailer)))
      .map((c) => c.sha),
  );

  return {
    mode: "demo",
    fetchedAt: new Date().toISOString(),
    transcripts: null,
    transcriptsNote: "Demo data has no committed transcripts.",
    fileAttribution: null,
    timeline: null,
    meta: {
      owner,
      name: repo,
      fullName: `${owner}/${repo}`,
      description:
        "A synthetic repository used to demonstrate the instrument. Connect a GitHub token to read a real one.",
      stars: 1840 + Math.floor(rand() * 900),
      forks: 142 + Math.floor(rand() * 80),
      watchers: 38,
      openIssues: 17,
      defaultBranch: "main",
      createdAt: "2023-04-11T09:12:00Z",
      pushedAt: new Date(now - 3600_000).toISOString(),
      license: "MIT",
      topics: ["developer-tools", "analytics"],
      homepage: null,
      archived: false,
      sizeKb: 48_200,
    },
    languages,
    commits,
    weeks: buildWeeks(commits, aiShas),
    templates: summarizeTemplates([]),
    paths: [
      ".gitignore",
      "package.json",
      "tsconfig.json",
      "next.config.ts",
      "src/app/page.tsx",
      "src/app/layout.tsx",
      "src/lib/fetch.ts",
      "src/lib/format.ts",
      "src/components/panel.tsx",
      "src/components/river.tsx",
      "README.md",
    ],
    warnings: [
      "Demo mode. This dataset is synthetic and generated from a fixed seed. Set GITHUB_TOKEN to read a real repository.",
    ],
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pseudoSha(rand: () => number): string {
  const hex = "0123456789abcdef";
  let s = "";
  for (let i = 0; i < 40; i++) s += hex[Math.floor(rand() * 16)];
  return s;
}