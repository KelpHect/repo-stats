import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "How the number is computed · Repository Instrument",
  description:
    "The method behind the AI authorship estimate: what it measures, what it cannot measure, and where it fails.",
};

/**
 * The method page.
 *
 * This exists because a number nobody can check is a number nobody should
 * trust. Every claim the instrument makes is stated here, including the cases
 * where it is wrong.
 */
export default function AboutPage() {
  return (
    <main className="mx-auto w-full max-w-[760px] px-5 sm:px-8 lg:px-10">
      <header className="pt-8 md:pt-12 pb-6 flex items-baseline justify-between gap-4">
        <Link
          href="/"
          className="font-mono text-[11px] text-ink-3 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
        >
          repository / instrument
        </Link>
        <Link
          href="/"
          className="font-mono text-[10px] text-ink-3 hover:text-ink transition-colors duration-100"
        >
          back
        </Link>
      </header>

      <article className="pb-16">
        <h1 className="text-[clamp(1.6rem,3.4vw,2.2rem)] leading-[1.1] font-semibold tracking-[-0.02em] text-ink">
          How the number is computed
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2 max-w-[64ch]">
          The authorship figure answers one question: of the lines added to this
          repository, what share arrived in a way that indicates a machine wrote
          them. It is not a measurement. It is an inference from evidence, and
          this page states exactly which evidence.
        </p>

        <Section title="Why not commit trailers">
          <p>
            The obvious approach is to look for AI markers in commit metadata:
            <Code>Co-authored-by: Claude</Code> trailers, bot identities,
            &ldquo;Generated with&rdquo; declarations. That approach is precise
            when it fires, and it almost never fires.
          </p>
          <p>
            Most AI-assisted work leaves no trace. Someone prompts an assistant,
            pastes the result, and commits it under their own name with the
            message <Code>update</Code>. There is no trailer, no bot account, and
            no declaration. A detector built on trailers reads that repository as
            human.
          </p>
          <p>
            The first version of this instrument made exactly that mistake. On a
            repository that was entirely AI-written, it reported 1% declared and
            a 36% upper bound. The metadata was empty because the metadata is
            usually empty.
          </p>
        </Section>

        <Section title="What it measures instead">
          <p>
            How code <em>arrives</em> in a repository, rather than what style it
            is written in. Human work is iterative: it arrives in pieces, gets
            deleted and rewritten, and the commit message tends to scale with the
            size of the change. Machine work arrives complete.
          </p>

          <Signal
            name="Paste velocity"
            strength="strongest"
            text="Lines added per second of wall-clock since the previous commit. Sustained human typing runs about 0.6 lines per second. A commit that adds thirteen thousand lines ninety-five seconds after the last one is 137 lines per second, which no input method produces except a paste."
          />

          <Signal
            name="Deletion void"
            strength="strong"
            text="Code written in place carries deletions, because people change their minds mid-edit. A large commit with essentially no deletions is code that was written somewhere else and pasted in whole. Measured as the ratio of deleted to added lines, and only applied to commits large enough for the ratio to mean anything."
          />

          <Signal
            name="Message does not match the change"
            strength="strong"
            text="A person who writes thirteen thousand lines describes what they did. A six-character message on a thirteen-thousand-line change is the message of someone who did not write the code and has nothing to say about it. Measured as characters of message per order of magnitude of change."
          />

          <Signal
            name="Whole-project burst"
            strength="moderate"
            text="Humans work in a file or two at a time. A single commit that creates or rewrites an entire project at once is a generation event."
          />

          <Signal
            name="History compression"
            strength="corroborating"
            text="Total output divided by the wall-clock span of the repository's history. A repository that produces its whole codebase in two minutes was not developed incrementally. This raises the estimate toward certainty but cannot establish it alone."
          />

          <Signal
            name="AI tool configuration"
            strength="corroborating"
            text="Committed configuration for an AI tool: .cursorrules, CLAUDE.md, AGENTS.md, .github/copilot-instructions.md, .aider.conf.yml, .windsurfrules, and about thirty others. Presence proves the tooling was used. It does not prove how much code was written with it, so it raises a floor rather than the estimate."
          />
        </Section>

        <Section title="How the signals combine">
          <p>
            Velocity gates the score. Everything else corroborates it.
          </p>
          <p>
            This is the central design decision, and it came from measurement
            rather than reasoning. The size signals — deletion void, message
            terseness, file burst — are all proxies for &ldquo;this commit is
            large and arrived whole&rdquo;. Humans produce commits like that
            constantly: refactors, releases, imports, vendored drops, branch
            merges. Run across eight well-known human repositories, treating
            those as independent evidence produced a mean of 55%, with
            rust-lang/rust at 80% and lodash at 88%. That is a broken
            instrument.
          </p>
          <p>
            Velocity is different in kind. It measures elapsed time against
            output, and a person cannot type faster than a person. A commit that
            adds thousands of lines within minutes of that author&apos;s own
            previous commit is the one thing here that human work does not
            produce.
          </p>
          <p>So the rule is:</p>
          <ul className="mt-2 space-y-2 pl-0 list-none">
            <li>
              <strong className="font-medium text-ink">No velocity evidence.</strong>{" "}
              The commit is capped low, no matter how large it is or how terse
              its message. Size alone is not authorship.
            </li>
            <li>
              <strong className="font-medium text-ink">Velocity present.</strong>{" "}
              Size signals corroborate, raising the estimate toward certainty.
            </li>
          </ul>
          <p>
            The repository figure is then weighted by lines, with a per-commit
            cap so a single enormous commit cannot outvote the rest of the
            history.
          </p>
        </Section>

        <Section title="What is excluded entirely">
          <p>
            Some commits carry the arithmetic of generated code while having
            nothing to do with authorship. These are removed before scoring,
            not discounted:
          </p>
          <ul className="mt-2 space-y-2 pl-0 list-none">
            <li>
              <strong className="font-medium text-ink">Merge commits.</strong>{" "}
              A merge&apos;s line counts aggregate work authored elsewhere. On
              rust-lang/rust, 57% of commits are merges and they carry 89% of
              all additions. Scoring them was the single largest source of
              error in the first version.
            </li>
            <li>
              <strong className="font-medium text-ink">
                Vendored dependencies and lockfiles.
              </strong>{" "}
              A package-manager dump arrives as one enormous commit with no
              deletions and a terse message. On lodash, &ldquo;Add
              npm-package&rdquo; adds 40,050 lines across 1,046 files.
            </li>
            <li>
              <strong className="font-medium text-ink">
                Automation accounts.
              </strong>{" "}
              Dependabot, Renovate, CI and release bots.
            </li>
          </ul>
          <p>
            Release and build commits are discounted rather than excluded,
            because they bundle build output from source authored earlier.
          </p>
        </Section>

        <Section title="Where this is wrong">
          <p>
            Being explicit about failure modes is the only way the number is
            usable.
          </p>
          <ul className="mt-2 space-y-2.5 pl-0 list-none">
            <li>
              <strong className="font-medium text-ink">
                A human pasting their own code.
              </strong>{" "}
              Someone who writes code in one repository and copies it into
              another produces the same arithmetic as a generation event. The
              bulk-import discount reduces this but cannot eliminate it.
            </li>
            <li>
              <strong className="font-medium text-ink">
                AI used in small increments.
              </strong>{" "}
              If someone accepts a twenty-line suggestion, reviews it, and commits
              it, the velocity and size signals never fire. That work is
              AI-assisted and this instrument will read it as human. This is the
              largest blind spot.
            </li>
            <li>
              <strong className="font-medium text-ink">
                Squashed history.
              </strong>{" "}
              A repository whose history was squashed into one commit has the
              same shape as a generated one. If the squash was of human work, the
              estimate is wrong.
            </li>
            <li>
              <strong className="font-medium text-ink">
                Generated code that was then heavily edited.
              </strong>{" "}
              Deletions and iteration messages will pull the score down, possibly
              below where it belongs.
            </li>
          </ul>
        </Section>

        <Section title="What the confidence level means">
          <p>
            Confidence describes how much evidence exists, not how high the
            number is. A repository with two commits can produce a high estimate
            at low confidence, and that is the honest reading: the arithmetic is
            unambiguous but there is very little of it.
          </p>
          <ul className="mt-2 space-y-2 pl-0 list-none">
            <li>
              <strong className="font-medium text-ink">High.</strong> Thirty or
              more commits analysed, with at least five carrying strong or
              definitive signals.
            </li>
            <li>
              <strong className="font-medium text-ink">Medium.</strong> Eight or
              more commits, with at least two strong signals.
            </li>
            <li>
              <strong className="font-medium text-ink">Low.</strong> Everything
              else. Treat the figure as indicative.
            </li>
          </ul>
        </Section>

        <Section title="Verifying it">
          <p>
            The engine is tested against real repositories with known or
            strongly inferable authorship, not just invented cases.
          </p>
          <p>
            Eight well-known human codebases — rust, node, jquery, lodash,
            linux, express, chalk, got — average <strong>15.8%</strong> with a
            maximum of 35%. A repository known to be entirely AI-written, with
            two commits and no metadata of any kind, reads <strong>95.8%</strong>.
          </p>
          <p>
            Those numbers are enforced as regression assertions. If a change
            pushes the human mean above 25%, or drops the known-AI repository
            below 85%, the test fails.
          </p>
          <p>
            Every commit and every signal behind the number on any repository
            page is expandable. If a commit is scored in a way you disagree with,
            the reason is shown in the same place as the score.
          </p>
        </Section>

        <div className="mt-10 pt-6 rule-t">
          <Link
            href="/"
            className="font-mono text-[11px] text-ink-2 hover:text-ink transition-colors duration-100 underline decoration-rule-strong underline-offset-2"
          >
            read a repository
          </Link>
        </div>
      </article>
    </main>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-9">
      <h2 className="text-[15px] font-medium text-ink tracking-[-0.01em]">
        {title}
      </h2>
      <div className="mt-2.5 space-y-2.5 text-[13px] leading-relaxed text-ink-2 [&_strong]:text-ink">
        {children}
      </div>
    </section>
  );
}

function Signal({
  name,
  strength,
  text,
}: {
  name: string;
  strength: string;
  text: string;
}) {
  return (
    <div className="mt-3 pl-3 rule-l">
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-[13px] font-medium text-ink">{name}</span>
        <span className="font-mono text-[9px] text-ink-3">{strength}</span>
      </div>
      <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{text}</p>
    </div>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code
      className="font-mono text-[11.5px] px-1 py-0.5"
      style={{ background: "var(--panel)", border: "1px solid var(--rule)" }}
    >
      {children}
    </code>
  );
}
