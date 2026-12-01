/**
 * Scaffold detection.
 *
 * The problem this solves: a Unity project's line count is mostly engine
 * scaffolding, and a Next.js project's is mostly `create-next-app` output.
 * Counting those as "the codebase" makes every downstream figure wrong,
 * including authorship.
 *
 * The rules live in `research/scaffold-*.json`, one file per ecosystem, each
 * researched against that toolchain's official documentation and `.gitignore`
 * template. This module loads them, compiles the patterns once, and applies
 * them to a file tree.
 *
 * Design constraints, in order of importance:
 *
 *   1. A false positive silently deletes real code from the denominator, so
 *      every rule carries a confidence tier and the caller chooses the floor.
 *   2. Patterns are matched against the full POSIX path, anchored, so
 *      `build/` does not match `src/build-tools/`.
 *   3. Content fingerprints require the file body, which the tree endpoint
 *      does not provide. They are applied only when content is supplied.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Confidence = "certain" | "high" | "medium";

export interface ScaffoldRule {
  pattern: RegExp;
  label: string;
  confidence: Confidence;
  ecosystem: string;
}

interface RawRule {
  pattern: string;
  label: string;
  confidence: Confidence;
}

interface RawFingerprint extends RawRule {
  extensions?: string | null;
}

interface RawEcosystem {
  ecosystem: string;
  directories: RawRule[];
  files: RawRule[];
  contentFingerprints: RawFingerprint[];
  notes?: string;
}

export interface ScaffoldIndex {
  directories: ScaffoldRule[];
  files: ScaffoldRule[];
  fingerprints: (ScaffoldRule & { extensions: RegExp | null })[];
  ecosystems: string[];
  /** Rules that failed to compile, for diagnostics. */
  errors: string[];
}

let cached: ScaffoldIndex | null = null;

/**
 * Load every ecosystem file once.
 *
 * Compiled at module scope so the regex work happens on first use, not per
 * request.
 */
export function loadScaffoldIndex(): ScaffoldIndex {
  if (cached) return cached;

  const dir = join(process.cwd(), "research");
  const index: ScaffoldIndex = {
    directories: [],
    files: [],
    fingerprints: [],
    ecosystems: [],
    errors: [],
  };

  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.startsWith("scaffold-") && n.endsWith(".json"));
  } catch {
    index.errors.push("research/ directory not found; scaffold detection disabled.");
    cached = index;
    return index;
  }

  for (const name of names) {
    let raw: RawEcosystem;
    try {
      raw = JSON.parse(readFileSync(join(dir, name), "utf8")) as RawEcosystem;
    } catch (e) {
      index.errors.push(`${name}: ${(e as Error).message}`);
      continue;
    }

    index.ecosystems.push(raw.ecosystem);

    const compile = (r: RawRule, bucket: ScaffoldRule[]) => {
      try {
        // Only four directory names are genuinely ambiguous: they are
        // conventional for both build output and hand-maintained source.
        //   vendor/  — package managers, but also hand-vendored code (chalk)
        //   build/   — build output, but also a common source folder name
        //   out/     — build output, but also a common source folder name
        //   dist/    — build output, but also a common source folder name
        //   bin/     — .NET build output, but ALSO the conventional name for
        //              a directory of executable scripts (bench/x/bin/foo.js,
        //              src/bin/code_frame.rs). Verified false positive on
        //              vercel/next.js, which has hand-written files in bin/.
        //
        // Everything else is unambiguous at any depth: `obj/` is always .NET
        // build output, `__pycache__/` is always generated, `Library/` is
        // always Unity's cache. Those keep `(^|/)`.
        const AMBIGUOUS = /(^|[|/])(vendor|build|out|dist|bin)(\/|\$|\))/i;
        if (
          bucket === index.directories &&
          !r.pattern.startsWith("^") &&
          AMBIGUOUS.test(r.pattern)
        ) {
          index.errors.push(
            `${name}: directory rule "${r.pattern}" could match a hand-written folder and was skipped.`,
          );
          return;
        }
        bucket.push({
          pattern: new RegExp(r.pattern, "i"),
          label: r.label,
          confidence: r.confidence,
          ecosystem: raw.ecosystem,
        });
      } catch (e) {
        index.errors.push(`${name} / ${r.pattern}: ${(e as Error).message}`);
      }
    };

    for (const r of raw.directories ?? []) compile(r, index.directories);
    for (const r of raw.files ?? []) compile(r, index.files);

    for (const r of raw.contentFingerprints ?? []) {
      try {
        index.fingerprints.push({
          pattern: new RegExp(r.pattern, "i"),
          label: r.label,
          confidence: r.confidence,
          ecosystem: raw.ecosystem,
          extensions: r.extensions ? new RegExp(r.extensions, "i") : null,
        });
      } catch (e) {
        index.errors.push(`${name} / fingerprint ${r.pattern}: ${(e as Error).message}`);
      }
    }
  }

  cached = index;
  return index;
}

export interface ScaffoldEvidence {
  label: string;
  confidence: Confidence;
  ecosystem: string;
}

export interface ScaffoldVerdict {
  isScaffold: boolean;
  evidence: ScaffoldEvidence[];
  /** The strongest evidence found, for reporting. */
  strongest: Confidence | null;
}

const RANK: Record<Confidence, number> = { certain: 3, high: 2, medium: 1 };

/**
 * Judge one file path.
 *
 * `minConfidence` filters weak rules out. The default is `high`, because a
 * `medium` rule is by definition one that could match hand-written source.
 */
export function classifyScaffold(
  path: string,
  options: { minConfidence?: Confidence; content?: string } = {},
): ScaffoldVerdict {
  const min = options.minConfidence ?? "high";
  const floor = RANK[min];
  const index = loadScaffoldIndex();
  const evidence: ScaffoldEvidence[] = [];

  for (const rule of index.directories) {
    if (RANK[rule.confidence] < floor) continue;
    if (rule.pattern.test(path)) {
      evidence.push({
        label: rule.label,
        confidence: rule.confidence,
        ecosystem: rule.ecosystem,
      });
    }
  }

  for (const rule of index.files) {
    if (RANK[rule.confidence] < floor) continue;
    if (rule.pattern.test(path)) {
      evidence.push({
        label: rule.label,
        confidence: rule.confidence,
        ecosystem: rule.ecosystem,
      });
    }
  }

  if (options.content) {
    for (const rule of index.fingerprints) {
      if (RANK[rule.confidence] < floor) continue;
      if (rule.extensions && !rule.extensions.test(path)) continue;
      if (rule.pattern.test(options.content)) {
        evidence.push({
          label: rule.label,
          confidence: rule.confidence,
          ecosystem: rule.ecosystem,
        });
      }
    }
  }

  let strongest: Confidence | null = null;
  for (const e of evidence) {
    if (!strongest || RANK[e.confidence] > RANK[strongest]) strongest = e.confidence;
  }

  return { isScaffold: evidence.length > 0, evidence, strongest };
}

export interface ScaffoldSummary {
  /** Files judged scaffold. */
  files: { path: string; evidence: ScaffoldEvidence[] }[];
  /** Total files examined. */
  examined: number;
  /** Count per ecosystem, for the report. */
  byEcosystem: Record<string, number>;
  /** Count per confidence tier. */
  byConfidence: Record<Confidence, number>;
  /** Rules that failed to compile, if any. */
  errors: string[];
}

/**
 * Judge a whole tree.
 *
 * Only paths are available from the tree endpoint, so this runs the path
 * rules. Content fingerprints are applied separately when a file body is
 * fetched.
 */
export function summarizeScaffold(
  paths: string[],
  options: { minConfidence?: Confidence } = {},
): ScaffoldSummary {
  const files: ScaffoldSummary["files"] = [];
  const byEcosystem: Record<string, number> = {};
  const byConfidence: Record<Confidence, number> = { certain: 0, high: 0, medium: 0 };

  for (const p of paths) {
    const verdict = classifyScaffold(p, options);
    if (!verdict.isScaffold) continue;

    files.push({ path: p, evidence: verdict.evidence });

    const seen = new Set<string>();
    for (const e of verdict.evidence) {
      byConfidence[e.confidence] += 1;
      if (!seen.has(e.ecosystem)) {
        byEcosystem[e.ecosystem] = (byEcosystem[e.ecosystem] ?? 0) + 1;
        seen.add(e.ecosystem);
      }
    }
  }

  return {
    files,
    examined: paths.length,
    byEcosystem,
    byConfidence,
    errors: loadScaffoldIndex().errors,
  };
}
