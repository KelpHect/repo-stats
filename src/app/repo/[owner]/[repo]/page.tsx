import { connection } from "next/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { attribute } from "@/lib/ai/attribute";
import { analyzeAiAuthorship } from "@/lib/ai/engine";
import { fetchRepoDataset } from "@/lib/github/fetch";
import { resolveAuth, verifyToken, parseRepoRef } from "@/lib/github/auth";
import { isOAuthEnabled } from "@/lib/github/oauth";
import { Masthead } from "@/components/instrument/masthead";
import { ConnectPanel } from "@/components/instrument/connect-panel";
import { CommitRiver } from "@/components/instrument/commit-river";
import { ActivityGrid } from "@/components/instrument/activity-grid";
import { LanguageBar } from "@/components/instrument/language-bar";
import { AttributionPanel } from "@/components/instrument/attribution-panel";
import { TranscriptPanel } from "@/components/instrument/transcript-panel";
import { FileAttributionPanel } from "@/components/instrument/file-attribution-panel";
import { TimelinePanel } from "@/components/instrument/timeline-panel";
import { Report } from "@/components/instrument/report";
import { Reading } from "@/components/instrument/reading";
import { AnalysisOptions } from "@/components/instrument/analysis-options";
import { formatInt, formatPercent } from "@/lib/format";

export const instant = false;

interface PageProps {
  params: Promise<{ owner: string; repo: string }>;
  searchParams: Promise<{ bots?: string; templates?: string; files?: string; timeline?: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { owner, repo } = await params;
  return {
    title: `${owner}/${repo} · Repository Instrument`,
    description: `Activity, language composition, and AI authorship for ${owner}/${repo}.`,
  };
}

export default async function RepoPage({ params, searchParams }: PageProps) {
  await connection();

  const { owner, repo } = await params;
  const options = await searchParams;

  // Both default to off. See analysis-options.tsx for why.
  const includeBots = options.bots === "1";
  const excludeTemplates = options.templates === "1";
  const wantFileAttribution = options.files === "1";
  const wantTimeline = options.timeline === "1";

  // The route segments are user input. Validate before they reach the API.
  const parsed = parseRepoRef(`${owner}/${repo}`);
  if (!parsed) notFound();

  const auth = await resolveAuth();
  const identity = auth.token ? await verifyToken(auth.token) : null;

  let dataset;
  let windowLagSeconds = 0;
  try {
    // Two phases when per-file attribution is requested: the engine must score
    // the commits before file attribution can use those scores, and the fetch
    // is what produces the commits. So fetch, score, then attribute.
    dataset = await fetchRepoDataset(parsed.owner, parsed.repo, {
      token: auth.token,
    });

    // How far the analysed window ends before the repository's newest activity.
    // The tree is read at HEAD; a config or workspace file added later must not
    // score commits that predate it. Measured: zed read 66% on 2022 commits
    // because of a workspace added in 2025.
    windowLagSeconds = (() => {
    const newest = dataset.commits.reduce((a, c) => {
    const t = new Date(c.committedAt).getTime();
    return Number.isFinite(t) && t > a ? t : a;
    }, 0);
    const pushed = new Date(dataset.meta.pushedAt).getTime();
    if (!newest || !Number.isFinite(pushed)) return 0;
    return Math.max(0, (pushed - newest) / 1000);
    })();

    if (wantFileAttribution) {
      const preMetadata = attribute(dataset.commits);
      const preScores = analyzeAiAuthorship({
        commits: dataset.commits,
        paths: dataset.paths,
        createdAt: dataset.meta.createdAt,
        declaredShas: new Set(preMetadata.aiCommits.map((c) => c.sha)),
        declaredTools: preMetadata.tools.map((t) => t.label),
        transcripts: dataset.transcripts ?? undefined,
    windowLagSeconds,
        includeBots,
        excludeTemplates,
      });
      dataset = await fetchRepoDataset(parsed.owner, parsed.repo, {
        token: auth.token,
        fileAttribution: true,
        repoShare: preScores.share,
        scoredCommits: preScores.commits.map((c) => ({ sha: c.sha, score: c.score })),
      });
    }

    if (wantTimeline) {
      // A separate fetch: the timeline samples history rather than reading
      // the newest window, so it needs its own requests.
      dataset = await fetchRepoDataset(parsed.owner, parsed.repo, {
        token: auth.token,
        timeline: true,
        includeBots,
        excludeTemplates,
        fileAttribution: wantFileAttribution,
      });
    }
  } catch (e) {
    const message = (e as Error).message;
    // No synthetic fallback. If the repository cannot be read, the page says
    // so plainly. Showing demo numbers under a real repository's name would
    // be worse than showing nothing, and an earlier version did exactly that.
    return (
      <main className="mx-auto w-full max-w-[1180px] px-5 sm:px-8 lg:px-10">
        <header className="pt-8 md:pt-12 pb-6">
          <Link
            href="/"
            className="font-mono text-[11px] text-ink-3 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
          >
            repository / instrument
          </Link>
        </header>
        <div
          className="px-4 py-3 rule-t rule-b rule-r"
          style={{
            background: "var(--panel)",
            borderLeftWidth: 2,
            borderLeftColor: "var(--ai)",
          }}
          role="alert"
        >
          <h1 className="text-[15px] font-medium text-ink">
            Could not read {parsed.owner}/{parsed.repo}
          </h1>
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2 max-w-[62ch]">
            {message}
          </p>
          <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
            If this repository is private, connect a token with access to it.
            Otherwise check the name is correct.
          </p>
        </div>
        <div className="mt-6">
          <Link
            href="/"
            className="font-mono text-[11px] text-ink-2 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
          >
            try another repository
          </Link>
        </div>
      </main>
    );
  }

  // Metadata-declared AI, used as a sub-finding inside the engine.
  const metadata = attribute(dataset.commits);
  const declaredShas = new Set(metadata.aiCommits.map((c) => c.sha));

  // The authorship estimate.

  const authorship = analyzeAiAuthorship({
    commits: dataset.commits,
    paths: dataset.paths,
    createdAt: dataset.meta.createdAt,
    declaredShas,
    declaredTools: metadata.tools.map((t) => t.label),
    transcripts: dataset.transcripts ?? undefined,
    includeBots,
    excludeTemplates,
    windowLagSeconds,
  });

  // Template-adjusted LOC. The detector works on file paths, so it can only
// estimate a proportion, not exact lines. That proportion is applied to the
// language totals and the result is labelled as adjusted.
const templateFileCount = dataset.templates.files.length;
const templateShare =
  dataset.templates.examined > 0 ? templateFileCount / dataset.templates.examined : 0;
const totalLoc = dataset.languages.reduce((a, l) => a + l.loc, 0);
const adjustedLoc = excludeTemplates
  ? Math.round(totalLoc * (1 - templateShare))
  : totalLoc;
  const totalBytes = dataset.languages.reduce((a, l) => a + l.bytes, 0);

  return (
    <main className="mx-auto w-full max-w-[1180px] px-5 sm:px-8 lg:px-10">
      <Masthead
        meta={dataset.meta}
        mode={dataset.mode}
        fetchedAt={dataset.fetchedAt}
        commitCount={dataset.commits.length}
        connect={
          <ConnectPanel
            initialIdentity={identity}
            currentRepo={dataset.meta.fullName}
            oauthEnabled={isOAuthEnabled()}
          />
        }
      />

      {dataset.warnings.length > 0 && (
        <div className="mb-6 space-y-1">
          {dataset.warnings.map((w) => (
            <p key={w} className="font-mono text-[10px] leading-relaxed text-ink-3">
              {w}
            </p>
          ))}
        </div>
      )}

      <div className="pb-2">
        <CommitRiver weeks={dataset.weeks} totalCommits={dataset.commits.length} />
      </div>

      <div className="mt-2">
        <Reading
          label="Activity"
          meta={`${dataset.weeks.length} weeks`}
          note="Commits per day across the trailing 53 weeks. Intensity is volume; the amber tick marks days that contain machine-authored commits."
          first
        >
          <ActivityGrid weeks={dataset.weeks} />
        </Reading>

        <Reading
          label="Composition"
          meta={`${dataset.languages.length} languages`}
          note="Share of the codebase by language. Bytes are reported by GitHub; lines of code are estimated from those bytes at a per-language average."
        >
          <LanguageBar languages={dataset.languages} totalLoc={adjustedLoc} />
          <p className="mt-3 font-mono text-[10px] text-ink-3 tnum">
            {formatInt(totalBytes)} bytes total · {formatInt(adjustedLoc)} lines
            {excludeTemplates ? " after excluding template" : " estimated"}
            {excludeTemplates && totalLoc !== adjustedLoc && (
              <> · {formatInt(totalLoc - adjustedLoc)} template lines removed</>
            )}
          </p>

          <div className="mt-5 pt-4 rule-t">
            <AnalysisOptions
              botCount={authorship.bots.total}
              templateCount={templateFileCount}
              fileCount={dataset.templates.examined}
            />
          </div>
        </Reading>

        <Reading
          label="Authorship"
          meta={`${formatInt(authorship.totals.analysed)} commits · ${formatInt(
            authorship.totals.additions,
          )} lines`}
          note="The share of lines written by a machine, computed from how code arrived in the repository. Every commit and every signal is shown, so the number can be checked."
        >
          <AttributionPanel result={authorship} />
        </Reading>

        <Reading
          label="Models"
          meta={
            dataset.transcripts
              ? `${formatInt(dataset.transcripts.agentTurns)} turns · ${dataset.transcripts.models.length} model${dataset.transcripts.models.length === 1 ? "" : "s"}`
              : "no committed transcripts"
          }
          note="Read from committed assistant transcripts. Unlike the authorship estimate above, this is not inferred: each turn names the model that wrote it."
        >
          <TranscriptPanel
            summary={dataset.transcripts}
            note={dataset.transcriptsNote}
          />
        </Reading>

        {dataset.fileAttribution && (
          <Reading
            label="Files"
            meta={`${formatInt(dataset.fileAttribution.files.length)} files attributed`}
            note="Which files, not just how many lines. A file scores high when most of its lines arrived in commits the engine read as machine-shaped."
          >
            <FileAttributionPanel
              files={dataset.fileAttribution.files}
              directories={dataset.fileAttribution.directories}
              commitsWithFiles={dataset.fileAttribution.commitsWithFiles}
              commitsFailed={dataset.fileAttribution.commitsFailed}
            />
          </Reading>
        )}

        {dataset.timeline && (
          <Reading
            label="Timeline"
            meta={`${dataset.timeline.periods.length} periods`}
            note="Authorship across the repository's whole history, not one window. Each period is scored the same way the repository is."
          >
            <TimelinePanel timeline={dataset.timeline} />
          </Reading>
        )}

        <Reading
          label="Report"
          meta={`${formatPercent(authorship.share, 0)} machine-authored`}
          note="Every reading the instrument takes, with what it means. Figures describe the analysed window, not all history."
        >
          <Report dataset={dataset} attribution={metadata} authorship={authorship} />
        </Reading>
      </div>

      <footer className="rule-t mt-4 py-8 flex items-start justify-between gap-6 flex-wrap">
        <p className="font-mono text-[10px] leading-relaxed text-ink-3 max-w-[62ch]">
          Readings are derived from the GitHub REST API at request time and cached
          for five minutes. Authorship is estimated from commit arithmetic and
          repository structure.{" "}
          <Link
            href="/about"
            className="underline decoration-rule-strong underline-offset-2 hover:text-ink"
          >
            How the number is computed
          </Link>
          .
        </p>
        <Link
          href="/"
          className="font-mono text-[10px] text-ink-3 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
        >
          read another repository
        </Link>
      </footer>
    </main>
  );
}
