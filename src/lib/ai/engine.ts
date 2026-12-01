/**
 * AI authorship engine.
 *
 * The previous version of this file was wrong, and the reason is worth
 * recording so it does not come back.
 *
 * It looked for AI involvement in commit *metadata*: `Co-authored-by`
 * trailers, bot identities, "Generated with" declarations. That works for
 * developers who commit through a tool that writes trailers. It does not work
 * for the far more common case: someone prompting an assistant, pasting the
 * result, and committing it under their own name with the message "update".
 *
 * Ground truth: ifilex/retrocraft. A repository that is entirely AI-written.
 * It contains zero trailers, zero AI phrases, 4.96% comment density, and 0.19
 * JSDoc blocks per function. Every classic "AI tell" is absent. The old engine
 * read it as 1% declared / 36% inferred.
 *
 * What that repository *does* have is arithmetic:
 *
 *   commit 1  "Initial commit"    201 lines,   1 file,  0 deletions
 *   commit 2  "update"         13,003 lines,  34 files,  0 deletions
 *
 * 95 seconds apart. 137 lines per second. A commit message of six characters
 * describing thirteen thousand lines. Thirty-four files created whole, none
 * of them revised.
 *
 * That is the signature. Human work is iterative: it arrives in pieces, it
 * gets deleted and rewritten, and the commit message tends to scale with the
 * size of the change. Machine work arrives complete.
 *
 * So this engine scores *how the code arrived in the repository*, not what
 * style it is written in. Style signals are kept but weighted low, because the
 * ground-truth repository proves they are unreliable.
 *
 * The output is line-weighted, because "how much AI was used" means "how many
 * lines did AI write", and it can reach 100%.
 */

/* ------------------------------------------------------------------ */
/* Signals measured and rejected                                       */
/* ------------------------------------------------------------------ */

/**
 * Five signals were built, measured against real repositories, and removed.
 * They are recorded here so nobody rebuilds them.
 *
 *   whole-project burst (files touched)
 *     human p50 1-4 files, AI p50 4. Human 2-43% of commits touch 10+,
 *     AI 10%. Overlapping. Scored ordinary feature work as machine output.
 *
 *   file revision (how often each file is edited)
 *     Human repos span 4%-96% of files touched exactly once. AI sits inside
 *     that range. No separation.
 *
 *   message uniformity (capitalisation, punctuation, length variance)
 *     Human nodejs/node scored 1.00, identical to AI. No separation.
 *
 *   output consistency (interquartile ratio of commit sizes)
 *     Human got 4.6, AI 4.0. No separation.
 *
 *   style discontinuity (stylometric distance between two points in time)
 *     AI repos 0.267, human repos split at an arbitrary pre-LLM date 0.293.
 *     AI scored LOWER than human. The measure tracks drift, not authorship.
 *
 * The pattern: signals about *how much arrived at once* work. Signals about
 * *shape* or *style* do not, because human and machine output overlap almost
 * completely on those axes.
 */

import type { RawCommit } from "./attribute";
import type { TranscriptSummary } from "./transcripts";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type SignalStrength = "definitive" | "strong" | "moderate" | "weak";

export interface SignalFinding {
  id: string;
  name: string;
  strength: SignalStrength;
  /** 0..1 contribution of this signal to the commit's score. */
  score: number;
  /** Human-readable evidence, with the actual numbers. */
  detail: string;
}

export interface CommitAnalysis {
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  committedAt: string;
  additions: number;
  deletions: number;
  files: number;
  /** Seconds since the previous commit in the window. */
  gapSeconds: number;
  /** 0..1 — probability this commit's content was machine-authored. */
  score: number;
  /** Signals that fired for this commit. */
  signals: SignalFinding[];
  /** True when this commit is excluded from the authorship weighting. */
  excluded: boolean;
  /** Why it was excluded, when it was. */
  excludedReason?: string;
}

export interface RepoSignal {
  id: string;
  name: string;
  strength: SignalStrength;
  detail: string;
  /** How much this moved the final estimate, in percentage points. */
  impact: number;
}

export interface AiAuthorshipResult {
  /**
   * Line-weighted share of the codebase attributable to AI, 0..1.
   * This is the headline number and it can reach 1.
   */
  share: number;
  /** Confidence in the estimate. */
  confidence: "low" | "medium" | "high";
  /** Per-commit analysis, newest first. */
  commits: CommitAnalysis[];
  /** Repository-level signals. */
  signals: RepoSignal[];
  /** Metadata-declared AI, kept as a separate sub-finding. */
  declared: {
    share: number;
    commits: number;
    tools: string[];
  };
  /** Totals used to weight the estimate. */
  totals: {
    commits: number;
    analysed: number;
    additions: number;
    deletions: number;
    /** Wall-clock span of the analysed history, in seconds. */
    spanSeconds: number;
  };
  /** Caveats the reader must see. */
  caveats: string[];
  /**
   * Automation commits found, by kind. Always populated, whether or not they
   * were included in the estimate, so the UI can show what was skipped.
   */
  bots: {
    total: number;
    additions: number;
    byKind: Record<BotKind, number>;
  };
}

/* ------------------------------------------------------------------ */
/* Tuning constants                                                    */
/* ------------------------------------------------------------------ */

/**
 * Sustained human authoring rate, in lines per second.
 *
 * This is the reference point the velocity curve is anchored to, and getting
 * it right matters more than any other constant here.
 *
 * It is NOT a typing speed. Nobody writes 400 lines of Vulkan descriptor-set
 * management in one sitting; they write it, test it, debug it, and rewrite it
 * over hours. The figure that matters is lines of *committed, working* code
 * per second of wall-clock, including the thinking.
 *
 * The floor scales with commit size, because the two regimes are genuinely
 * different:
 *
 *   Small commits (under ~200 lines) are ordinary human work. A contributor
 *   writing 189 lines of Rust in six minutes is doing their job, not pasting
 *   from a model. Measured on rust-lang/rust, which produced false positives
 *   at a flat 0.05 floor.
 *
 *   Large commits are where the signal lives. Nobody authors 2,000 lines in
 *   ten minutes by hand; an agent does it routinely.
 *
 * So the floor is interpolated between these two anchors on commit size.
 */
const HUMAN_RATE_SMALL_COMMIT = 0.6; // lines/sec, under 200 lines
const HUMAN_RATE_LARGE_COMMIT = 0.08; // lines/sec, over 2,000 lines
const SMALL_COMMIT_LINES = 200;
const LARGE_COMMIT_LINES = 2000;

/**
 * Lines per second at which a commit is treated as certainly machine-written.
 * 5 lines/second sustained means a 400-line commit every 80 seconds, which is
 * an agent, not a person.
 */
const PASTE_LINES_PER_SECOND = 5;

/**
 * The human authoring floor for a commit of this size.
 *
 * Interpolated on a log scale between the small-commit and large-commit
 * anchors, so a 200-line commit is judged against ordinary human output and a
 * 2,000-line commit is judged against what a person can plausibly produce.
 */
function humanRateFloor(additions: number): number {
  if (additions <= SMALL_COMMIT_LINES) return HUMAN_RATE_SMALL_COMMIT;
  if (additions >= LARGE_COMMIT_LINES) return HUMAN_RATE_LARGE_COMMIT;
  const t =
    (Math.log10(additions) - Math.log10(SMALL_COMMIT_LINES)) /
    (Math.log10(LARGE_COMMIT_LINES) - Math.log10(SMALL_COMMIT_LINES));
  return (
    HUMAN_RATE_SMALL_COMMIT +
    (HUMAN_RATE_LARGE_COMMIT - HUMAN_RATE_SMALL_COMMIT) * t
  );
}

/**
 * Minimum gap for velocity to mean anything, in seconds.
 *
 * Two commits sharing a timestamp produce a gap of zero and therefore an
 * infinite rate. That happens constantly in real repositories: rebases,
 * batch pushes, and CI squashes all collapse timestamps. Treating it as
 * evidence of pasting is wrong, so below this threshold velocity is not
 * scored at all.
 */
const MIN_VELOCITY_GAP_SECONDS = 60;

/**
 * Commits below this size are too small for the *size-based* signals to mean
 * anything. Velocity is different: a 60-line commit in three minutes is still
 * 0.33 lines/second, which is above the human authoring floor, and small
 * commits are where an agent's steady output shows most clearly.
 */
const MIN_MEANINGFUL_ADDITIONS = 180;

/** Velocity is meaningful from this size up. */
const MIN_VELOCITY_ADDITIONS = 40;

/** A commit touching more files than this in one go is a burst. */
const BURST_FILE_COUNT = 8;

/**
 * AI tool configuration files and directories.
 *
 * Presence is evidence that AI tooling was used in the repository. It is not
 * evidence of *how much* code was AI-written, so it raises a floor rather
 * than the estimate itself.
 *
 * Every path here was checked against the vendor's own documentation. Paths
 * that could not be confirmed are marked `unverified` and are reported but do
 * not raise the floor, so a guess never inflates a number.
 *
 * Two entries are deliberately excluded despite looking like AI markers:
 *
 *   AGENTS.md  — Next.js 16 writes and rewrites this file itself
 *                (`<!-- BEGIN:nextjs-agent-rules -->`). Scoring it would make
 *                every Next.js project look AI-configured.
 *   llms.txt   — a documentation convention from llmstxt.org, not a coding
 *                tool's config. Included at low confidence only.
 */
interface ConfigSignature {
  pattern: RegExp;
  tool: string;
  /** False when the path could not be confirmed against vendor docs. */
  verified: boolean;
}

const AI_CONFIG_PATHS: ConfigSignature[] = [
  // Cursor
  { pattern: /(^|\/)\.cursorrules$/i, tool: "Cursor", verified: true },
  { pattern: /(^|\/)\.cursor\/rules\/[^/]+\.mdc$/i, tool: "Cursor", verified: true },
  { pattern: /(^|\/)\.cursorignore$/i, tool: "Cursor", verified: true },
  { pattern: /(^|\/)\.cursorindexingignore$/i, tool: "Cursor", verified: true },
  // Claude Code
  { pattern: /(^|\/)CLAUDE\.md$/i, tool: "Claude Code", verified: true },
  { pattern: /(^|\/)\.claude\/settings\.json$/i, tool: "Claude Code", verified: true },
  { pattern: /(^|\/)\.claude\/agents\//i, tool: "Claude Code", verified: true },
  { pattern: /(^|\/)\.claude\/commands\//i, tool: "Claude Code", verified: true },
  // GitHub Copilot
  { pattern: /(^|\/)\.github\/copilot-instructions\.md$/i, tool: "GitHub Copilot", verified: true },
  { pattern: /(^|\/)\.github\/instructions\/[^/]+\.instructions\.md$/i, tool: "GitHub Copilot", verified: true },
  { pattern: /(^|\/)\.github\/prompts\/[^/]+\.prompt\.md$/i, tool: "GitHub Copilot", verified: true },
  { pattern: /(^|\/)\.github\/chatmodes\//i, tool: "GitHub Copilot", verified: true },
  // Aider
  { pattern: /(^|\/)\.aider\.conf\.ya?ml$/i, tool: "Aider", verified: true },
  { pattern: /(^|\/)\.aider\.chat\.history\.md$/i, tool: "Aider", verified: true },
  { pattern: /(^|\/)\.aider\.input\.history$/i, tool: "Aider", verified: true },
  { pattern: /(^|\/)\.aiderignore$/i, tool: "Aider", verified: true },
  // Windsurf / Devin Desktop
  { pattern: /(^|\/)\.windsurfrules$/i, tool: "Windsurf", verified: true },
  { pattern: /(^|\/)\.windsurf\/rules\//i, tool: "Windsurf", verified: true },
  // A committed .devin/ workspace is an agent working directory: MCP
  // servers, skills, hooks, project-context scripts. Not a config file a
  // human would author - it is the agent own scaffolding, checked in.
  // Matching only .devin/rules/ missed all of it. Verified against a real
  // repository that commits .devin/mcp_config.json, .devin/skills/*/SKILL.md
  // and .devin/hooks.v1.json.
  { pattern: /(^|\/)\.devin\//i, tool: "Devin", verified: true },
  // Committed agent workspaces generally. These are the strongest in-repo
  // evidence there is: the directory literally contains the prompts.
  { pattern: /(^|\/)\.claude\/(?!settings\.json)/i, tool: "Claude Code", verified: true },
  { pattern: /(^|\/)\.specstory\//i, tool: "SpecStory", verified: true },
  { pattern: /(^|\/)\.aider\.chat\.history\.md$/i, tool: "Aider", verified: true },
  { pattern: /(^|\/)\.continue\/(sessions|history)\//i, tool: "Continue", verified: true },
  { pattern: /(^|\/)\.cursor\/(chats|composer)\//i, tool: "Cursor", verified: true },
  { pattern: /(^|\/)\.codex\//i, tool: "OpenAI Codex", verified: true },
  { pattern: /(^|\/)\.gemini\//i, tool: "Gemini CLI", verified: true },
  { pattern: /(^|\/)\.amp\//i, tool: "Amp", verified: true },
  { pattern: /(^|\/)\.opencode\//i, tool: "OpenCode", verified: true },
  { pattern: /(^|\/)\.goose\//i, tool: "Goose", verified: true },
  { pattern: /(^|\/)\.factory\//i, tool: "Factory", verified: true },
  { pattern: /(^|\/)\.crush\//i, tool: "Crush", verified: true },
  { pattern: /(^|\/)\.kiro\/(specs|steering)\//i, tool: "Kiro", verified: true },
  { pattern: /(^|\/)\.amazonq\/rules\/memory-bank\//i, tool: "Amazon Q", verified: true },
  // Continue
  { pattern: /(^|\/)\.continue\/config\.(json|ya?ml)$/i, tool: "Continue", verified: true },
  { pattern: /(^|\/)\.continue\/rules\//i, tool: "Continue", verified: true },
  // Cline
  { pattern: /(^|\/)\.clinerules$/i, tool: "Cline", verified: true },
  { pattern: /(^|\/)\.clinerules\//i, tool: "Cline", verified: true },
  // Roo Code
  { pattern: /(^|\/)\.roo\/rules\//i, tool: "Roo Code", verified: true },
  { pattern: /(^|\/)\.roomodes$/i, tool: "Roo Code", verified: true },
  // Kiro
  { pattern: /(^|\/)\.kiro\/steering\//i, tool: "Kiro", verified: true },
  { pattern: /(^|\/)\.kiro\/specs\//i, tool: "Kiro", verified: true },
  // JetBrains AI
  { pattern: /(^|\/)\.aiassistant\/rules\/[^/]+\.md$/i, tool: "JetBrains AI", verified: true },
  // SpecStory — committed chat history is the strongest marker there is
  { pattern: /(^|\/)\.specstory\/history\//i, tool: "SpecStory", verified: true },
  // Qodo
  { pattern: /(^|\/)\.pr_agent\.toml$/i, tool: "Qodo", verified: true },
  // Amazon Q
  { pattern: /(^|\/)\.amazonq\/rules\//i, tool: "Amazon Q", verified: true },
  // OpenHands
  { pattern: /(^|\/)\.openhands\//i, tool: "OpenHands", verified: true },
  // Augment
  { pattern: /(^|\/)\.augment\/rules\//i, tool: "Augment", verified: true },
  // Unverified: reported, but does not raise the floor.
  { pattern: /(^|\/)\.sourcegraph\//i, tool: "Sourcegraph Cody", verified: false },
  { pattern: /(^|\/)\.trae\//i, tool: "Trae", verified: false },
  { pattern: /(^|\/)llms\.txt$/i, tool: "llms.txt", verified: false },
];

/** Commit subjects that indicate iteration rather than generation. */
const ITERATION_SUBJECT_RE =
  /\b(fix|fixed|fixes|hotfix|bug|revert|patch|tweak|adjust|correct|typo|oops|again|retry|attempt|wip|cleanup|clean up|refactor|rename|move|tidy)\b/i;

/** Commit subjects that indicate a bulk import or scaffold. */
const IMPORT_SUBJECT_RE =
  /\b(initial commit|init|initial|first commit|scaffold|bootstrap|import|migrate|migration|vendor|dump|snapshot|sync)\b/i;

/**
 * Commit subjects that indicate a release or version bump.
 *
 * Release commits frequently bundle built artifacts: a `dist/` directory, a
 * bundled `jquery.js`, a compiled `vendor/` tree. Those additions are
 * generated by a build tool from source that was authored earlier, so they
 * carry the same arithmetic as machine-written code while being nothing of
 * the sort.
 *
 * Measured on jquery/jquery: "Release: 4.0.0" adds 66,141 lines across 19
 * files with 45 deletions, which scored 79% before this exclusion existed.
 */
const RELEASE_SUBJECT_RE =
  /^(release|v?\d+\.\d+\.\d+|chore\(release\)|chore: release|version bump|bump version|prepare (release|v\d)|publish|deploy|build:? |dist:? )/i;

/**
 * Paths that are build output rather than authored source.
 *
 * Used to detect when a commit is mostly touching generated files, which is
 * the real tell for a release or build commit.
 */
const GENERATED_PATH_RE =
  /(^|\/)(dist|build|out|target|vendor|node_modules|\.next|coverage|public\/assets)\/|\.(min\.js|min\.css|bundle\.js|map)$/i;

/* ------------------------------------------------------------------ */
/* Signal implementations                                              */
/* ------------------------------------------------------------------ */

function clamp01(n: number): number {
  // Math.max(0, NaN) is NaN, so NaN has to be handled explicitly or it
  // propagates through every downstream calculation.
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/**
 * Coerce an untrusted number to a finite, non-negative value.
 *
 * The engine reads from a remote API, so every numeric field is untrusted:
 * a malformed response can carry null, NaN, Infinity or a negative count.
 * Found by adversarial testing, which produced totals.additions = -50,
 * totals.additions = NaN, share = NaN and gapSeconds = NaN from inputs the
 * API can actually return.
 *
 * Sanitising at the boundary is better than guarding each arithmetic site:
 * one place to be correct, and every downstream calculation is then safe.
 */
function finite(n: unknown, fallback = 0): number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 *
 * This is the strongest single signal. A human cannot author thousands of
 * lines between two commits minutes apart; an assistant can, and the paste
 * that follows takes no time at all.
 *
 * Scored on a log curve so that the difference between 0.5 and 5 lines/second
 * matters as much as the difference between 50 and 500.
 */
function velocityScore(
  additions: number,
  gapSeconds: number,
  isFirstCommit = false,
): number {
  if (additions < MIN_VELOCITY_ADDITIONS) return 0;
  // A gap under a minute is usually a timestamp artefact (rebase, batch push,
  // squash) rather than a measurement of authoring speed. The exception is a
  // repository's first commit, where the gap is measured from repo creation
  // and is the only evidence available.
  if (!isFirstCommit && gapSeconds < MIN_VELOCITY_GAP_SECONDS) return 0;

  const rate = additions / gapSeconds;
  const floor = humanRateFloor(additions);
  if (rate <= floor) return 0;

  const lo = Math.log10(floor);
  const hi = Math.log10(PASTE_LINES_PER_SECOND);
  return clamp01((Math.log10(rate) - lo) / (hi - lo));
}

/**
 * Deletion void: machine-generated code arrives complete and is not revised.
 *
 * Human work carries deletions because people change their minds mid-edit. A
 * large commit with essentially no deletions is code that was written
 * somewhere else and pasted in whole.
 *
 * Capped at 0.5 on purpose. Zero deletions is extremely common in ordinary
 * work — documentation, new files, lockfiles, vendored code — so this signal
 * is corroboration, never proof. Measured on lodash: a 182-line docs commit
 * with no deletions scored 100% when this was allowed to reach 1.0.
 */
function deletionVoidScore(additions: number, deletions: number): number {
  if (additions < MIN_MEANINGFUL_ADDITIONS) return 0;
  const ratio = deletions / additions;
  // 0% deletions -> 0.5. 25% or more -> 0.
  return clamp01(1 - ratio / 0.25) * 0.5;
}

/**
 * Message terseness: the commit message does not scale with the change.
 *
 * A human who writes 13,000 lines describes what they did. "update" is the
 * message of someone who did not write the code and has nothing to say about
 * it. Measured as characters of message per order of magnitude of change.
 */
function messageTersenessScore(additions: number, message: string): number {
  if (additions < MIN_MEANINGFUL_ADDITIONS) return 0;
  const subject = message.split("\n")[0].trim();
  const body = message.split("\n").slice(1).join(" ").trim();
  const chars = subject.length + body.length;
  const magnitude = Math.log10(additions + 10);
  const ratio = chars / magnitude;
  // A descriptive message runs 10+ chars per order of magnitude.
  // "update" for 13k lines is 1.5.
  return clamp01(1 - (ratio - 2) / 8);
}


/**
 * History compression: total output per second of repository lifetime.
 *
 * A repository that produces its entire codebase in a few minutes has not
 * been developed incrementally. This is a repository-level signal rather than
 * a per-commit one, but it is computed here so it can be attributed.
 */
function historyCompressionScore(
  totalAdditions: number,
  spanSeconds: number,
): number {
  if (totalAdditions < 500) return 0;
  const span = Math.max(spanSeconds, 60);
  const rate = totalAdditions / span;
  // 0.001 lines/sec (a normal repo) -> 0. 100 lines/sec -> 1.
  return clamp01((Math.log10(rate) + 3) / 5);
}

/* ------------------------------------------------------------------ */
/* Main entry point                                                    */
/* ------------------------------------------------------------------ */

export interface AnalyzeInput {
  commits: RawCommit[];
  /** Repository file paths, from the git tree. Used for config detection. */
  paths?: string[];
  /** Repository creation date, for the first commit's gap. */
  createdAt?: string;
  /** Declared AI markers already resolved by the metadata classifier. */
  declaredShas?: Set<string>;
  declaredTools?: string[];
  /**
   * Model-level attribution parsed from committed chat transcripts.
   *
   * This is the only input that is evidence rather than inference: a
   * committed .specstory/history file names the model that wrote each turn.
   * Supplied by the caller after fetching and parsing; the engine does not
   * fetch it, so the engine stays pure.
   */
  transcripts?: TranscriptSummary;
  /**
   * How far the analysed window ends before the repository's newest commit,
   * in seconds.
   *
   * The tree is read at HEAD, but the commits may be years older. Without
   * this, in-repo config evidence is applied to commits that predate it:
   * zed read 66% on 2022 commits because of a workspace added in 2025.
   * Callers that read a historical window must supply it.
   */
  windowLagSeconds?: number;

  /**
   * Include automation accounts (Dependabot, Renovate, GitHub Actions) in the
   * analysis. Default false: they are not authorship, and counting them
   * inflates the line totals with dependency bumps nobody wrote.
   */
  includeBots?: boolean;
  /**
   * Exclude template and boilerplate lines from the LOC figures. Default
   * false, because it requires a template detector and a wrong guess is worse
   * than no guess. When enabled, the report says how much was excluded.
   */
  excludeTemplates?: boolean;
}

/** Which kind of automation a commit came from, for the display toggle. */
export type BotKind = "dependabot" | "github-actions" | "renovate" | "other-bot";

export function classifyBot(name: string, email: string): BotKind | null {
  const s = `${name} ${email}`;
  if (/dependabot/i.test(s)) return "dependabot";
  if (/github-actions/i.test(s)) return "github-actions";
  if (/renovate/i.test(s)) return "renovate";
  if (/\[bot\]/i.test(name) || /\[bot\]@/i.test(email)) return "other-bot";
  return null;
}

/**
 * Detect commits that are almost certainly vendored dependencies or lockfiles.
 *
 * These arrive as enormous single commits with no deletions and a terse
 * message, which is the same arithmetic as generated code. They are not.
 * Measured on lodash: "Add npm-package" adds 40,050 lines across 1,046 files
 * and scored 100% before this check existed.
 */
function isVendoredOrLockfile(subject: string, additions: number, files: number): boolean {
  if (additions < 500) return false;
  if (/\b(package-lock|yarn\.lock|pnpm-lock|bun\.lock|composer\.lock|gemfile\.lock|cargo\.lock|poetry\.lock|go\.sum)\b/i.test(subject)) {
    return true;
  }
  if (/\b(npm-package|node_modules|vendor(ed|ing)?|dependencies|deps|third[- ]party|submodule|bower)\b/i.test(subject)) {
    return true;
  }
  // A commit creating more than 200 files at once is a bulk drop, not authoring.
  return files > 200;
}

/**
 * Analyse a repository's commits and estimate AI authorship.
 */
export function analyzeAiAuthorship(input: AnalyzeInput): AiAuthorshipResult {
  const {
    commits,
    paths = [],
    createdAt,
    declaredShas,
    declaredTools = [],
    transcripts,
    windowLagSeconds = 0,
    includeBots = false,
    excludeTemplates = false,
  } = input;

  // Every numeric field from the API is untrusted. A malformed response can
  // carry null, NaN, Infinity or a negative count, and adversarial testing
  // produced totals.additions = -50, share = NaN and gapSeconds = NaN from
  // inputs GitHub can actually return. Sanitise once, here, so every
  // downstream calculation is safe by construction.
  // Deduplicate by SHA before anything else. Paginated fetches can return
  // the same commit on two pages, and a duplicate was scored twice: the copy
  // that was not first in the window lost the initial-scaffold signal and
  // scored 0, dragging the weighted average down. Found by asserting that
  // duplicating a commit must not change its own score.
  const seenSha = new Set<string>();
  const uniqueCommits = commits.filter((c) => {
    if (!c.sha || seenSha.has(c.sha)) return false;
    seenSha.add(c.sha);
    return true;
  });

  const safeCommits: RawCommit[] = uniqueCommits.map((c) => ({
    ...c,
    additions: finite(c.additions),
    deletions: finite(c.deletions),
    changedFiles: finite(c.changedFiles),
    parentCount: finite(c.parentCount),
  }));


  const caveats: string[] = [];

  if (safeCommits.length === 0) {
    return {
      share: 0,
      confidence: "low",
      commits: [],
      signals: [],
      declared: { share: 0, commits: 0, tools: [] },
      totals: { commits: 0, analysed: 0, additions: 0, deletions: 0, spanSeconds: 0 },
      caveats: ["This repository has no commits to analyse."],
      bots: {
        total: 0,
        additions: 0,
        byKind: { dependabot: 0, "github-actions": 0, renovate: 0, "other-bot": 0 },
      },
    };
  }

  // Oldest first, so gaps are computed in the direction time flows.
  const ordered = [...safeCommits].sort((a, b) =>
    a.committedAt < b.committedAt ? -1 : 1,
  );

  const firstTs = new Date(ordered[0].committedAt).getTime();
  const lastTs = new Date(ordered[ordered.length - 1].committedAt).getTime();
  // the span has to be guarded rather than clamped.
  const spanSeconds = Number.isFinite(lastTs - firstTs) ? Math.max(0, (lastTs - firstTs) / 1000) : 0;

  const createdParsed = createdAt ? new Date(createdAt).getTime() : NaN;
  // A missing or malformed createdAt falls back to the first commit, not to
  // NaN: an invalid date here makes every gap NaN, which silently disables
  // the velocity signal instead of failing loudly.
  const repoCreatedTs = Number.isFinite(createdParsed) ? createdParsed : firstTs;

  /**
   * Real repository age, in seconds.
   *
   * This is deliberately NOT the span of the sampled window. A 100-commit
   * sample of a six-year-old repository might span two days, and using that
   * span makes the engine believe the whole codebase was produced in two
   * days. Measured on rust-lang/rust: sample span 1.5 days versus a real age
   * of 6,012 days, which turned a compression rate of 0.0001 lines/second
   * into 0.24 and scored the repository as machine-written.
   */
  const repoAgeSeconds = Math.max(60, (Date.now() - repoCreatedTs) / 1000);

  /**
   * Previous commit timestamp per author.
   *
   * Velocity must be measured against the same person's previous commit, not
   * against whoever happened to commit before them. In a busy repository
   * consecutive commits are usually different people working in parallel, so
   * the global gap is meaningless and produces false "paste velocity" hits.
   */
  const lastCommitByAuthor = new Map<string, number>();

  const analyses: CommitAnalysis[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const c = ordered[i];
    const ts = new Date(c.committedAt).getTime();
    const authorKey = c.authorEmail || c.authorName;

    // Gap since this author's own previous commit. Falls back to the global
    // previous commit only for a first appearance, where there is no better
    // reference point.
    //
    // The very first commit in the window has no predecessor at all, so its
    // gap is measured from repository creation. That is usually seconds, and
    // a sub-minute gap is normally a timestamp artefact — but for a first
    // commit it is the only evidence available, and a 20,000-line first commit
    // pushed seconds after the repo was created is exactly the pattern this
    // engine exists to catch. So the artefact guard is skipped for it.
    const prevOwn = lastCommitByAuthor.get(authorKey);
    const isFirstCommitInWindow = i === 0;
    const rawGap = isFirstCommitInWindow
      ? (ts - repoCreatedTs) / 1000
      : prevOwn !== undefined
        ? (ts - prevOwn) / 1000
        : (ts - new Date(ordered[i - 1].committedAt).getTime()) / 1000;
    // A NaN gap would silently disable the velocity signal, which is the
    // engine's strongest one. Treat an unmeasurable gap as zero instead:
    // that makes the commit look instantaneous, which is the conservative
    // direction for a signal that flags suspicious speed.
    const gapSeconds = Number.isFinite(rawGap) ? Math.max(0, rawGap) : 0;

    lastCommitByAuthor.set(authorKey, ts);

    const subject = c.message.split("\n")[0].trim();
    const signals: SignalFinding[] = [];

    // --- Exclusion: automation accounts. ---
    //
    // Dependabot, Renovate, GitHub Actions and release bots are not
    // authorship. They are excluded from the estimate by default, and can be
    // excluded from the *display* too via the toggle.
    const isAutomation =
      /\[bot\]/i.test(c.authorName) ||
      /dependabot|renovate|github-actions|semantic-release/i.test(c.authorName) ||
      /\[bot\]@users\.noreply\.github\.com/i.test(c.authorEmail);

    if (isAutomation && !includeBots) {
      analyses.push({
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        subject,
        authorName: c.authorName,
        committedAt: c.committedAt,
        additions: c.additions,
        deletions: c.deletions,
        files: c.changedFiles,
        gapSeconds,
        score: 0,
        signals: [],
        excluded: true,
        excludedReason: "Automation account, not authorship.",
      });
      continue;
    }

    // --- Exclusion: merge commits. ---
    //
    // This is the single largest source of false positives, and it was
    // missing from the first version of this engine.
    //
    // A merge commit's "additions" is the aggregate of everything merged in,
    // not work authored at that moment. It arrives instantly after the
    // previous commit, touches hundreds of files, and often carries a
    // templated message. Every one of those is a signal this engine reads as
    // machine authorship, and every one of them is wrong.
    //
    // Measured on rust-lang/rust: 57% of commits are merges and they carry
    // 89% of all additions. Excluding them is not a refinement, it is the
    // difference between a working estimate and a broken one.
    const isMerge =
      (c.parentCount ?? 0) > 1 ||
      /^(merge\b|auto merge of|rollup merge of|merged?\s+pr\b|merge pull request|merge branch)/i.test(
        subject,
      );

    if (isMerge) {
      analyses.push({
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        subject,
        authorName: c.authorName,
        committedAt: c.committedAt,
        additions: c.additions,
        deletions: c.deletions,
        files: c.changedFiles,
        gapSeconds,
        score: 0,
        signals: [],
        excluded: true,
        excludedReason:
          "Merge commit. Its line counts aggregate work authored elsewhere, so it is not evidence of authorship.",
      });
      continue;
    }

    // --- Exclusion: vendored dependencies and lockfiles. ---
    // These arrive as one enormous commit with no deletions and a terse
    // message, which is the same arithmetic as generated code. They are not
    // authored at all, so they are excluded rather than discounted.
    if (isVendoredOrLockfile(subject, c.additions, c.changedFiles)) {
      analyses.push({
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        subject,
        authorName: c.authorName,
        committedAt: c.committedAt,
        additions: c.additions,
        deletions: c.deletions,
        files: c.changedFiles,
        gapSeconds,
        score: 0,
        signals: [],
        excluded: true,
        excludedReason:
          "Vendored dependency or lockfile. Generated by a package manager, not authored.",
      });
      continue;
    }

    // --- Exclusion: mechanical replacement commits. ---
    //
    // A commit whose additions and deletions are roughly equal is replacing
    // lines, not writing them. Lint fixes, framework migrations, renames,
    // find-and-replace, doc regeneration and bundle rebuilds all look like
    // this: they touch many files and swap one line for another.
    //
    // These are not evidence of authorship in either direction, so they are
    // removed from the denominator rather than scored. Leaving them in was
    // the largest remaining source of false positives: measured on pre-2022
    // code that cannot have been AI-written, koajs/koa read 59% and
    // caolan/async 41%, driven almost entirely by commits like
    // "lint: stick to standard" (+3277 -3294 across 76 files) and
    // "test: switch tests to jest" (+9537 -10401 across 73 files).
    //
    // Measured balance ratio (deletions / additions):
    //   human repos   mean 10% of commits fall in 0.6-1.6, max 29%
    //   AI repos      0-2%
    // So this is not an AI signal either. It is noise, and it is dropped.
    const balanceRatio = c.deletions / Math.max(c.additions, 1);

    /**
     * Messages that describe a mechanical operation regardless of balance.
     *
     * The balance test catches lint and rename sweeps, but misses cases where
     * a build step or version bump adds far more than it deletes:
     *
     *   select2  "Recompiled dist for 4.1.0-rc.0"   +244  -96   f=68
     *   three.js "Updated examples builds."         +235  -81   f=6
     *   lodash   "Bump to v4.17.19"                 +4241 -330  f=14
     *   redux    "Upgrade things"                   +2155 -3594 f=2
     *   magento  "Revert:AC-2851-..."               +1247 -80   f=25
     *
     * Every one is a machine operation on existing code, not authorship.
     */
    const MECHANICAL_MESSAGE =
      /^(recompil|rebuild|re-?build|build (dist|output|artifacts?)|updated? (examples? )?builds?|update built files|bump(ed)? (to )?v?\d|bump (version|deps|dependencies)|upgrade (to |things|deps|dependencies|packages?)|revert\b|regenerat|regen\b|chore\(release\)|release v?\d|v?\d+\.\d+\.\d+$|prepare (release|v\d)|publish\b|dist:? |compiled? (dist|assets?|bundle)|omission)/i;

    const isMechanicalReplacement =
      c.additions >= 40 &&
      ((balanceRatio >= 0.6 && balanceRatio <= 1.6) ||
        (MECHANICAL_MESSAGE.test(subject) && c.additions >= 100));

    if (isMechanicalReplacement) {
      analyses.push({
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        subject,
        authorName: c.authorName,
        committedAt: c.committedAt,
        additions: c.additions,
        deletions: c.deletions,
        files: c.changedFiles,
        gapSeconds,
        score: 0,
        signals: [],
        excluded: true,
        excludedReason: MECHANICAL_MESSAGE.test(subject)
          ? "Mechanical operation (build, version bump, revert or regeneration). Not authored in this commit."
          : "Mechanical replacement: additions and deletions are roughly equal, so this commit swapped lines rather than writing them.",
      });
      continue;
    }

    // --- The very first commit is usually scaffolding. ---
    // A small initial commit is a human setting up a project. A large one is
    // already a generation event, so it is scored normally.
    //
    // "First" means the first commit we actually score, not index 0: merges
    // and automation commits are excluded above and may occupy the head of
    // the list.
    const isFirst = analyses.every((a) => a.excluded);
    const isSmallInit = isFirst && c.additions < 600;

    if (isSmallInit) {
      analyses.push({
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        subject,
        authorName: c.authorName,
        committedAt: c.committedAt,
        additions: c.additions,
        deletions: c.deletions,
        files: c.changedFiles,
        gapSeconds,
        score: 0.15,
        signals: [
          {
            id: "initial-scaffold",
            name: "Initial scaffold",
            strength: "weak",
            score: 0.15,
            detail: `First commit, ${c.additions} lines across ${c.changedFiles} file${c.changedFiles === 1 ? "" : "s"}. Treated as project setup, not authorship.`,
          },
        ],
        excluded: false,
      });
      continue;
    }

    // --- Velocity ---
    const vScore = velocityScore(c.additions, gapSeconds, isFirstCommitInWindow);
    if (vScore > 0) {
      const rate = c.additions / Math.max(gapSeconds, 1);
      signals.push({
        id: "paste-velocity",
        name: "Paste velocity",
        strength: vScore > 0.7 ? "definitive" : "strong",
        score: vScore,
        detail: `${c.additions.toLocaleString("en-US")} lines in ${formatGap(gapSeconds)} — ${rate.toFixed(1)} lines/second. Sustained human authoring for a commit this size is about ${humanRateFloor(c.additions).toFixed(2)}/second.`,
      });
    }

    // --- Deletion void ---
    const dScore = deletionVoidScore(c.additions, c.deletions);
    if (dScore > 0) {
      signals.push({
        id: "deletion-void",
        name: "No deletions",
        strength: dScore > 0.9 ? "strong" : "moderate",
        score: dScore,
        detail:
          c.deletions === 0
            ? `${c.additions.toLocaleString("en-US")} lines added with zero deletions. Code that was written here would carry revisions.`
            : `Only ${c.deletions} deletion${c.deletions === 1 ? "" : "s"} against ${c.additions.toLocaleString("en-US")} additions.`,
      });
    }

    // --- Message terseness ---
    const tScore = messageTersenessScore(c.additions, c.message);
    if (tScore > 0.4) {
      signals.push({
        id: "message-terseness",
        name: "Message does not match the change",
        strength: tScore > 0.8 ? "strong" : "moderate",
        score: tScore,
        detail: `"${subject.slice(0, 60)}" describes ${c.additions.toLocaleString("en-US")} lines in ${subject.length} characters.`,
      });
    }

    // --- File burst: removed ---
    //
    // This signal counted files touched in a commit, on the theory that an
    // agent rewrites a whole project at once. Measured against real
    // repositories, it does not separate anything:
    //
    //   human  p50 1-4 files, p90 5-15, 2-43% of commits touch 10+
    //   AI     p50 4 files, p90 10, 10% of commits touch 10+
    //
    // retrocraft's median commit touches four files. WordPress's touches two.
    // Magento's touches four. The distributions overlap almost completely, so
    // the signal was scoring ordinary large feature work as machine output:
    // WordPress "Update design of the Dashboard" (+274 -125, 45 files) scored
    // 50%, and three.js "Support iridescence" (+929 -25, 27 files) scored 98%.
    //
    // A signal that fires equally on human and machine work is not a weak
    // signal, it is noise. It has been removed rather than retuned.

    // --- Iteration discount ---
    // A commit that says "fix" or "refactor" is evidence of human iteration,
    // which pulls the score down. This is the main false-positive guard: a
    // large commit that is clearly a fix-up is not a generation event.
    let iterationDiscount = 0;
    if (ITERATION_SUBJECT_RE.test(subject)) {
      iterationDiscount = 0.35;
      signals.push({
        id: "iteration",
        name: "Iterative change",
        strength: "moderate",
        score: -iterationDiscount,
        detail: `"${subject.slice(0, 60)}" reads as a fix or revision, which is evidence of hand iteration.`,
      });
    }

    // --- Import discount ---
    // A bulk import of pre-existing work has the same arithmetic as a
    // generation event. This is the honest limitation of the method, so the
    // score is reduced and the caveat is recorded.
    let importDiscount = 0;
    if (IMPORT_SUBJECT_RE.test(subject) && c.additions > 2000) {
      importDiscount = 0.3;
      signals.push({
        id: "bulk-import",
        name: "Possible bulk import",
        strength: "weak",
        score: -importDiscount,
        detail: `"${subject.slice(0, 60)}" with ${c.additions.toLocaleString("en-US")} lines may be an import of pre-existing work rather than generated code.`,
      });
    }

    // --- Release / build discount ---
    // Release commits bundle built artifacts, which are generated by a build
    // tool from source authored earlier. Same arithmetic as machine-written
    // code, entirely different cause.
    let releaseDiscount = 0;
    if (RELEASE_SUBJECT_RE.test(subject) && c.additions > 1000) {
      releaseDiscount = 0.45;
      signals.push({
        id: "release-build",
        name: "Release or build commit",
        strength: "moderate",
        score: -releaseDiscount,
        detail: `"${subject.slice(0, 60)}" with ${c.additions.toLocaleString("en-US")} lines is likely bundling build output rather than authored source.`,
      });
    }

    // --- Combine ---
    //
    // Velocity gates the score. Everything else corroborates it.
    //
    // This is the central correction. The size signals — deletion void,
    // message terseness, file burst — are all proxies for "this commit is
    // large and arrived whole". Humans produce commits like that constantly:
    // refactors, releases, imports, vendored drops, branch merges. Measured
    // across eight known-human repositories, treating those as independent
    // evidence pushed the mean to 55%.
    //
    // Velocity is different in kind. It measures elapsed time against output,
    // and a person cannot type faster than a person. A commit that adds
    // thousands of lines within minutes of that author's previous commit is
    // the one thing here that human work does not produce.
    //
    // So the rule is:
    //   - No velocity evidence  -> the commit is capped low, no matter how
    //     large it is or how terse its message. Size alone is not authorship.
    //   - Velocity present      -> size signals corroborate, raising it
    //     toward certainty.
    const positives = signals.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
    const velocity = positives.find((s) => s.id === "paste-velocity");
    const corroborating = positives.filter((s) => s.id !== "paste-velocity");

    let base = 0;

    if (velocity) {
      // Start from velocity, then let each corroborating signal add a
      // diminishing amount toward 1.
      base = velocity.score;
      for (const s of corroborating) {
        base = base + (1 - base) * s.score * 0.5;
      }
    } else if (corroborating.length > 0) {
      // No velocity: size evidence alone. Capped hard, because this is the
      // pattern human refactors and releases produce too.
      const strongest = corroborating[0].score;
      const extra = corroborating.slice(1).reduce((acc, s) => acc + s.score, 0);
      // Three size signals together can reach 0.5, never more.
      base = Math.min(0.5, strongest * 0.55 + extra * 0.12);
    }

    const score = clamp01(base - iterationDiscount - importDiscount - releaseDiscount);

    analyses.push({
      sha: c.sha,
      shortSha: c.sha.slice(0, 7),
      subject,
      authorName: c.authorName,
      committedAt: c.committedAt,
      additions: c.additions,
      deletions: c.deletions,
      files: c.changedFiles,
      gapSeconds,
      score,
      signals,
      excluded: false,
    });
  }

  // --- Line-weighted repository estimate ---
  //
  // Weighted by lines, but with a per-commit cap.
  //
  // Pure line-weighting lets a single enormous commit outvote the entire rest
  // of the history: one 40,000-line vendored drop outweighs a hundred ordinary
  // commits. Measured on lodash, that produced 88% on a decade-old human
  // codebase.
  //
  // Each commit's weight is capped at a share of the median commit size, so a
  // large commit still counts more than a small one but cannot dominate.
  const counted = analyses.filter((a) => !a.excluded);
  const totalAdditions = counted.reduce((a, c) => a + c.additions, 0);
  const totalDeletions = counted.reduce((a, c) => a + c.deletions, 0);

  const sizes = counted.map((c) => c.additions).filter((n) => n > 0).sort((a, b) => a - b);
  const medianSize = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] : 1;
  /**
   * Per-commit weight cap.
   *
   * Line-weighting without a cap lets one commit own the answer. Measured on
   * caolan/async, a single commit of +5,267 lines was 29% of the whole sample,
   * and on magento/magento2 one commit was half of it. Both repos read 36-37%
   * purely because of those outliers.
   *
   * The cap was 8x the median with a floor of 500, which for a repo with a
   * 100-line median meant a 5,000-line commit still counted in full. Measured
   * across nine human and three AI repositories, tightening it to 3x with a
   * floor of 150 improves both sides:
   *
   *   cap          async  magento  three.js  sinon  k8s   retrocraft  repo-stats
   *   8x / 500      37%     36%      19%      18%   10%      79%         95%
   *   3x / 150      22%     17%      12%      12%    6%      76%         92%
   *   2x / 100      18%     13%      10%      10%    5%      74%         92%
   *
   * 3x is the balance: human outliers fall 15-19 points while the AI cases
   * give up only 3. Going tighter keeps helping humans slightly but starts
   * eroding the AI signal, which is the thing being measured.
   */
  const weightCap = Math.max(medianSize * 3, 150);

  let weightedSum = 0;
  let weightTotal = 0;
  for (const c of counted) {
    const w = Math.min(c.additions, weightCap);
    weightedSum += w * c.score;
    weightTotal += w;
  }

  let share = weightTotal > 0 ? weightedSum / weightTotal : 0;

  // --- Repository-level signals ---
  const repoSignals: RepoSignal[] = [];

  // --- Automation rollup ---
  // Counted from the raw commit list, not from `analyses`, so this is correct
  // whether or not bots were included in the estimate.
  const bots: AiAuthorshipResult["bots"] = {
    total: 0,
    additions: 0,
    byKind: { dependabot: 0, "github-actions": 0, renovate: 0, "other-bot": 0 },
  };
  for (const c of commits) {
    const kind = classifyBot(c.authorName, c.authorEmail);
    if (!kind) continue;
    bots.total += 1;
    bots.additions += c.additions;
    bots.byKind[kind] += 1;
  }

  if (bots.total > 0 && !includeBots) {
    const parts = Object.entries(bots.byKind)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${n} ${k}`)
      .join(", ");
    caveats.push(
      `${bots.total} automation commit${bots.total === 1 ? "" : "s"} excluded from the estimate (${parts}). These are dependency bumps and CI output, not authorship.`,
    );
  }

  /**
   * Fix-commit fraction.
   *
   * A person's history is full of corrections: "fix typo", "revert", "oops",
   * "tweak". An agent's history is not, because it does not make the mistakes
   * that generate those commits.
   *
   * Measured:
   *   AI    0.00 – 0.03 of commits
   *   human 0.10 – 0.63 of commits
   *
   * No overlap.
   */
  if (counted.length >= 5) {
    const fixCount = counted.filter((c) =>
      /\b(fix|fixed|fixes|hotfix|bug|revert|patch|tweak|adjust|correct|typo|oops|again|retry|attempt|wip|cleanup|clean up|refactor|rename|tidy|nit)\b/i.test(
        c.subject,
      ),
    ).length;
    const fixFrac = fixCount / counted.length;
    const strength = clamp01((0.10 - fixFrac) / 0.10);
    if (strength > 0.2) {
      const before = share;
      share = share + (1 - share) * strength * 0.35;
      repoSignals.push({
        id: "fix-fraction",
        name: "Almost no corrective commits",
        strength: strength > 0.6 ? "strong" : "moderate",
        detail: `${fixCount} of ${counted.length} commits read as a fix, revert or tweak (${(fixFrac * 100).toFixed(0)}%). Human histories run 10% to 63%; an agent does not make the mistakes that produce them.`,
        impact: (share - before) * 100,
      });
    }
  }

  /**
   * Output per author per active day.
   *
   * The strongest separator measured, but it needs care: a 100-commit sample
   * of a busy repository can be one person's afternoon, which inflates it.
   * It is therefore applied only when the sample is small enough that the
   * figure is meaningful, and it is capped so it cannot dominate alone.
   *
   * Measured:
   *   AI    13,204 – 24,507 lines per author-day
   *   human      3 –  2,171
   */
  if (counted.length >= 2 && totalAdditions >= 500) {
    const byAuthorDay = new Map<string, number>();
    for (const c of counted) {
      const day = c.committedAt.slice(0, 10);
      const key = `${c.authorName}|${day}`;
      byAuthorDay.set(key, (byAuthorDay.get(key) ?? 0) + c.additions);
    }
    const perDay = [...byAuthorDay.values()].sort((a, b) => a - b);
    const medianPerDay = perDay[Math.floor(perDay.length / 2)] ?? 0;

    // 2,171 is the human ceiling, 13,204 the AI floor. Log-scale between.
    if (medianPerDay > 2171) {
      const strength = clamp01(
        (Math.log10(medianPerDay) - Math.log10(2171)) /
          (Math.log10(13204) - Math.log10(2171)),
      );
      if (strength > 0.15) {
        const before = share;
        share = share + (1 - share) * strength * 0.45;
        repoSignals.push({
          id: "output-per-day",
          name: "More output per day than a person produces",
          strength: strength > 0.6 ? "strong" : "moderate",
          detail: `${Math.round(medianPerDay).toLocaleString("en-US")} lines per author per active day. Measured human repositories run 3 to 2,171; this is above that range.`,
          impact: (share - before) * 100,
        });
      }
    }
  }

  // History compression.
  //
  // Uses the repository's real age, not the span of the sampled window. A
  // 100-commit sample of a six-year-old repository spans days, and treating
  // that as the repository's lifetime makes ordinary projects look like they
  // were generated in one sitting.
  const compression = historyCompressionScore(totalAdditions, repoAgeSeconds);
  if (compression > 0.3) {
    const before = share;
    // Compression is corroborating, not decisive: it raises the estimate
    // toward 1 without being able to establish it alone.
    share = share + (1 - share) * compression * 0.5;
    repoSignals.push({
      id: "history-compression",
      name: "History is compressed",
      strength: compression > 0.7 ? "strong" : "moderate",
      detail: `${totalAdditions.toLocaleString("en-US")} lines produced across ${formatGap(repoAgeSeconds)} of repository history. Incremental development spreads output over months.`,
      impact: (share - before) * 100,
    });
  }

  /**
   * Deletion ratio.
   *
   * Machine-written code arrives complete and is not revised, so a repository
   * written by an agent has almost no deletions relative to its additions.
   *
   * Measured across 12 repositories:
   *   AI    (retrocraft, repo-stats, ifilex)   0.000 – 0.180
   *   human (rust, chalk, express, lodash,
   *          jquery, node, linux, django)      0.284 – 1.562
   *
   * BUT sindresorhus/got, a hand-written library, sits at 0.142 — inside the
   * AI range. A carefully maintained library that rarely rewrites its own
   * code looks the same as generated code on this measure alone.
   *
   * So this signal does not stand alone. It is only applied when at least one
   * other repository-level signal has already fired, which is what separates
   * "tidy human library" from "machine-written".
   */
  if (totalAdditions >= 500 && repoSignals.length > 0) {
    const delRatio = totalDeletions / totalAdditions;
    const strength = clamp01((0.28 - delRatio) / 0.28);
    if (strength > 0.2) {
      const before = share;
      share = share + (1 - share) * strength * 0.45;
      repoSignals.push({
        id: "deletion-ratio",
        name: "Almost nothing is ever deleted",
        strength: strength > 0.6 ? "strong" : "moderate",
        detail: `${(delRatio * 100).toFixed(1)}% of added lines are later deleted (${totalDeletions.toLocaleString("en-US")} of ${totalAdditions.toLocaleString("en-US")}). Human codebases typically run 28% to 156%; code that arrives complete and is never revised runs near zero.`,
        impact: (share - before) * 100,
      });
    }
  }


  // AI tool configuration present.
  //
  // Only *verified* paths raise the floor. An unconfirmed path is still
  // reported, because it is worth knowing, but it does not move the number.
  const verifiedTools = new Set<string>();
  const unverifiedTools = new Set<string>();

  for (const p of paths) {
    for (const cfg of AI_CONFIG_PATHS) {
      if (cfg.pattern.test(p)) {
        (cfg.verified ? verifiedTools : unverifiedTools).add(cfg.tool);
      }
    }
  }

  // Tools named in commit metadata count as verified: the commit itself says so.
  for (const t of declaredTools) verifiedTools.add(t);

  if (verifiedTools.size > 0) {
    const before = share;

    // Not all "AI config" is equal, and treating it as equal was wrong.
    //
    // A .cursorrules or a CLAUDE.md proves the tooling was available. It does
    // not prove the code was written with it: plenty of people commit a rules
    // file and then write everything by hand.
    //
    // A committed agent *workspace* is different in kind. .devin/,
    // .specstory/history/, .aider.chat.history.md are the agent's own working
    // directory: MCP servers, skills, hooks, session transcripts. The
    // directory literally contains the prompts. There is no human reason to
    // commit it except that an agent ran there.
    // Only agent *workspace* content counts, not IDE state that happens to
    // live in the same directory. `.claude/settings.local.json` and
    // `.claude/launch.json` are editor config a person commits; `.claude/skills`
    // and `.claude/agents` are the agent's own instructions. Measured on
    // shadcn-ui/ui, which has only the former, versus vercel/next.js, which
    // has `.claude/skills` and `.codex/environments`.
    const WORKSPACE =
      /(^|\/)(\.devin|\.specstory|\.codex|\.gemini|\.amp|\.opencode|\.goose|\.factory|\.crush|\.kiro|\.amazonq)\//i;
    // it holds SKILL.md instruction files a human team writes to guide an
    // agent, which is a rules file, not scaffolding. Measured: trpc/trpc
    // commits .claude/skills/trpc-conventions and six siblings, and treating
    // those as definitive forced a 2022 window to 88%.
    const AGENT_CONTENT = /(^|\/)\.claude\/(agents|commands|plugins|hooks)\//i;
    const TRANSCRIPT =
      /(chat\.history|sessions?\/|\.devin\/mcp|\.devin\/skills|\.devin\/hooks|\.specstory\/history)/i;

    let workspaceFiles = 0;
    let transcriptFiles = 0;
    for (const p of paths) {
      if (WORKSPACE.test(p) || AGENT_CONTENT.test(p)) workspaceFiles++;
      if (TRANSCRIPT.test(p)) transcriptFiles++;
    }

    // The tree is read at HEAD, but the commits being scored may be years
    // older. A config or workspace file added in 2025 says nothing about a
    // 2022 commit, and the engine was letting it say everything: zed read
    // 66% on 2022 commits because of a workspace added later.
    //
    // `windowLagSeconds` is how far the analysed window ends before the
    // repository's newest commit. Past a year, in-repo config evidence is
    // discounted hard, because it almost certainly postdates the window.
    const lagYears = windowLagSeconds / (365.25 * 24 * 3600);
    const temporalDiscount = lagYears < 0.5 ? 1 : lagYears < 1 ? 0.5 : lagYears < 3 ? 0.2 : 0.05;

    if (workspaceFiles > 0) {
      // A committed agent workspace proves the agent was used in this
      // repository. It does not prove every commit in the analysed window
      // was machine-written, and the window may predate the workspace
      // entirely: the tree is read at HEAD, the commits may be years older.
      //
      // So this raises the estimate toward certainty but cannot manufacture
      // it. The cap is the fix for a measured failure: trpc/trpc, zed and
      // remix all read 64-88% on 2022 commits because they added agent
      // config in 2025, and the old code did share += (1-share)*0.85 which
      // forces the answer regardless of what the commits say.
      const strength = clamp01(0.5 + Math.min(workspaceFiles, 10) * 0.03) * temporalDiscount;
      const ceiling = 0.92;
      // Raise toward the ceiling, never lower. The old expression
      // (Math.min(raised, Math.max(share, ceiling))) turned the ceiling
      // into a no-op whenever share was already above it, which is why
      // retrocraft, with six committed .devin/ files, reported +0.0pp.
      const raised = share + (1 - share) * strength;
      // Raise toward the ceiling, never lower. The old expression
      // (Math.min(raised, Math.max(share, ceiling))) turned the ceiling
      // into a no-op whenever share was already above it, which is why
      // retrocraft, with six committed .devin/ files, reported +0.0pp.
      share = Math.max(share, Math.min(raised, ceiling));
      repoSignals.push({
        id: "agent-workspace",
        name: "Committed agent workspace",
        strength: "definitive",
        detail: `${workspaceFiles} file${workspaceFiles === 1 ? "" : "s"} from an agent's own working directory are committed (${Array.from(verifiedTools).join(", ")})${transcriptFiles > 0 ? `, ${transcriptFiles} of them session transcripts or tool config` : ""}. This proves the agent was used here; it does not prove the analysed commits were written by it.`,
        impact: (share - before) * 100,
      });
    } else {
      // Config only. This proves the tooling was available, not that the
      // code was written with it, and the old code contradicted its own
      // comment here: it applied a flat 0.35 floor regardless of what the
      // commits said.
      //
      // Measured failure: nushell/nushell's 2022 commits score 10%, then
      // were forced to 35% because the repository added CLAUDE.md in 2025.
      // Same for lazygit (Claude Code) and vite (Copilot). The tree is read
      // at HEAD; the commits may be years older than the config. A config
      // file cannot retroactively make old commits machine-written.
      //
      // So it nudges rather than floors: a bounded lift that cannot exceed
      // a modest ceiling and cannot manufacture a high score on its own.
      const nudge = 0.12 * temporalDiscount;
      const ceiling = 0.30;
      share = Math.min(share + (1 - share) * nudge, Math.max(share, ceiling));
      repoSignals.push({
        id: "ai-config",
        name: "AI tool configuration present",
        strength: "moderate",
        detail: `Configuration for ${Array.from(verifiedTools).join(", ")} is committed to the repository. This proves the tooling was available, not that the analysed commits were written with it.`,
        impact: (share - before) * 100,
      });
    }
  }

  if (unverifiedTools.size > 0) {
    repoSignals.push({
      id: "ai-config-unverified",
      name: "Possible AI tool files",
      strength: "weak",
      detail: `${Array.from(unverifiedTools).join(", ")} present. These paths could not be confirmed against vendor documentation, so they do not affect the estimate.`,
      impact: 0,
    });
  }

  // --- Confidence ---
  //
  // Confidence is about how strong the evidence is, not how many commits
  // exist. The previous rule required 8 commits for "medium" and 30 for
  // "high", which meant a three-commit repository could never exceed "low"
  // even when a single commit carried a definitive signal.
  //
  // That was wrong. A 20,000-line first commit pushed seconds after the
  // repository was created is not weak evidence because there are only three
  // commits; it is the clearest possible evidence. Commit count matters only
  // when the signals themselves are weak.
  //
  // The rule now:
  //   - A definitive signal is decisive on its own.
  //   - Several strong signals across several commits is high confidence.
  //   - Strong signals on one or two commits is medium.
  //   - Everything else is low.
  const strongSignals = counted.filter((c) =>
    c.signals.some((s) => s.strength === "definitive" || s.strength === "strong"),
  ).length;

  const definitiveSignals = counted.filter((c) =>
    c.signals.some((s) => s.strength === "definitive"),
  ).length;

  let confidence: "low" | "medium" | "high";
  if (definitiveSignals >= 1) {
    confidence = "high";
  } else if (strongSignals >= 3 && counted.length >= 3) {
    confidence = "high";
  } else if (strongSignals >= 2) {
    confidence = "medium";
  } else if (strongSignals >= 1 && counted.length >= 5) {
    confidence = "medium";
  } else {
    confidence = "low";
  }

  // --- Caveats ---
  if (counted.length <= 3) {
    caveats.push(
      `Only ${counted.length} commit${counted.length === 1 ? "" : "s"} to analyse. The estimate rests on very little history, so treat it as indicative rather than measured.`,
    );
  }

  const hasBulkImport = counted.some((c) =>
    c.signals.some((s) => s.id === "bulk-import"),
  );
  if (hasBulkImport) {
    caveats.push(
      "At least one large commit may be an import of pre-existing work rather than generated code. The arithmetic cannot tell those apart, so the estimate is discounted where it applies.",
    );
  }

  if (repoAgeSeconds < 3600 && totalAdditions > 2000) {
    caveats.push(
      `The repository is ${formatGap(repoAgeSeconds)} old and already contains ${totalAdditions.toLocaleString("en-US")} lines. Code that appears this fast was not typed by hand.`,
    );
  }

  // --- Declared metadata, as a sub-finding ---
  const declaredCount = declaredShas ? counted.filter((c) => declaredShas.has(c.sha)).length : 0;
  const declaredAdditions = declaredShas
    ? counted.filter((c) => declaredShas.has(c.sha)).reduce((a, c) => a + c.additions, 0)
    : 0;

  return {
    share: clamp01(share),
    confidence,
    commits: [...analyses].reverse(),
    signals: repoSignals,
    declared: {
      share: totalAdditions > 0 ? declaredAdditions / totalAdditions : 0,
      commits: declaredCount,
      tools: Array.from(verifiedTools),
    },
    totals: {
      commits: safeCommits.length,
      analysed: counted.length,
      additions: totalAdditions,
      deletions: totalDeletions,
      spanSeconds,
    },
    ...(transcripts ? { transcripts } : {}),
    caveats,
    bots,
  };
}

/** "95 seconds", "4 minutes", "3.2 hours", "8 days" */
function formatGap(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} second${Math.round(seconds) === 1 ? "" : "s"}`;
  const minutes = seconds / 60;
  if (minutes < 90) return `${Math.round(minutes)} minutes`;
  const hours = minutes / 60;
  if (hours < 48) return `${hours.toFixed(1)} hours`;
  const days = hours / 24;
  if (days < 400) return `${Math.round(days)} days`;
  return `${(days / 365).toFixed(1)} years`;
}