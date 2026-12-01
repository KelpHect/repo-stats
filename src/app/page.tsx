import { connection } from "next/server";
import Link from "next/link";
import { fetchRepoDataset } from "@/lib/github/fetch";
import { resolveAuth, verifyToken } from "@/lib/github/auth";
import { isOAuthEnabled } from "@/lib/github/oauth";
import { ConnectPanel } from "@/components/instrument/connect-panel";
import { RepoPicker } from "@/components/instrument/repo-picker";
import { CommitRiver } from "@/components/instrument/commit-river";
import { formatInt } from "@/lib/format";

export const instant = false;

/**
 * The landing page.
 *
 * No repository is loaded by default. The visitor chooses one, because the
 * instrument has nothing to say about a repository nobody asked about.
 *
 * The hero is the instrument itself: a real commit river, rendered from a
 * preview dataset and labelled as such. A marketing headline above a picture
 * of the product would be worse than just showing the product.
 */
export default async function Home() {
  await connection();

  const auth = await resolveAuth();
  const identity = auth.token ? await verifyToken(auth.token) : null;

  // Preview data for the hero. Explicitly synthetic, and labelled as such.
  const preview = await fetchRepoDataset("preview", "preview", { demo: true });

  return (
    <main className="mx-auto w-full max-w-[1180px] px-5 sm:px-8 lg:px-10">
      <header className="pt-8 md:pt-12 pb-6 flex items-baseline justify-between gap-4 flex-wrap">
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-[11px] text-ink-3">repository</span>
          <span className="font-mono text-[11px] text-ink-3">/</span>
          <span className="text-[13px] font-medium text-ink tracking-tight">
            instrument
          </span>
        </div>
        <a
          href="https://github.com"
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-[10px] text-ink-3 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
        >
          github.com
        </a>
      </header>

      {/* Hero: the claim, then the thing itself. */}
      <section className="pt-6 md:pt-10 pb-2">
        <h1
          className="text-[clamp(1.9rem,4.6vw,3.1rem)] leading-[1.04] font-semibold tracking-[-0.025em] text-ink max-w-[19ch]"
          style={{ fontVariationSettings: '"wdth" 100' }}
        >
          Read a repository the way an instrument reads a signal.
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2 max-w-[58ch]">
          Activity over time, lines of code by language, and how much of the
          work a machine wrote. The authorship figure is computed from how code
          arrived in the repository, so it works on projects that never used
          commit trailers.
        </p>
      </section>

      {/* Picker */}
      <section className="pt-6 pb-8">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_300px] gap-x-8 gap-y-6">
          <div>
            <RepoPicker />
          </div>
          <div>
            <div className="rail-label mb-1.5">GitHub access</div>
            <ConnectPanel
              initialIdentity={identity}
              currentRepo=""
              oauthEnabled={isOAuthEnabled()}
            />
          </div>
        </div>
      </section>

      {/* The instrument, as a preview. */}
      <section className="rule-t pt-6 pb-8">
        <div className="flex items-baseline justify-between gap-3 flex-wrap mb-3">
          <div className="rail-label">Commit activity, last 53 weeks</div>
          <div className="font-mono text-[10px] text-ink-3">
            preview · not a real repository
          </div>
        </div>
        <CommitRiver
          weeks={preview.weeks}
          totalCommits={preview.commits.length}
        />
        <p className="mt-3 font-mono text-[10px] text-ink-3">
          {formatInt(preview.commits.length)} commits · the amber cap is
          machine-authored work
        </p>
      </section>

      {/* What the reading contains. Structural, not decorative: these are the
          four things the instrument actually measures. */}
      <section className="rule-t pt-6 pb-10">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-6">
          <div>
            <h2 className="text-[13px] font-medium text-ink">Activity</h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
              A 53-week contribution grid, with machine-authored days marked, so
              volume and authorship read together.
            </p>
          </div>
          <div>
            <h2 className="text-[13px] font-medium text-ink">Composition</h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
              Lines of code by language. Bytes are exact from GitHub; lines are
              estimated and labelled as such.
            </p>
          </div>
          <div>
            <h2 className="text-[13px] font-medium text-ink">Authorship</h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
              The share of lines written by a machine, with every commit and
              signal that produced it open to inspection.
            </p>
          </div>
          <div>
            <h2 className="text-[13px] font-medium text-ink">Report</h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-2">
              Twelve readings with what each one means, plus a per-author
              rollup of who wrote what.
            </p>
          </div>
        </div>
      </section>

      <footer className="rule-t py-8 flex items-start justify-between gap-6 flex-wrap">
        <p className="font-mono text-[10px] leading-relaxed text-ink-3 max-w-[62ch]">
          Readings are derived from the GitHub REST API at request time.
          Authorship is estimated from commit arithmetic and repository
          structure, not from commit trailers alone.
        </p>
        <Link
          href="/about"
          className="font-mono text-[10px] text-ink-3 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
        >
          how the number is computed
        </Link>
      </footer>
    </main>
  );
}
