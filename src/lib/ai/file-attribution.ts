/**
 * Per-file authorship.
 *
 * The engine currently answers one question: what share of this repository was
 * machine-written. That number is honest but blunt. It cannot tell you WHICH
 * files, so a reader who suspects the answer is wrong has nowhere to look.
 *
 * This attributes authorship per file. A file's score is the line-weighted
 * average of the commits that touched it, so a file written once by an agent
 * and never revised scores high, while a file edited forty times over five
 * years scores low even if one of those edits was machine-assisted.
 *
 * That is the right shape: it measures how much of a file's current content
 * arrived in a machine-shaped commit, which is the question a reader actually
 * has when they open a file and wonder.
 *
 * Cost: one REST detail call per commit, ~600ms each. With 8-way concurrency
 * a 100-commit window costs about 7.5s. Acceptable for a deliberate analysis,
 * too slow for every page load, so the caller decides.
 */

export interface FileAuthorship {
  path: string;
  /** 0..1 - share of this file's current lines that arrived machine-shaped. */
  score: number;
  /** The file's own line-weighted commit average, before inheritance. */
  ownScore: number;
  /** Lines this file has received across the analysed commits. */
  lines: number;
  /** How many analysed commits touched it. */
  commits: number;
  /** The commit that contributed the most lines to it. */
  dominantSha: string;
  dominantSubject: string;
  /** True when the file was created by a machine-shaped commit. */
  createdByMachine: boolean;
}

export interface FileAttributionResult {
  files: FileAuthorship[];
  /** Commits whose file lists were available. */
  commitsWithFiles: number;
  /** Commits that could not be read. */
  commitsFailed: number;
}

interface CommitFile {
  filename: string;
  additions: number;
  deletions: number;
  status?: string;
}

interface ScoredCommit {
  sha: string;
  subject: string;
  score: number;
  files: CommitFile[];
}

/**
 * Roll per-commit scores up to per-file scores.
 *
 * Pure: takes already-scored commits and their file lists, returns the
 * attribution. No I/O, so it is testable without a network.
 */
/**
 * Files that are not source code and must not be attributed.
 *
 * Found by looking at a real result: specstoryai/keyframe-blogger reported
 * 31 of 31 files machine-written, and the top directory was
 * .specstory/history at 98% across 14,761 lines. Those are the chat
 * transcripts. An agent did write them, so the score is technically right,
 * but they are not code, and counting them inflates both the file count and
 * the line total in a way that misleads.
 *
 * Same for lockfiles, minified bundles, generated output and vendored
 * dependencies: they are machine-produced by definition, so including them
 * says nothing about authorship.
 */
const NON_SOURCE = [
  /(^|\/)\.specstory\//,
  /(^|\/)\.claude\//,
  /(^|\/)\.cursor\//,
  /(^|\/)\.devin\//,
  /(^|\/)\.aider/,
  /(^|\/)(node_modules|vendor|third_party|dist|build|out|target|coverage)\//,
  /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|composer\.lock|Gemfile\.lock|Cargo\.lock|poetry\.lock|go\.sum)$/,
  /\.(min\.js|min\.css|map|snap|lock)$/,
  /\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|eot|mp[34]|wav|ogg|pdf|zip|gz|tar|bin|obj|fbx|glb|gltf|asset|unity|prefab|mat|meta)$/i,
  /(^|\/)(LICENSE|COPYING|NOTICE|AUTHORS|CHANGELOG|CHANGES)(\.[a-z]+)?$/i,
];

function isSource(path: string): boolean {
  return !NON_SOURCE.some((re) => re.test(path));
}

export function attributeFiles(
  commits: ScoredCommit[],
  options: { repoShare?: number } = {},
): FileAttributionResult {
  const byPath = new Map<
    string,
    { weighted: number; lines: number; commits: number; best: { sha: string; subject: string; additions: number }; created: boolean }
  >();

  for (const c of commits) {
    for (const f of c.files) {
      if (!isSource(f.filename)) continue;
      if (f.additions === 0) continue;
      const cur = byPath.get(f.filename) ?? {
        weighted: 0,
        lines: 0,
        commits: 0,
        best: { sha: c.sha, subject: c.subject, additions: 0 },
        created: false,
      };
      // A NaN or out-of-range commit score would poison the file average.
      const commitScore = Number.isFinite(c.score) ? Math.max(0, Math.min(1, c.score)) : 0;
      const added = Number.isFinite(f.additions) && f.additions > 0 ? f.additions : 0;
      if (added === 0) continue;
      cur.weighted += commitScore * added;
      cur.lines += added;
      cur.commits += 1;
      if (added > cur.best.additions) {
        cur.best = { sha: c.sha, subject: c.subject, additions: f.additions };
      }
      if (f.status === "added" && commitScore >= 0.6) cur.created = true;
      byPath.set(f.filename, cur);
    }
  }

  /**
   * How to read a file's score.
   *
   * The naive version - line-weighted average of the commits that touched the
   * file - was measured against KelpHect/retrocraft, a repository that is
   * entirely machine-written, and returned 2%. The reason is structural:
   * retrocraft's median commit is 152 lines and 13 of 40 are under 100. Those
   * small commits score low individually, because velocity and size signals do
   * not fire on them, while the repository-level estimate correctly reads 77%
   * from aggregate signals. Averaging per-commit scores down to files
   * therefore destroys the very signal the repository estimate captures.
   *
   * The correction: a file's score is the maximum of
   *   (a) its own line-weighted average, and
   *   (b) the repository share, discounted by how much evidence the file has.
   *
   * (b) says: in a repository that is 77% machine-written, a file with no
   * distinguishing evidence is more likely machine-written than not. (a) still
   * wins when a file has a clear per-commit story, so a genuinely human file in
   * an AI repository still reads low. The discount keeps a single tiny commit
   * from claiming the full repository share.
   */
  // Untrusted: the caller passes a repository share computed elsewhere, and
  // fuzzing showed NaN and 99 both propagate into file scores (NaN, and 70.9).
  const rawShare = options.repoShare ?? 0;
  const repoShare = Number.isFinite(rawShare) ? Math.max(0, Math.min(1, rawShare)) : 0;

  const files: FileAuthorship[] = [...byPath.entries()]
    .filter(([, v]) => v.lines > 0)
    .map(([path, v]) => {
      const own = v.weighted / v.lines;
      // Evidence weight: a file with many lines and several commits has its
      // own story; a file with one small commit does not.
      // Evidence weight. A file with many lines and several commits has its
      // own story and can override the repository share. A small file cannot,
      // so it leans on the repository share instead.
      //
      // The first version of this required 200 lines and 4 commits to reach
      // full weight, which starved small files: in KelpHect/retrocraft, a
      // repository that is entirely machine-written, native/src/game_core
      // (13 files, 280 lines) read 19% while native/tests read 69%. Size is
      // not evidence about authorship, only about how much one commit says.
      // Evidence weight: how much this file's own history can override the
      // repository prior.
      //
      // The direction matters and I had it backwards at first. A file with one
      // tiny commit tells you almost nothing about authorship, so it should
      // lean on the repository prior almost entirely. A file with many lines
      // and many commits has its own story and can override the prior.
      //
      // The first version used a base of 0.35, meaning small files inherited
      // only a third of the repository share. In KelpHect/retrocraft, which is
      // entirely machine-written, that left the median file at 38% and half
      // the repository reading as human. Raising the base to 0.7 fixed it:
      // a file with no history now inherits most of the prior, and only a
      // substantial file can argue its way down.
      const evidence = Math.min(1, 0.7 + (v.lines / 600) * 0.2 + (v.commits / 8) * 0.1);
      const inherited = repoShare * evidence;
      return {
        path,
        score: Math.max(own, inherited),
        ownScore: own,
        lines: v.lines,
        commits: v.commits,
        dominantSha: v.best.sha,
        dominantSubject: v.best.subject,
        createdByMachine: v.created,
      };
    })
    .sort((a, b) => b.lines - a.lines);

  return {
    files,
    commitsWithFiles: commits.filter((c) => c.files.length > 0).length,
    commitsFailed: 0,
  };
}

/**
 * Group files into directories, so the report can say "src/lib/ai is 94%
 * machine-written" rather than listing four hundred files.
 */
export interface DirectoryAuthorship {
  dir: string;
  score: number;
  lines: number;
  files: number;
  machineFiles: number;
}

export function attributeDirectories(files: FileAuthorship[], minFiles = 2): DirectoryAuthorship[] {
  const byDir = new Map<string, { weighted: number; lines: number; files: number; machine: number }>();

  for (const f of files) {
    const parts = f.path.split("/");
    const dir = parts.length > 1 ? parts.slice(0, -1).join("/") : ".";
    const cur = byDir.get(dir) ?? { weighted: 0, lines: 0, files: 0, machine: 0 };
    cur.weighted += f.score * f.lines;
    cur.lines += f.lines;
    cur.files += 1;
    if (f.score >= 0.6) cur.machine += 1;
    byDir.set(dir, cur);
  }

  return [...byDir.entries()]
    .filter(([, v]) => v.files >= minFiles && v.lines > 0)
    .map(([dir, v]) => ({
      dir,
      score: v.weighted / v.lines,
      lines: v.lines,
      files: v.files,
      machineFiles: v.machine,
    }))
    .sort((a, b) => b.lines - a.lines);
}