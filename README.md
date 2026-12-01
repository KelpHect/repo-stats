# Repository Instrument

Read a repository the way an instrument reads a signal: activity over time,
lines of code by language, and how much of the work a machine wrote.

**[repo-stats-sooty.vercel.app](https://repo-stats-sooty.vercel.app)**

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
| Whole-project burst | Corroborates. Files touched in one commit. |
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

## Calibration

Tested against real repositories, not invented cases.

| Repository | Expected | Reads |
|---|---|---|
| rust-lang/rust | human | 35% |
| jquery/jquery | human | 17% |
| nodejs/node | human | 15% |
| lodash/lodash | human | 13% |
| torvalds/linux | human | 11% |
| sindresorhus/got | human | 10% |
| chalk/chalk | human | 7% |
| expressjs/express | human | 18% |
| **ifilex/retrocraft** | **AI** | **96%** |

Human mean **15.8%**, maximum 35%. These are enforced as regression assertions:
if the human mean rises above 25%, or the known-AI repository drops below 85%,
the test fails.

```bash
npx tsx .ground-truth/calibrate.mjs      # 12 unit assertions
npx tsx .ground-truth/calibrate-real.mjs # 3 real-repository assertions
```

### Where it is wrong

- **A human pasting their own code** produces the same arithmetic as generation.
- **AI used in small increments** (accepting a 20-line suggestion) never fires
  the velocity signal. This is the largest blind spot.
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

## Features

- 53-week commit river, with machine-authored work capped in amber
- Contribution grid with per-day authorship
- Language composition, bytes exact and lines estimated
- Authorship figure with every commit and signal inspectable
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
