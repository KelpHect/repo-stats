/**
 * Stylometry: measure how code is written, not how it arrived.
 *
 * Every signal the engine has today reads commit metadata. Those work, but they
 * measure *arrival*: how much landed at once. They cannot see the code itself,
 * so they are blind to the case where an agent writes small, steady commits
 * that look exactly like careful human work.
 *
 * This module reads file contents and computes per-file features. The intended
 * use is within-repo discontinuity: compare the profile of code added before an
 * adoption date against code added after it, in the same repository. That
 * controls for language, house style and developer, which are the three things
 * that make cross-repo style comparison useless.
 *
 * Features are chosen because they are cheap to compute from raw text, need no
 * parser, and are stable across languages. Nothing here is a threshold on its
 * own; the signal is the *distance* between two centroids.
 */

export interface StyleProfile {
  /** Files measured. */
  n: number;
  /** Mean characters per identifier-like token. */
  meanIdentifierLength: number;
  /** Comment lines / non-blank lines. */
  commentRatio: number;
  /** Blank lines / total lines. */
  blankRatio: number;
  /** Mean line length in characters. */
  meanLineLength: number;
  /** Coefficient of variation of line length. */
  lineLengthCv: number;
  /** `?.` occurrences per 100 lines. */
  optionalChainDensity: number;
  /** Generic identifier names (data, result, item, value, temp) per 100 lines. */
  genericNameDensity: number;
  /** try/catch blocks per 100 lines. */
  tryCatchDensity: number;
  /** Lines ending in `{` or `:` that open a block, per 100 lines. */
  blockOpenDensity: number;
  /** Ratio of lines that are 1-2 tokens (terse code). */
  oneLinerRate: number;
  /** Non-blank lines. */
  lines: number;
}

/** Identifier-like tokens: letters, digits, underscore, not keywords. */
const IDENT_RE = /\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g;

const KEYWORDS = new Set([
  "const","let","var","function","return","if","else","for","while","do","switch",
  "case","break","continue","class","extends","implements","interface","type","enum",
  "import","export","from","default","new","this","super","try","catch","finally",
  "throw","async","await","yield","static","public","private","protected","readonly",
  "void","null","undefined","true","false","def","self","elif","except","raise","with",
  "as","in","is","not","and","or","pass","lambda","fn","impl","struct","pub","mut",
  "use","mod","match","Some","None","Ok","Err","package","func","defer","go","chan",
  "select","range","map","string","int","bool","float","double","char","long","short",
  "unsigned","signed","sizeof","typedef","namespace","using","template","typename",
  "virtual","override","final","abstract","synchronized","volatile","transient",
]);

const GENERIC_NAMES = new Set([
  "data","result","results","item","items","value","values","temp","tmp","res",
  "obj","arr","val","foo","bar","baz","thing","stuff","info","output","input",
]);

const COMMENT_RE = /^\s*(\/\/|\/\*|\*|#(?!\s*include)|--|;;)/;

/**
 * Compute a style profile for one file.
 *
 * Returns null for files too small to be meaningful, or that are not source
 * (binary, minified, or a single enormous line).
 */
export function profileFile(content: string): StyleProfile | null {
  const rawLines = content.split("\n");
  if (rawLines.length < 20) return null;

  // Reject minified or generated blobs: one line over 2000 chars, or mean over
  // 300, means this is not hand-authored source in any useful sense.
  const nonBlank = rawLines.filter((l) => l.trim().length > 0);
  if (nonBlank.length < 15) return null;
  const totalChars = nonBlank.reduce((a, l) => a + l.length, 0);
  if (totalChars / nonBlank.length > 300) return null;
  if (nonBlank.some((l) => l.length > 2000)) return null;

  const lines = nonBlank.length;
  const commentLines = rawLines.filter((l) => COMMENT_RE.test(l)).length;
  const blankLines = rawLines.length - lines;

  const lineLengths = nonBlank.map((l) => l.length);
  const meanLineLength = lineLengths.reduce((a, b) => a + b, 0) / lines;
  const variance =
    lineLengths.reduce((a, b) => a + (b - meanLineLength) ** 2, 0) / lines;
  const lineLengthCv = meanLineLength > 0 ? Math.sqrt(variance) / meanLineLength : 0;

  // Identifiers
  const idents = content.match(IDENT_RE) ?? [];
  const realIdents = idents.filter((t) => !KEYWORDS.has(t) && !KEYWORDS.has(t.toLowerCase()));
  const meanIdentifierLength =
    realIdents.length > 0
      ? realIdents.reduce((a, t) => a + t.length, 0) / realIdents.length
      : 0;

  const genericCount = realIdents.filter((t) => GENERIC_NAMES.has(t.toLowerCase())).length;

  // Structural densities, per 100 non-blank lines
  const per100 = (n: number) => (n / lines) * 100;
  const optionalChains = (content.match(/\?\./g) ?? []).length;
  const tryCatch = (content.match(/\btry\s*[{(]/g) ?? []).length;
  const blockOpens = nonBlank.filter((l) => /[{(:]\s*$/.test(l)).length;
  const oneLiners = nonBlank.filter((l) => {
    const toks = l.trim().split(/\s+/);
    return toks.length <= 2;
  }).length;

  return {
    n: 1,
    meanIdentifierLength,
    commentRatio: commentLines / lines,
    blankRatio: blankLines / rawLines.length,
    meanLineLength,
    lineLengthCv,
    optionalChainDensity: per100(optionalChains),
    genericNameDensity: per100(genericCount),
    tryCatchDensity: per100(tryCatch),
    blockOpenDensity: per100(blockOpens),
    oneLinerRate: oneLiners / lines,
    lines,
  };
}

/** Average a set of profiles into one centroid, weighted by line count. */
export function centroid(profiles: StyleProfile[]): StyleProfile | null {
  if (profiles.length === 0) return null;
  const totalLines = profiles.reduce((a, p) => a + p.lines, 0);
  if (totalLines === 0) return null;

  const w = (pick: (p: StyleProfile) => number) =>
    profiles.reduce((a, p) => a + pick(p) * p.lines, 0) / totalLines;

  return {
    n: profiles.length,
    meanIdentifierLength: w((p) => p.meanIdentifierLength),
    commentRatio: w((p) => p.commentRatio),
    blankRatio: w((p) => p.blankRatio),
    meanLineLength: w((p) => p.meanLineLength),
    lineLengthCv: w((p) => p.lineLengthCv),
    optionalChainDensity: w((p) => p.optionalChainDensity),
    genericNameDensity: w((p) => p.genericNameDensity),
    tryCatchDensity: w((p) => p.tryCatchDensity),
    blockOpenDensity: w((p) => p.blockOpenDensity),
    oneLinerRate: w((p) => p.oneLinerRate),
    lines: totalLines,
  };
}

/**
 * Distance between two centroids, normalised per feature by the pooled scale.
 *
 * Each feature is divided by a reference scale before comparison, so a feature
 * measured in characters (line length) does not swamp one measured in
 * occurrences per hundred lines. The scales are the observed spread across the
 * calibration set, not invented constants.
 */
const FEATURE_SCALE: Record<string, number> = {
  meanIdentifierLength: 2.0,
  commentRatio: 0.15,
  blankRatio: 0.10,
  meanLineLength: 15,
  lineLengthCv: 0.20,
  optionalChainDensity: 1.5,
  genericNameDensity: 1.5,
  tryCatchDensity: 1.0,
  blockOpenDensity: 8,
  oneLinerRate: 0.15,
};

export interface DiscontinuityResult {
  distance: number;
  /** Per-feature contribution, largest first. */
  contributions: { feature: string; delta: number }[];
  before: StyleProfile;
  after: StyleProfile;
}

/**
 * Compare two centroids. Returns null when either side is too small to trust.
 */
export function discontinuity(
  before: StyleProfile[],
  after: StyleProfile[],
  minFiles = 5,
): DiscontinuityResult | null {
  if (before.length < minFiles || after.length < minFiles) return null;
  const a = centroid(before);
  const b = centroid(after);
  if (!a || !b) return null;

  const contributions: { feature: string; delta: number }[] = [];
  let sumSq = 0;

  for (const [feature, scale] of Object.entries(FEATURE_SCALE)) {
    const av = (a as unknown as Record<string, number>)[feature] ?? 0;
    const bv = (b as unknown as Record<string, number>)[feature] ?? 0;
    const delta = Math.abs(av - bv) / scale;
    contributions.push({ feature, delta });
    sumSq += delta * delta;
  }

  contributions.sort((x, y) => y.delta - x.delta);
  return {
    distance: Math.sqrt(sumSq / Object.keys(FEATURE_SCALE).length),
    contributions,
    before: a,
    after: b,
  };
}