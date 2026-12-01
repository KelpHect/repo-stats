# Repository Instrument

Read a repository the way an instrument reads a signal: activity over time,
lines of code by language, and how much of the work a machine wrote.

**[repo.rusticstack.com](https://repo.rusticstack.com)**

---

## The problem with AI-usage trackers

Most of them look for `Co-authored-by` trailers. That works for developers who
commit through a tool that writes them. It does not work for the far more
common case: someone prompts an assistant, pastes the result, and commits it
under their own name with the message `update`.

The first version of this engine made exactly that mistake. Tested against a
repository that is entirely AI-written, it reported **1% declared / 36%
inferred**. The repository had no trailers, no bot identities, no AI config
files, 4.96% comment density and 0.19 JSDoc blocks per function. Every classic
"AI tell" was absent.

What it did have was arithmetic:

```
commit 1  "Initial commit"    201 lines,   1 file,  0 deletions
commit 2  "update"         13,003 lines,  34 files,  0 deletions
```

95 seconds apart. **137 lines per second.** A six-character message describing
thirteen thousand lines. Thirty-four files created whole, none revised.

That is the signature. Human work is iterative: it arrives in pieces, gets
deleted and rewritten, and the commit message scales with the size of the
change. Machine work arrives complete.

## How it works

The engine scores **how code arrived in the repository**, not what style it is
written in.

**Velocity gates the score.** A commit that adds thousands of lines within
minutes of the same author's previous commit is the one thing human work does
not produce. Size signals corroborate it but cannot stand alone, because
refactors, releases and vendored drops look identical.

| Signal | Role |
|---|---|
| Paste velocity | Gate. Lines per second against the same author's previous commit. |
| Deletion void | Corroborates. Code written in place carries revisions. |
| Message terseness | Corroborates. Characters of message per order of magnitude of change. |
| History compression | Repository-level. Output against real repository age. |
| AI tool config | Floor only. Verified config paths raise a minimum. |

**Excluded entirely**, because they carry the arithmetic of generated code
while having nothing to do with authorship:

- **Merge commits** — line counts aggregate work authored elsewhere. On
  rust-lang/rust, 57% of commits are merges and they carry 89% of additions.
- **Vendored dependencies and lockfiles** — on lodash, "Add npm-package" adds
  40,050 lines across 1,046 files.
- **Automation accounts** — Dependabot, Renovate, CI.

Output is line-weighted with a per-commit cap, so one enormous commit cannot
outvote the rest of the history.

### Signals that were measured and removed

Five signals were built, tested against real repositories, and deleted. They
are listed here because each one looks reasonable and none of them works.

| Signal | Why it failed |
|---|---|
| Whole-project burst (files touched) | Human p50 is 1-4 files, AI p50 is 4. Human 2-43% of commits touch 10+, AI 10%. Overlapping. |
| File revision (how often a file is edited) | Human repos span 4%-96% of files touched once. AI sits inside that range. |
| Message uniformity | nodejs/node scored 1.00, identical to AI. |
| Output consistency (IQR of commit sizes) | Human 4.6, AI 4.0. |
| Style discontinuity (stylometry over time) | AI repos 0.267, human repos split at an arbitrary pre-LLM date 0.293. AI scored *lower*. |

The pattern is consistent: signals about **how much code arrived at once**
work. Signals about **shape or style** do not, because human and machine
output overlap almost completely on those axes.

## Calibration

Tested against real repositories, not invented cases.

Two ground-truth sets, both large enough to mean something.

**Human** — commits made before 2022-06-01, when no LLM coding assistant
existed. That is a fact about what software existed, not an opinion about
style. Found by walking back through history with REST `until=`.

**AI** — repositories that commit an agent workspace or chat history
(`.specstory/history`, `.claude/agents`, `.cursor/rules`, `CLAUDE.md`),
found by GitHub code search. By construction those were written with an
assistant.

| Set | n | mean | median | p90 | max |
|---|---|---|---|---|---|
| Human (pre-2022) | 68 | **5.1%** | 3.0% | 12.0% | 22.0% |
| AI (committed workspace) | 107 | **96.0%** | 100% | 100% | — |

`median(AI) - p90(human) = 88 points`. Seven assertions enforce the
separation, so a change that narrows it fails the build.

```bash
npx tsx .ground-truth/calibrate.mjs            # 12 unit assertions
npx tsx .ground-truth/eval-two-sided.mjs       # 7 separation assertions
npx tsx .ground-truth/test-file-attr-assert.mjs # 6 per-file assertions
npx tsx .ground-truth/test-timeline-assert.mjs  # 4 timeline assertions
npx tsx .ground-truth/test-scaffold.mjs         # 6 scaffold assertions
```

### Where it is wrong

- **A human pasting their own code** produces the same arithmetic as generation.
- **AI used in small increments** (accepting a 20-line suggestion) never fires
  the velocity signal. This is the largest blind spot. Per-file attribution and
  the timeline narrow it, but neither closes it.
- **Squashed history** has the same shape as a generated one.
- **Generated code that was then heavily edited** scores lower than it should.

The `/about` page states all of this, and every commit's score and signals are
expandable on any repository page.

## Performance

The GitHub REST commit list does not include line counts, so a naive
implementation needs one request per commit: 300 commits is 300 requests,
measured at ~7.5 seconds and enough to exhaust the anonymous rate limit.

This uses GitHub's GraphQL API instead, which returns 100 commits *with* stats
per request. 300 commits is 3 requests. Measured: **6.2s → 86ms**.

GraphQL requires a token, so anonymous reads fall back to REST with a 30-commit
cap and say so.

## Four readings, in increasing order of trustworthiness

The app answers "how much AI" four ways. They are not redundant: each one
covers a case the others cannot.

**1. The estimate.** Share of lines that arrived in machine-shaped commits.
Works on any repository. Inferred from arithmetic, so it can be wrong, and the
page says so when the sample is thin.

**2. Per-file attribution.** Which files, not just how many lines. Opt-in,
because it costs one REST call per commit (~8s for 100 commits). A file's
score is the max of its own commit history and the repository prior, discounted
by how much history it has: a file with one tiny commit leans on the prior, a
substantial file can argue its way down. Measured: 57-point separation between
a known-AI repository and a known-human one at the file level.

**3. The timeline.** Authorship across the whole history, not one window. Six
periods sampled at evenly spaced points across the repository's real age, each
scored the same way the repository is. Detects takeovers: "human until March
2025, then machine". The first period is never a takeover, because a scaffold
import is not an adoption.

**4. Model attribution.** The only reading that is evidence rather than
inference. A committed SpecStory transcript names the model on every agent
turn, so this counts rather than estimates:

```
claude-opus-4-20250514       254 turns   Anthropic
claude-sonnet-4-5-20250929   109 turns   Anthropic
gpt-4.1                        8 turns   OpenAI
```

`vendorFor` maps 17 vendors including DeepSeek, Qwen, Kimi, GLM, Ernie,
MiniMax and Doubao, so Chinese coding models are attributed rather than
lumped into "unknown".

## Features

- 53-week commit river, with machine-authored work capped in amber
- Contribution grid with per-day authorship
- Language composition, bytes exact and lines estimated
- Authorship figure with every commit and signal inspectable
- Per-file and per-directory attribution, opt-in
- Timeline across the repository's whole history, opt-in
- Model attribution from committed chat transcripts, when present
- Author rollup with profile pictures
- GitHub OAuth, personal access tokens, or anonymous public reads
- Twelve readings with interpretation, not just numbers

## Stack

Next.js 16 (App Router) · React 19 · Tailwind CSS v4 · shadcn/ui · TypeScript

## Running locally

```bash
npm install
npm run dev
```

No configuration needed. Anonymous reads work immediately for public
repositories.

## GitHub access

Three paths:

**OAuth.** Set `GITHUB_OAUTH_CLIENT_ID` and `GITHUB_OAUTH_CLIENT_SECRET`.
Scopes requested are `read:user` and `read:org` — deliberately not `repo`,
because asking for write access to read is a bigger ask than this app needs.

**Personal token.** Paste one in the UI. Verified against GitHub, stored in an
httpOnly cookie, never in the client bundle or a URL.

**Anonymous.** Public repositories, 60 requests/hour, 30-commit cap.

### OAuth setup

GitHub has no API for creating OAuth apps, so the only automation is the App
Manifest flow, which this app implements:

1. Visit `/api/auth/oauth/manifest` on your deployment
2. Approve the app on GitHub (read-only contents and metadata, no write)
3. Copy the two environment variables it prints
4. Add them in Vercel and redeploy

The secret is shown once. If you lose it, regenerate it in the app settings.

## Deploying

```bash
npx vercel deploy --prod
```

Optional environment variables:

```
GITHUB_TOKEN=                  # deployment-level read access
GITHUB_OAUTH_CLIENT_ID=        # enables "Sign in with GitHub"
GITHUB_OAUTH_CLIENT_SECRET=
GITHUB_OAUTH_REDIRECT_URL=     # only if the derived callback is wrong
```

## Layout

```
src/
  app/
    page.tsx                     landing, no repository loaded
    repo/[owner]/[repo]/page.tsx the instrument
    about/page.tsx               the method, including failure modes
    api/…                        auth, OAuth, repo listing
  components/instrument/
    repo-picker.tsx              repository selection
    connect-panel.tsx            OAuth and token connection
    commit-river.tsx             the hero
    activity-grid.tsx            contribution grid
    language-bar.tsx             composition
    attribution-panel.tsx        the authorship figure and its evidence
    report.tsx                   every reading, with interpretation
  lib/
    ai/engine.ts                 the authorship engine
    ai/attribute.ts              metadata-declared AI (sub-finding)
    ai/signatures.ts             tool markers
    github/commits.ts            GraphQL and REST commit fetching
    github/fetch.ts              data layer
    github/auth.ts               token resolution
    github/oauth.ts              OAuth
    github/repo-ref.ts           shared parsing (client-safe)
    github/discover.ts           repo listing
```

`DESIGN.md` holds the palette, type scale and layout principles.

## Licence

MIT
