/**
 * AI attribution engine.
 *
 * Design principle: never blend certainty with inference into one number.
 *
 *   DECLARED  — the commit itself states AI involvement (trailer, bot
 *               identity, explicit message). Treated as fact. High precision,
 *               and it under-counts: most AI-assisted work leaves no marker.
 *
 *   INFERRED  — statistical signals that correlate with AI authorship.
 *               Reported as a range with an explicit confidence level, never
 *               as a point estimate, and never summed into the declared
 *               figure.
 *
 * The headline number is the declared share, because it is the only one that
 * is defensible line by line. The inferred share is shown beside it as a
 * bounded estimate so a reader can see the gap between what is provable and
 * what is likely.
 */

import {
  AUTOMATION_IDENTITY_PATTERNS,
  GENERIC_AI_PATTERNS,
  TOOL_SIGNATURES,
  type ToolFamily,
} from "./signatures";

export type AuthorClass = "human" | "ai" | "automation" | "unknown";

export type EvidenceKind =
  | "co-author-trailer"
  | "bot-identity"
  | "message-declaration"
  | "generic-marker";

export interface CommitEvidence {
  kind: EvidenceKind;
  /** The literal matched text, trimmed, for display in the evidence list. */
  matched: string;
  /** Which field it was found in. */
  field: "message" | "author" | "committer";
}

export interface ClassifiedCommit {
  sha: string;
  /** Short sha for display. */
  shortSha: string;
  message: string;
  subject: string;
  authorName: string;
  authorEmail: string;
  committedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  authorClass: AuthorClass;
  /** Null when no tool was identified. */
  tool: ToolFamily | null;
  toolLabel: string | null;
  evidence: EvidenceKind[];
  /** True when the AI involvement is stated by the commit itself. */
  declared: boolean;
  /** 0..1 — how sure we are this commit involved AI. */
  confidence: number;
  /** Provider username, when the provider resolved one. */
  authorLogin: string | null;
  /** Avatar URL, when the provider supplied one. */
  authorAvatar: string | null;
}

export interface ToolBreakdown {
  family: ToolFamily;
  label: string;
  vendor: string;
  commits: number;
  additions: number;
  deletions: number;
  authors: number;
  firstSeen: string;
  lastSeen: string;
}

export interface AttributionResult {
  totals: {
    commits: number;
    additions: number;
    deletions: number;
    authors: number;
  };
  byClass: Record<
    AuthorClass,
    { commits: number; additions: number; deletions: number }
  >;
  /** Share of additions attributable to declared AI. 0..1 */
  declaredAiShare: number;
  /** Share of commits with any declared AI marker. 0..1 */
  declaredAiCommitShare: number;
  /** Bounded estimate of true AI involvement. */
  inferred: {
    low: number;
    high: number;
    confidence: "low" | "medium" | "high";
    /** Signals that produced the range, for the method note. */
    signals: InferredSignal[];
  };
  tools: ToolBreakdown[];
  /** Every commit with declared AI involvement, newest first. */
  aiCommits: ClassifiedCommit[];
  /** Commits we could not classify either way. */
  unknownCommits: number;
  /** Per-author rollup. */
  authors: AuthorRollup[];
}

export interface InferredSignal {
  name: string;
  detail: string;
  /** Weight this signal contributed to the low/high bound. */
  weight: number;
}

export interface AuthorRollup {
  name: string;
  email: string;
  commits: number;
  additions: number;
  deletions: number;
  aiCommits: number;
  tools: ToolFamily[];
  /** Provider username, when one was resolved. */
  login: string | null;
  /** Avatar URL, when the provider supplied one. */
  avatar: string | null;
}

function normalizeIdentity(name: string, email: string): string {
  return `${name} <${email}>`.trim();
}

function isAutomationIdentity(identity: string): boolean {
  return AUTOMATION_IDENTITY_PATTERNS.some((re) => re.test(identity));
}

/**
 * Extract the literal matched text for evidence display. We keep the actual
 * string rather than a description so the reader can verify it in git.
 */
function captureMatch(message: string, re: RegExp): string | null {
  const m = message.match(re);
  if (!m) return null;
  return m[0].trim().slice(0, 160);
}

interface MatchResult {
  tool: ToolFamily | null;
  toolLabel: string | null;
  vendor: string | null;
  evidence: EvidenceKind[];
  matched: CommitEvidence[];
  declared: boolean;
  confidence: number;
}

/**
 * Match a single commit against every signature.
 *
 * Order of precedence:
 *  1. A named tool trailer or identity  -> certain, declared
 *  2. A generic AI marker              -> likely, declared
 *  3. Nothing                          -> not declared
 */
function matchCommit(
  message: string,
  authorName: string,
  authorEmail: string,
  committerName: string,
  committerEmail: string,
): MatchResult {
  const matched: CommitEvidence[] = [];

  const authorIdentity = normalizeIdentity(authorName, authorEmail);
  const committerIdentity = normalizeIdentity(committerName, committerEmail);

  // 1. Named tool signatures.
  for (const sig of TOOL_SIGNATURES) {
    let hit = false;

    for (const re of sig.messagePatterns) {
      const found = captureMatch(message, re);
      if (found) {
        matched.push({ kind: "message-declaration", matched: found, field: "message" });
        hit = true;
        break;
      }
    }

    if (!hit) {
      for (const re of sig.identityPatterns) {
        const a = captureMatch(authorIdentity, re);
        if (a) {
          matched.push({ kind: "bot-identity", matched: authorIdentity, field: "author" });
          hit = true;
          break;
        }
        const c = captureMatch(committerIdentity, re);
        if (c) {
          matched.push({ kind: "bot-identity", matched: committerIdentity, field: "committer" });
          hit = true;
          break;
        }
      }
    }

    if (hit) {
      // A co-author trailer naming the tool is the strongest possible marker.
      const hasTrailer = /co-authored-by:/i.test(message);
      return {
        tool: sig.family,
        toolLabel: sig.label,
        vendor: sig.vendor,
        evidence: dedupe(matched.map((e) => e.kind)),
        matched,
        declared: true,
        confidence: hasTrailer ? 1 : 0.95,
      };
    }
  }

  // 2. Generic AI markers, no tool named.
  for (const re of GENERIC_AI_PATTERNS) {
    const found = captureMatch(message, re);
    if (found) {
      return {
        tool: null,
        toolLabel: "Unidentified AI tool",
        vendor: "Unknown",
        evidence: ["generic-marker"],
        matched: [{ kind: "generic-marker", matched: found, field: "message" }],
        declared: true,
        confidence: 0.8,
      };
    }
  }

  return {
    tool: null,
    toolLabel: null,
    vendor: null,
    evidence: [],
    matched: [],
    declared: false,
    confidence: 0,
  };
}

function dedupe<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

export interface RawCommit {
  sha: string;
  message: string;
  authorName: string;
  authorEmail: string;
  committerName: string;
  committerEmail: string;
  committedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  /**
   * The author's provider username, when the provider resolved one. Null for
   * commits whose email does not map to an account.
   */
  authorLogin?: string | null;
  /** The author's avatar URL, when the provider supplied one. */
  authorAvatar?: string | null;
  /**
   * Number of parents. More than one means a merge commit, whose line counts
   * aggregate work authored elsewhere and must not be scored as authorship.
   */
  parentCount?: number;
}

/**
 * Classify one commit. Exported so the UI can classify a single commit
 * without running the whole aggregate.
 */
export function classifyCommit(raw: RawCommit): ClassifiedCommit {
  // A missing message is reachable from a malformed or truncated response.
  // Without this, matchCommit calls message.match() on undefined and the
  // whole attribution pass throws.
  const message = typeof raw.message === "string" ? raw.message : "";
  const subject = message.split("\n")[0]?.trim() ?? "";
  const authorIdentity = normalizeIdentity(raw.authorName, raw.authorEmail);
  const committerIdentity = normalizeIdentity(raw.committerName, raw.committerEmail);

  const m = matchCommit(
    message,
    raw.authorName,
    raw.authorEmail,
    raw.committerName,
    raw.committerEmail,
  );

  let authorClass: AuthorClass;
  if (m.declared) {
    authorClass = "ai";
  } else if (isAutomationIdentity(authorIdentity) || isAutomationIdentity(committerIdentity)) {
    authorClass = "automation";
  } else if (!raw.authorEmail) {
    authorClass = "unknown";
  } else {
    authorClass = "human";
  }

  return {
    sha: raw.sha,
    shortSha: raw.sha.slice(0, 7),
    message,
    subject,
    authorName: raw.authorName,
    authorEmail: raw.authorEmail,
    committedAt: raw.committedAt,
    additions: raw.additions,
    deletions: raw.deletions,
    changedFiles: raw.changedFiles,
    authorClass,
    tool: m.tool,
    toolLabel: m.toolLabel,
    evidence: m.evidence,
    declared: m.declared,
    confidence: m.confidence,
    authorLogin: raw.authorLogin ?? null,
    authorAvatar: raw.authorAvatar ?? null,
  };
}

/**
 * Infer a bounded AI share from statistical signals.
 *
 * The model is deliberately simple and stated plainly:
 *
 *   low  = the declared share. This is provable, so it is the floor.
 *   high = low + (1 - low) * f
 *
 * where `f` is an uplift factor driven by how much evidence of AI tooling the
 * repository shows. The `(1 - low)` term matters: a repository where half the
 * commits already declare AI is far more likely to be near-total than one
 * where 3% do. A fixed +N percentage point cap would be wrong in both cases,
 * and it would quietly encode an assumption about how much AI a "normal"
 * project uses. This model makes no such assumption: it reports what the
 * evidence supports and widens as the evidence strengthens.
 *
 * `f` ranges from 0.15 (a single stray marker) to 0.75 (sustained, multi-tool,
 * high-declared usage), so the upper bound can approach 100% for a repository
 * that is in fact mostly machine-written.
 */
function inferAiShare(commits: ClassifiedCommit[]): AttributionResult["inferred"] {
  const signals: InferredSignal[] = [];
  const considered = commits.filter((c) => c.authorClass !== "automation");
  if (considered.length === 0) {
    return { low: 0, high: 0, confidence: "low", signals: [] };
  }

  const declaredCommits = considered.filter((c) => c.declared).length;
  const declaredCommitShare = declaredCommits / considered.length;

  // Declared share of added lines, which is the figure the panel reports as
  // the floor. The inference runs on the same basis so the range and the
  // floor are directly comparable.
  const totalAdditions = considered.reduce((a, c) => a + c.additions, 0);
  const declaredAdditions = considered
    .filter((c) => c.declared)
    .reduce((a, c) => a + c.additions, 0);
  const declaredShare =
    totalAdditions > 0 ? declaredAdditions / totalAdditions : declaredCommitShare;

  // Base uplift: any declared marker at all proves the tooling is in use.
  let f = declaredCommits > 0 ? 0.2 : 0;

  if (declaredCommits > 0) {
    signals.push({
      name: "Declared markers present",
      detail:
        "The repository contains commits that name an AI tool, so the declared share is a floor rather than a ceiling: the tooling is in use, and most assisted sessions leave no marker.",
      weight: 0.2,
    });
  }

  // Signal: breadth of tooling. Multiple distinct tools in one repository is
  // evidence of a team that works AI-first rather than one person trying it.
  const distinctTools = new Set(
    considered.filter((c) => c.tool).map((c) => c.tool as string),
  ).size;
  if (distinctTools >= 2) {
    const bump = Math.min(0.2, 0.08 * distinctTools);
    f += bump;
    signals.push({
      name: `${distinctTools} distinct tools in use`,
      detail:
        "Several different AI tools appear in the history. Breadth of tooling is evidence of a workflow built around assistance rather than an isolated experiment.",
      weight: bump,
    });
  }

  // Signal: sustained adoption. Markers spread across most of the window mean
  // the practice is continuous, not a one-off.
  const sorted = [...considered].sort((a, b) =>
    a.committedAt < b.committedAt ? -1 : 1,
  );
  const third = Math.floor(sorted.length / 3);
  if (third > 0) {
    const early = sorted.slice(0, third).filter((c) => c.declared).length / third;
    const late =
      sorted.slice(-third).filter((c) => c.declared).length / third;
    if (late > early && late > 0.05) {
      const bump = Math.min(0.15, (late - early) * 0.5);
      f += bump;
      signals.push({
        name: "Adoption is increasing",
        detail: `Declared AI commits rose from ${Math.round(
          early * 100,
        )}% of the earliest third of the window to ${Math.round(
          late * 100,
        )}% of the most recent third. A rising trend means the current share understates where the project is heading.`,
        weight: bump,
      });
    }
  }

  // Signal: high declared share is itself evidence. If a large fraction of
  // commits already declare AI, the unmarked remainder is more likely to be
  // assisted too.
  if (declaredShare >= 0.35) {
    const bump = Math.min(0.2, declaredShare * 0.4);
    f += bump;
    signals.push({
      name: "High declared share",
      detail: `${Math.round(
        declaredShare * 100,
      )}% of commits already declare AI. At this level the project is AI-first, and the unmarked remainder is likely assisted as well.`,
      weight: bump,
    });
  }

  // Signal: large, uniform commit sizes. Weak on its own, so it moves the
  // bound only slightly.
  const additions = considered.map((c) => c.additions).filter((n) => n > 0);
  if (additions.length >= 20) {
    const mean = additions.reduce((a, b) => a + b, 0) / additions.length;
    const variance =
      additions.reduce((a, b) => a + (b - mean) ** 2, 0) / additions.length;
    const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
    if (mean > 120 && cv < 1.1) {
      f += 0.05;
      signals.push({
        name: "Large, uniform commit sizes",
        detail: `Mean ${Math.round(
          mean,
        )} added lines per commit with a coefficient of variation of ${cv.toFixed(
          2,
        )}. Machine-authored changes tend to be larger and more uniform than hand-written ones. Weak signal, small weight.`,
        weight: 0.05,
      });
    }
  }

  f = Math.min(0.85, f);
  const low = clamp01(declaredShare);
  const high = clamp01(low + (1 - low) * f);

  // Confidence is a function of sample size and how much is declared.
  let confidence: "low" | "medium" | "high";
  if (considered.length >= 300 && declaredCommits >= 10) confidence = "high";
  else if (considered.length >= 80) confidence = "medium";
  else confidence = "low";

  return { low, high: Math.max(high, low), confidence, signals };
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/**
 * Run the full attribution over a commit set.
 */
export function attribute(commits: RawCommit[]): AttributionResult {
  const classified = commits.map(classifyCommit);

  const byClass: AttributionResult["byClass"] = {
    human: { commits: 0, additions: 0, deletions: 0 },
    ai: { commits: 0, additions: 0, deletions: 0 },
    automation: { commits: 0, additions: 0, deletions: 0 },
    unknown: { commits: 0, additions: 0, deletions: 0 },
  };

  let totalAdditions = 0;
  let totalDeletions = 0;
  const authorSet = new Set<string>();
  const authorMap = new Map<string, AuthorRollup>();

  for (const c of classified) {
    byClass[c.authorClass].commits += 1;
    byClass[c.authorClass].additions += c.additions;
    byClass[c.authorClass].deletions += c.deletions;
    totalAdditions += c.additions;
    totalDeletions += c.deletions;
    authorSet.add(c.authorEmail || c.authorName);

    const key = c.authorEmail || c.authorName;
    const roll = authorMap.get(key) ?? {
      name: c.authorName,
      email: c.authorEmail,
      commits: 0,
      additions: 0,
      deletions: 0,
      aiCommits: 0,
      tools: [],
      login: c.authorLogin ?? null,
      avatar: c.authorAvatar ?? null,
    };
    // Fill in identity details from any commit that resolved them, since the
    // same person may have some commits with a linked account and some without.
    if (!roll.login && c.authorLogin) roll.login = c.authorLogin;
    if (!roll.avatar && c.authorAvatar) roll.avatar = c.authorAvatar;
    roll.commits += 1;
    roll.additions += c.additions;
    roll.deletions += c.deletions;
    if (c.declared) {
      roll.aiCommits += 1;
      if (c.tool && !roll.tools.includes(c.tool)) roll.tools.push(c.tool);
    }
    authorMap.set(key, roll);
  }

  // Tool rollup.
  const toolMap = new Map<ToolFamily, ToolBreakdown>();
  for (const c of classified) {
    if (!c.declared || !c.tool) continue;
    const sig = TOOL_SIGNATURES.find((s) => s.family === c.tool);
    const existing = toolMap.get(c.tool) ?? {
      family: c.tool,
      label: sig?.label ?? c.toolLabel ?? c.tool,
      vendor: sig?.vendor ?? "Unknown",
      commits: 0,
      additions: 0,
      deletions: 0,
      authors: 0,
      firstSeen: c.committedAt,
      lastSeen: c.committedAt,
    };
    existing.commits += 1;
    existing.additions += c.additions;
    existing.deletions += c.deletions;
    if (c.committedAt < existing.firstSeen) existing.firstSeen = c.committedAt;
    if (c.committedAt > existing.lastSeen) existing.lastSeen = c.committedAt;
    toolMap.set(c.tool, existing);
  }

  // Distinct authors per tool.
  for (const [family, breakdown] of toolMap) {
    const authors = new Set(
      classified.filter((c) => c.tool === family).map((c) => c.authorEmail || c.authorName),
    );
    breakdown.authors = authors.size;
  }

  const declaredAiAdditions = byClass.ai.additions;
  const declaredAiShare = totalAdditions > 0 ? declaredAiAdditions / totalAdditions : 0;
  const nonAutomationCommits = classified.filter((c) => c.authorClass !== "automation").length;
  const declaredAiCommitShare =
    nonAutomationCommits > 0 ? byClass.ai.commits / nonAutomationCommits : 0;

  const aiCommits = classified
    .filter((c) => c.declared)
    .sort((a, b) => (a.committedAt < b.committedAt ? 1 : -1));

  return {
    totals: {
      commits: classified.length,
      additions: totalAdditions,
      deletions: totalDeletions,
      authors: authorSet.size,
    },
    byClass,
    declaredAiShare,
    declaredAiCommitShare,
    inferred: inferAiShare(classified),
    tools: Array.from(toolMap.values()).sort((a, b) => b.commits - a.commits),
    aiCommits,
    unknownCommits: byClass.unknown.commits,
    authors: Array.from(authorMap.values()).sort((a, b) => b.commits - a.commits),
  };
}
