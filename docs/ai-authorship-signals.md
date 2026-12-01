# Detecting AI-authored code without trailers or bot identities

A structured, evidence-backed signal catalogue for estimating what share of a
repository's code a model wrote — using only what is visible in the working
tree and the commit graph.

Every signal below carries five fields:

| Field | Meaning |
|---|---|
| **Name** | Stable identifier, usable as a code key |
| **Look for** | Literal strings, regex, or structural predicate |
| **Reliability** | `definitive` / `strong` / `moderate` / `weak` |
| **Why it works** | The mechanism, not the folklore |
| **False-positive risk** | What else produces this, and how often |

Reliability is defined against a single question: *given this signal fires,
what is P(the code at this location was machine-written)?* It is **not** "how
often do AI tools produce this". Those are different quantities and conflating
them is the most common error in this literature.

---

## 0. What the number can and cannot mean

### 0.1 The measurement target

The output is a **line-weighted share**: of the lines added in the analysed
window, what fraction had a model as their immediate author.

```
share = Σ (score_i × additions_i) / Σ additions_i
```

This is deliberately not "fraction of commits" (a 3-line AI commit and a
3,000-line AI commit are not equal evidence) and not "fraction of files" (one
generated file can be the whole repo).

### 0.2 The four blind spots

These are structural. No signal in this document closes them, and any estimate
that claims to is wrong.

1. **Inline autocomplete is invisible.** A developer accepting Tab-completions
   produces no config file, no trailer, no unusual commit shape, and code that
   is stylistically continuous with their own. Research on repository-artifact
   detection states this explicitly: config files and co-author trailers "arise
   only in agentic mode… neither artifact arises from autocomplete-only usage"
   (arXiv:2606.13298, §1). Everything here detects *agentic or paste-based*
   authorship. Autocomplete share is a lower bound of zero.
2. **Human rewriting erases the signal.** Code generated then hand-edited to
   fit house style converges on human style. The estimate measures surviving
   authorship, not original authorship.
3. **Squash merges destroy commit shape.** Velocity, deletion-void and
   file-burst signals (the strongest process evidence) are computed from
   per-commit diffs. A repo that squash-merges everything presents one large
   synthetic commit per PR and will read as machine-generated regardless of who
   wrote it.
4. **Small samples are noise.** Under roughly 40 commits or 2,000 added lines,
   every signal here is within its own error bar. Report `low` confidence and a
   wide range, or refuse.

### 0.3 The calibration lesson from this repository

`.ground-truth/` holds a known 100%-AI repository (`ifilex/retrocraft`, two
commits, 13,204 lines, no metadata of any kind). Measured with
`.ground-truth/measure.mjs`:

| Metric | retrocraft | What the folklore predicts |
|---|---|---|
| Comment density | 5.28% | "AI over-comments" — did not fire |
| JSDoc blocks per function | 0.21 | "JSDoc on everything" — did not fire |
| AI phrase hits | 0.64/file | "… existing code …" — did not fire |
| Section dividers | 0 | "// ===== NAME =====" — did not fire |
| TODO / FIXME / HACK | 0.64/file | "AI leaves TODOs" — did not fire |
| `console.log` | 3.36/file | "AI leaves debug logs" — **fired, but as human-looking mess** |
| Mixed indentation | none | — |
| Generic identifier density | 4.72 / 100 lines | weak, ambiguous |

Every classic stylistic tell was absent from a repository that is entirely
machine-written, while the one "human mess" signal (`console.log`) was
*present*. This is the single most important calibration fact in this document:
**style signals have poor recall against real agentic output**, because agents
are instructed to write clean code and they comply.

The same repository is unmistakable on *process* grounds: 13,003 lines across 34
files in one commit, 95 seconds after a 201-line initial commit, zero deletions,
message body `"update"`.

Conclusion, and the design principle for everything below: **weight arrival
over appearance**. Style signals are priors that adjust a process-based
estimate; they are not classifiers.

### 0.4 Independent corroboration

A large-scale study of AI-generated code mined from real repositories
(arXiv:2603.27130) found the same thing from the other direction — the
differences that survive into committed code are *structural*, not cosmetic:

| Metric | AI | Human | Effect |
|---|---|---|---|
| Physical LOC per file | 256.57 | 192.68 | large |
| Blank-line ratio | 15.15% | 13.46% | small |
| **Comment ratio** | **18.01%** | **17.96%** | **none** |
| Duplicated-lines ratio | 18.69% | 25.89% | moderate (AI *less* duplicated) |
| Loop nesting depth | higher | lower | small |
| Conditional/boolean complexity | lower | higher | small |

The comment-ratio result (18.01% vs 17.96%) directly falsifies "AI code has
more comments" at file granularity. Any detector that scores comment *volume*
is measuring noise. What differs is comment *register* (§B), not comment
*quantity*.

---

## 1. Scoring architecture

### 1.1 Two figures, never averaged

Consistent with the existing engine (`src/lib/ai/engine.ts`), report two
numbers side by side and never blend them:

- **Provenance floor** — "AI tooling was definitely used in this repository."
  Binary-ish, from Category A. Says nothing about how much code.
- **Line-share estimate** — the percentage, from Categories B–F, with a range
  and a confidence level.

### 1.2 Noisy-OR per commit

Each signal `j` that fires contributes a weight `w_j` and a match strength
`m_j ∈ [0,1]`. Combine with noisy-OR so independent evidence accumulates with
diminishing returns and the result cannot exceed 1:

```
score_i = 1 − Π_j (1 − w_j · m_j)
```

Base weights by reliability tier:

| Tier | `w` |
|---|---|
| definitive | 0.90 |
| strong | 0.60 |
| moderate | 0.28 |
| weak | 0.10 |

`m_j` is the normalised count, e.g. `min(1, hits / expected_hits)` or
`min(1, density / threshold_density)`. A signal that fires once in 10,000 lines
should not carry the same weight as one that fires 40 times.

### 1.3 Three guardrails

Without these the model is confidently wrong on ordinary repositories.

**G1 — Family requirement.** Signals are grouped into families: `config`,
`comment`, `commit`, `structure`, `readme`, `absence`, `process`. A commit may
not exceed `score = 0.50` unless at least **two distinct families** fire. One
family alone is a hypothesis; two are evidence.

**G2 — Style-only cap.** If no `process` signal fires and no Category A file
exists, cap the repository share at **0.45**. Style cannot distinguish a
disciplined human from a model, and the ground-truth case proves style can be
entirely absent from model output. Reporting 80% on style alone is
unfalsifiable.

**G3 — Poisson surprise for absence signals.** Category F must be scored
against expected counts, not raw zeros (§F.0).

### 1.4 Confidence

| Level | Condition |
|---|---|
| `high` | ≥ 150 commits, ≥ 20,000 added lines, ≥ 3 families firing, ≥ 2 process signals |
| `medium` | ≥ 40 commits, ≥ 5,000 added lines, ≥ 2 families |
| `low` | anything less, or squash-merge detected, or > 60% of additions in a single commit |

### 1.5 Range, not point

Publish `share ± width` where

```
width = 0.30 − 0.10 × families_firing − 0.05 × (process_signals > 0)
```

clamped to `[0.05, 0.30]`. A single-family, style-only estimate is honest at
±30 points; a five-family estimate with process evidence at ±5.

---

## 2. Category A — AI tool configuration files

### A.0 What this category proves, and what it does not

Presence of any file below is **definitive evidence that an AI coding tool was
configured against this repository**. It is **not** evidence of how much code
the tool wrote. A repo can carry `.cursor/rules/` and have 2% AI code, or carry
nothing and be 100% AI (see §0.3).

Use Category A for three things only:

1. **Provenance floor** — report it as a separate fact.
2. **Prior adjustment** — a repo with agentic config is ~2–3× more likely to
   have high AI share than one without. Multiply the odds of the final share by
   `2.5` per distinct tool family present, capped at `×4`.
3. **Time-scoping** — the commit that *adds* the config file is the adoption
   date. Code before it is prior; code after it is candidate. This is the
   methodology used in arXiv:2606.13298 §3.2 (`git log --all --diff-filter=A`
   against literal pathspecs).

Two cautions:

- **Vendored config is not usage.** A `.cursorrules` copied from a template
  repo, or a `CLAUDE.md` added by a scaffolder, fires without the author ever
  running the tool. Content-validate ambiguous files (does the file contain
  project-specific paths, commands, or conventions?) before counting them.
  arXiv:2606.13298 does exactly this, accepting `.cursorrules` and
  `copilot-instructions.md` directly while content-validating `CLAUDE.md` and
  `AGENTS.md`.
- **`AGENTS.md` is now written by tools themselves.** Next.js 16's `next dev`
  writes and re-writes an `AGENTS.md` block on every run (see this repo's own
  `AGENTS.md`, which is a `<!-- BEGIN:nextjs-agent-rules -->` block). Treat a
  bare `AGENTS.md` containing only framework boilerplate as framework
  provenance, not AI-tool provenance.

### A.1 Detection regex (path-level)

Match against the repository tree, case-insensitively, anchored at a path
segment boundary. `(^|/)` is required — an unanchored `CLAUDE.md` matches
`docs/CLAUDE.md.bak`.

```js
const AI_CONFIG_PATHS = [
  // ---- Cursor ----
  { re: /(^|\/)\.cursorrules$/i,                          tool: "Cursor",        strength: "definitive" },
  { re: /(^|\/)\.cursor\/rules\/.*\.(mdc|md)$/i,          tool: "Cursor",        strength: "definitive" },
  { re: /(^|\/)\.cursor\/mcp\.json$/i,                    tool: "Cursor",        strength: "strong" },
  { re: /(^|\/)\.cursorignore$/i,                         tool: "Cursor",        strength: "moderate" },
  { re: /(^|\/)\.cursorindexingignore$/i,                 tool: "Cursor",        strength: "moderate" },

  // ---- Claude Code ----
  { re: /(^|\/)CLAUDE\.md$/i,                             tool: "Claude Code",   strength: "definitive" },
  { re: /(^|\/)CLAUDE\.local\.md$/i,                      tool: "Claude Code",   strength: "definitive" },
  { re: /(^|\/)\.claude\/(settings|settings\.local)\.json$/i, tool: "Claude Code", strength: "definitive" },
  { re: /(^|\/)\.claude\/(commands|agents)\/.*\.md$/i,    tool: "Claude Code",   strength: "strong" },
  { re: /(^|\/)\.claude\/skills\/.*\/SKILL\.md$/i,        tool: "Claude Code",   strength: "strong" },
  { re: /(^|\/)\.claude\/rules\/.*\.md$/i,                tool: "Claude Code",   strength: "strong" },
  { re: /(^|\/)\.mcp\.json$/i,                            tool: "MCP (multi)",   strength: "moderate" },
  { re: /(^|\/)\.worktreeinclude$/i,                      tool: "Claude Code",   strength: "moderate" },

  // ---- GitHub Copilot ----
  { re: /(^|\/)\.github\/copilot-instructions\.md$/i,     tool: "Copilot",       strength: "definitive" },
  { re: /(^|\/)\.github\/instructions\/.*\.instructions\.md$/i, tool: "Copilot",  strength: "definitive" },
  { re: /(^|\/)\.github\/prompts\/.*\.prompt\.md$/i,      tool: "Copilot",       strength: "strong" },
  { re: /(^|\/)\.github\/agents\/.*\.md$/i,               tool: "Copilot",       strength: "strong" },
  { re: /(^|\/)\.github\/chatmodes\/.*\.chatmode\.md$/i,  tool: "Copilot",       strength: "strong" },
  { re: /(^|\/)\.github\/hooks\/.*\.json$/i,              tool: "Copilot",       strength: "moderate" },
  { re: /(^|\/)\.vscode\/mcp\.json$/i,                    tool: "Copilot",       strength: "moderate" },

  // ---- Windsurf / Devin Desktop ----
  { re: /(^|\/)\.windsurfrules$/i,                        tool: "Windsurf",      strength: "definitive" },
  { re: /(^|\/)\.windsurf\/rules\/.*\.md$/i,              tool: "Windsurf",      strength: "definitive" },
  { re: /(^|\/)\.windsurf\/mcp_config\.json$/i,           tool: "Windsurf",      strength: "strong" },
  { re: /(^|\/)\.devin\/rules\/.*\.md$/i,                 tool: "Devin/Windsurf", strength: "definitive" },
  { re: /(^|\/)\.devin\/mcp_config\.json$/i,              tool: "Devin",         strength: "strong" },

  // ---- Aider ----
  { re: /(^|\/)\.aider\.conf\.ya?ml$/i,                   tool: "Aider",         strength: "definitive" },
  { re: /(^|\/)\.aider\.model\.settings\.ya?ml$/i,        tool: "Aider",         strength: "strong" },
  { re: /(^|\/)\.aiderignore$/i,                          tool: "Aider",         strength: "strong" },
  { re: /(^|\/)\.aider\.(chat\.history|input\.history|llm\.history)\.md$/i, tool: "Aider", strength: "strong" },
  { re: /(^|\/)CONVENTIONS\.md$/i,                        tool: "Aider",         strength: "moderate" },

  // ---- Continue ----
  { re: /(^|\/)\.continue\/rules\/.*\.md$/i,              tool: "Continue",      strength: "definitive" },
  { re: /(^|\/)\.continue\/config\.(ya?ml|json)$/i,       tool: "Continue",      strength: "definitive" },
  { re: /(^|\/)\.continue\/(prompts|mcpServers)\//i,      tool: "Continue",      strength: "strong" },

  // ---- Cline ----
  { re: /(^|\/)\.clinerules$/i,                           tool: "Cline",         strength: "definitive" },
  { re: /(^|\/)\.clinerules\//i,                          tool: "Cline",         strength: "definitive" },
  { re: /(^|\/)\.cline\/rules\//i,                        tool: "Cline",         strength: "definitive" },

  // ---- Roo Code ----
  { re: /(^|\/)\.roo\/rules(\-[a-z0-9-]+)?\//i,           tool: "Roo Code",      strength: "definitive" },
  { re: /(^|\/)\.roorules(\-[a-z0-9-]+)?$/i,              tool: "Roo Code",      strength: "definitive" },
  { re: /(^|\/)\.roomodes$/i,                             tool: "Roo Code",      strength: "definitive" },
  { re: /(^|\/)\.roo\/mcp\.json$/i,                       tool: "Roo Code",      strength: "strong" },

  // ---- Kiro ----
  { re: /(^|\/)\.kiro\/steering\/.*\.md$/i,               tool: "Kiro",          strength: "definitive" },
  { re: /(^|\/)\.kiro\/specs\//i,                         tool: "Kiro",          strength: "definitive" },
  { re: /(^|\/)\.kiro\/hooks\//i,                         tool: "Kiro",          strength: "strong" },
  { re: /(^|\/)\.kiro\/settings\/mcp\.json$/i,            tool: "Kiro",          strength: "strong" },

  // ---- Zed ----
  { re: /(^|\/)\.rules$/i,                                tool: "Zed",           strength: "moderate" },
  { re: /(^|\/)\.zed\/settings\.json$/i,                  tool: "Zed",           strength: "weak" },

  // ---- JetBrains AI Assistant / Junie ----
  { re: /(^|\/)\.aiassistant\/rules\/.*\.md$/i,           tool: "JetBrains AI",  strength: "definitive" },
  { re: /(^|\/)\.aiignore$/i,                             tool: "JetBrains AI",  strength: "moderate" },
  { re: /(^|\/)\.junie\/(AGENTS\.md|playbook\.md)$/i,     tool: "Junie",         strength: "definitive" },
  { re: /(^|\/)\.junie\/rules\/.*\.md$/i,                 tool: "Junie",         strength: "definitive" },
  { re: /(^|\/)\.junie\/guidelines(\/.*)?\.md$/i,         tool: "Junie",         strength: "definitive" },

  // ---- Sourcegraph Cody ----
  { re: /(^|\/)\.sourcegraph\/.*\.rule\.md$/i,            tool: "Cody",          strength: "moderate" },
  { re: /(^|\/)\.sourcegraph\/review-agent\.json$/i,      tool: "Cody",          strength: "strong" },

  // ---- Tabnine ----
  { re: /(^|\/)\.tabnine\//i,                             tool: "Tabnine",       strength: "strong" },

  // ---- OpenAI Codex ----
  { re: /(^|\/)AGENTS\.override\.md$/i,                   tool: "Codex",         strength: "definitive" },
  { re: /(^|\/)\.codex\/config\.toml$/i,                  tool: "Codex",         strength: "definitive" },
  { re: /(^|\/)\.codex\/skills\//i,                       tool: "Codex",         strength: "strong" },
  { re: /(^|\/)codex\.md$/i,                              tool: "Codex",         strength: "moderate" },

  // ---- Replit ----
  { re: /(^|\/)replit\.md$/i,                             tool: "Replit",        strength: "strong" },
  { re: /(^|\/)\.replit$/i,                               tool: "Replit",        strength: "moderate" },
  { re: /(^|\/)replit\.nix$/i,                            tool: "Replit",        strength: "moderate" },

  // ---- Warp ----
  { re: /(^|\/)WARP\.md$/i,                               tool: "Warp",          strength: "strong" },

  // ---- OpenHands ----
  { re: /(^|\/)\.openhands\/microagents\/.*\.md$/i,       tool: "OpenHands",     strength: "definitive" },
  { re: /(^|\/)\.openhands\//i,                           tool: "OpenHands",     strength: "strong" },

  // ---- Augment ----
  { re: /(^|\/)\.augment\/rules\/.*\.(md|mdc)$/i,         tool: "Augment",       strength: "definitive" },
  { re: /(^|\/)\.augment-guidelines$/i,                   tool: "Augment",       strength: "definitive" },

  // ---- Qodo ----
  { re: /(^|\/)\.pr_agent\.toml$/i,                       tool: "Qodo",          strength: "definitive" },
  { re: /(^|\/)best_practices\.md$/i,                     tool: "Qodo",          strength: "moderate" },

  // ---- SpecStory ----
  { re: /(^|\/)\.specstory\/history\//i,                  tool: "SpecStory",     strength: "definitive" },
  { re: /(^|\/)\.specstory\/\.project\.json$/i,           tool: "SpecStory",     strength: "strong" },

  // ---- Gemini CLI ----
  { re: /(^|\/)GEMINI\.md$/i,                             tool: "Gemini CLI",    strength: "definitive" },
  { re: /(^|\/)\.gemini\/settings\.json$/i,               tool: "Gemini CLI",    strength: "definitive" },
  { re: /(^|\/)\.gemini\/commands\/.*\.toml$/i,           tool: "Gemini CLI",    strength: "strong" },

  // ---- Amp ----
  { re: /(^|\/)\.amp\/settings\.json$/i,                  tool: "Amp",           strength: "strong" },

  // ---- OpenCode ----
  { re: /(^|\/)opencode\.jsonc?$/i,                       tool: "OpenCode",      strength: "strong" },
  { re: /(^|\/)\.opencode\/(agents?|skill)\//i,           tool: "OpenCode",      strength: "strong" },

  // ---- Factory Droid ----
  { re: /(^|\/)\.factory\/mcp\.json$/i,                   tool: "Factory",       strength: "strong" },

  // ---- Goose ----
  { re: /(^|\/)\.goosehints$/i,                           tool: "Goose",         strength: "definitive" },

  // ---- Amazon Q Developer ----
  { re: /(^|\/)\.amazonq\/rules\/.*\.md$/i,               tool: "Amazon Q",      strength: "definitive" },
  { re: /(^|\/)\.amazonq\/mcp\.json$/i,                   tool: "Amazon Q",      strength: "strong" },

  // ---- Kilo Code ----
  { re: /(^|\/)\.kilocoderules$/i,                        tool: "Kilo Code",     strength: "definitive" },
  { re: /(^|\/)\.kilocode\/rules\//i,                     tool: "Kilo Code",     strength: "definitive" },
  { re: /(^|\/)\.kilo\/kilo\.jsonc?$/i,                   tool: "Kilo Code",     strength: "strong" },

  // ---- Generic agent standard ----
  { re: /(^|\/)AGENTS\.md$/i,                             tool: "AGENTS.md",     strength: "moderate" },
  { re: /(^|\/)AGENT\.md$/i,                              tool: "AGENT.md",      strength: "moderate" },

  // ---- LLM documentation convention (NOT a coding tool) ----
  { re: /(^|\/)llms(-full)?\.txt$/i,                      tool: "llms.txt",      strength: "weak" },
];
```

### A.2 Per-tool reference table

| Tool | Exact paths | Reliability | Notes |
|---|---|---|---|
| **Cursor** | `.cursorrules`; `.cursor/rules/*.mdc` (recursive); `.cursor/mcp.json`; `.cursorignore`; `.cursorindexingignore` | definitive | `.cursorrules` is legacy but still read and still extremely common. `.cursorignore`/`.cursorindexingignore` are ignore-lists — moderate, since a security-minded human may add them without generating code. |
| **Claude Code** | `CLAUDE.md` (root or any subdir); `CLAUDE.local.md`; `.claude/settings.json`; `.claude/settings.local.json`; `.claude/commands/*.md`; `.claude/agents/*.md`; `.claude/skills/*/SKILL.md`; `.claude/rules/*.md`; `.mcp.json`; `.worktreeinclude` | definitive | Nested `CLAUDE.md` in subdirectories is the monorepo convention and is strong evidence of sustained use, not a one-off trial. |
| **GitHub Copilot** | `.github/copilot-instructions.md`; `.github/instructions/**/*.instructions.md`; `.github/prompts/*.prompt.md`; `.github/agents/*.md`; `.github/chatmodes/*.chatmode.md`; `.github/hooks/*.json`; `.vscode/mcp.json`; `AGENTS.md` | definitive | `.instructions.md` files carry `applyTo:` frontmatter globs — a distinctive structural marker. |
| **Windsurf** | `.windsurfrules`; `.windsurf/rules/*.md`; `.windsurf/mcp_config.json` | definitive | As of the Cognition acquisition, `.devin/rules/*.md` is now the **preferred** location and `.windsurf/rules/` the documented fallback. Both must be detected. |
| **Aider** | `.aider.conf.yml`; `.aider.model.settings.yml`; `.aiderignore`; `.aider.chat.history.md`; `.aider.input.history`; `CONVENTIONS.md` | definitive | Config is searched in home dir, repo root, and cwd — a repo-root copy is the committed signal. History files are usually gitignored; when committed they are near-proof. |
| **Continue** | `.continue/rules/*.md`; `.continue/config.yaml`; `.continue/config.json`; `.continue/prompts/`; `.continue/mcpServers/` | definitive | Rules files carry YAML frontmatter (`name`, `globs`, `alwaysApply`). |
| **Cline** | `.clinerules` (file); `.clinerules/` (dir); `.cline/rules/` | definitive | Both the legacy single file and the directory form are live. |
| **Roo Code** | `.roo/rules/`; `.roo/rules-{modeSlug}/`; `.roorules`; `.roorules-{modeSlug}`; `.roomodes`; `.roo/mcp.json` | definitive | `.roomodes` is a YAML custom-mode definition — highly specific. |
| **Kiro** | `.kiro/steering/*.md`; `.kiro/specs/**`; `.kiro/hooks/`; `.kiro/settings/mcp.json` | definitive | `steering/product.md`, `steering/tech.md`, `steering/structure.md` are **auto-generated by Kiro** from the repo — their presence is stronger than a hand-written rules file. `.kiro/specs/*/{requirements,design,tasks}.md` is the spec-driven triad. |
| **Zed** | `.rules`; plus compatibility reads of `.cursorrules`, `.windsurfrules`, `.clinerules`, `.github/copilot-instructions.md`, `AGENT.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` | moderate | `.rules` is only moderate because the filename is generic and predates AI (Zed's own docs mark it "replaced by Skills", kept for compatibility). Zed's compatibility list means a `.cursorrules` may indicate Zed, not Cursor — attribute to "agent tooling", not a specific vendor. |
| **JetBrains AI Assistant** | `.aiassistant/rules/*.md`; `.aiignore` | definitive | Confirmed in JetBrains' own help: creating a project rule produces `.aiassistant/rules/<name>.md` at the project root. Rules carry a `Rule type` (Always / Manual / Model-decided) in frontmatter. |
| **Junie (JetBrains)** | `.junie/AGENTS.md`; `.junie/playbook.md`; `.junie/rules/*.md`; `.junie/guidelines.md`; `.junie/guidelines/` | definitive | `guidelines.md` is the legacy format, still supported. `.junie/AGENTS.md` is current. |
| **Sourcegraph Cody** | `.sourcegraph/**/*.rule.md`; `.sourcegraph/review-agent.json` | moderate | `.rule.md` suffix is documented only by third-party tooling (Kodus), not by Sourcegraph primary docs — treat as **unverified**, weight accordingly. `review-agent.json` is confirmed in Sourcegraph's 6.0 changelog. |
| **Tabnine** | `.tabnine/` (directory); `.tabnine/agent/` | strong | Present in Tabnine's own repository for agent configuration. |
| **OpenAI Codex** | `AGENTS.md`; `AGENTS.override.md`; `.codex/config.toml`; `.codex/skills/`; `codex.md` (legacy) | definitive | `AGENTS.override.md` is Codex-specific and near-unambiguous. `project_doc_fallback_filenames` in `config.toml` names alternate instruction files. |
| **Devin** | `.devin/rules/*.md`; `.devin/mcp_config.json`; `AGENTS.md` | definitive | `.devin/rules/` is confirmed by Windsurf/Devin Desktop docs as the preferred rules location; `AGENTS.md` support is confirmed in Devin's own docs (16 KiB auto-included per file). |
| **Replit** | `replit.md`; `.replit`; `replit.nix` | strong / moderate | `replit.md` is the agent instruction file (strong). `.replit` and `replit.nix` are platform config and appear in many non-AI Replit projects — moderate at best. |
| **Lovable** | `lovable-tagger` in `package.json` / `vite.config.ts`; README strings (see E.3) | strong | The `componentTagger()` Vite plugin is injected by Lovable's scaffolder and is a very specific string. |
| **v0** | README strings (see E.3); `.v0/` (unverified) | moderate | No confirmed config directory. Detection is README-string based. |
| **Bolt** | *(none confirmed)* | — | No reliable in-repo marker found. Bolt exports a plain Vite/Next project with no signature file. Detect only via README or commit author. **Do not invent a `.bolt/` path.** |
| **Warp** | `WARP.md`; `AGENTS.md` | strong / moderate | `WARP.md` is the legacy filename; Warp now defaults to `AGENTS.md`, which is generic and therefore only moderate. |
| **OpenHands** | `.openhands/microagents/repo.md`; `.openhands/**` | definitive | The microagent path is highly specific. |
| **Augment** | `.augment/rules/**/*.md`; `.augment/rules/**/*.mdc`; `.augment-guidelines` | definitive | Rules are recursive and support `.md` and `.mdc`. |
| **Qodo** | `.pr_agent.toml`; `best_practices.md` | definitive / moderate | `.pr_agent.toml` is the documented configuration file for Qodo Merge (confirmed in Qodo's docs). `best_practices.md` is the conventional filename for its repo guidelines — moderate, since the name is generic. |
| **SpecStory** | `.specstory/history/*.md`; `.specstory/.project.json` | definitive | Committed chat history is the single most direct non-trailer evidence of AI authorship that exists — it contains the actual prompts. |
| **Gemini CLI** | `GEMINI.md`; `.gemini/settings.json`; `.gemini/commands/*.toml` | definitive | `GEMINI.md` is also read by Zed and others as a compatibility file. |
| **Amp** | `AGENTS.md`; `.amp/settings.json`; `.agents/skills/` | strong | Amp reads `AGENTS.md` from cwd upward plus `$HOME/.config/amp/AGENTS.md`. |
| **OpenCode** | `AGENTS.md`; `opencode.json` / `opencode.jsonc`; `.opencode/agents/*.md`; `.opencode/skill/` | strong | Discovers `.opencode` directories from cwd to filesystem root. |
| **Factory Droid** | `AGENTS.md`; `.factory/mcp.json` | strong | |
| **Goose** | `.goosehints`; `~/.config/goose/config.yaml` | definitive | `.goosehints` is unambiguous. |
| **Amazon Q Developer** | `.amazonq/rules/**/*.md`; `.amazonq/mcp.json` | definitive | `rules/memory-bank/{product,structure,tech}.md` are **auto-generated** by Q's "Generate Memory Bank" — same triad shape as Kiro steering, and equally strong. |
| **Kilo Code** | `.kilocoderules`; `.kilocode/rules/`; `.kilo/kilo.jsonc` | definitive | |
| **Trae** | `.trae/rules/` | moderate | Third-party sources only; unverified against primary docs. |
| **llms.txt** | `llms.txt`; `llms-full.txt` at repo root | weak | **Not an AI coding tool config.** It is a documentation convention (llmstxt.org v2.1) for making docs readable by LLMs. A human can write one by hand. Include only as a weak prior. |

### A.3 Content validation for ambiguous files

For `AGENTS.md`, `CLAUDE.md`, `.rules`, `CONVENTIONS.md`, `best_practices.md`,
`llms.txt` — check the body before counting:

```js
// Project-specific content: paths, commands, or conventions that only make
// sense for this repo. Generic boilerplate does not count.
const PROJECT_SPECIFIC = [
  /`[^`]*\/(src|app|lib|packages|services)\/[^`]*`/,   // real paths
  /\b(npm|pnpm|yarn|bun|cargo|go|pytest|make)\s+(run|test|build|install)\b/i,
  /\b(do not|don't|never|always|must|prefer)\b.{0,80}\b(use|import|call|name|place)\b/i,
];
const isProjectSpecific = PROJECT_SPECIFIC.some((re) => re.test(body));
```

A file that fails all three is boilerplate — count it at `weak`, not
`definitive`.

### A.4 Adoption-date extraction

```bash
git log --all --diff-filter=A --format='%H %aI' -- '.cursorrules' '.cursor/rules/*'
```

The earliest such commit is the adoption date. Everything before it is
pre-adoption and should be excluded from the AI-share denominator unless other
evidence covers it.

---

## 3. Category B — Comment style

### B.0 The central finding: register, not volume

Comment *volume* does not distinguish AI code (18.01% vs 17.96%,
arXiv:2603.27130). Comment *register* does. The distinction is:

- **Human comments explain why**, reference tickets, apologize, date
  themselves, name people, swear, or are absent.
- **Model comments explain what**, restate the signature, narrate the change,
  and address the reader.

This is not folklore. It is a direct consequence of how these models are
trained: instruction-tuning rewards helpful, self-explanatory output, and
code-comment corpora are dominated by docstring-style "what it does" text.
EFF's AI-code policy guidance makes the same point prescriptively — comments
and docs should be human-authored because model-written ones restate the code.

The practical consequence for scoring: **a comment-style signal should fire on
the presence of a specific phrase or a specific structural pattern, never on
"there are a lot of comments".**

### B.1 Elision and placeholder comments — the strongest comment signal

**What it is.** When a model is asked to rewrite part of a file, it emits a
marker meaning "the unchanged remainder goes here". If that marker survives
into a commit, it is direct proof that a model's output was pasted in
unreviewed. This is the only comment signal that is close to definitive,
because no human writes `// ... existing code ...` in their own source.

**Look for.**

```js
const ELISION_PATTERNS = [
  // "... existing code ...", "... rest of the code ...", "... unchanged ..."
  /(?:\/\/|#|\/\*|<!--|--)\s*\.{2,3}\s*(?:the\s+)?(?:existing|rest|remaining|unchanged|other|previous|old)\b[^\n]{0,60}(?:code|file|implementation|content|methods?|functions?|lines?)?[^\n]{0,20}\.{0,3}/i,

  // "rest of the code remains the same" / "remains unchanged" / "stays the same"
  /\b(?:the\s+)?rest\s+of\s+(?:the\s+)?(?:code|file|function|implementation|class|method)\b[^\n]{0,40}\b(?:remains?|stays?|is)\b[^\n]{0,20}\b(?:the\s+same|unchanged|identical|as\s+is)\b/i,

  // "existing code remains unchanged" / "unchanged code omitted"
  /\b(?:existing|unchanged|omitted|remaining)\s+(?:code|lines?|portion|section)\b[^\n]{0,30}\b(?:remains?|stays?|omitted|unchanged|here)\b/i,

  // "code omitted for brevity" / "truncated for brevity"
  /\b(?:omitted|truncated|elided|skipped)\s+for\s+(?:brevity|clarity|space)\b/i,

  // "same as before" / "as before" standing alone in a comment
  /(?:\/\/|#)\s*(?:same\s+as\s+before|as\s+before|no\s+changes?)\s*$/im,

  // "keep the rest unchanged" / "leave the rest as is"
  /\b(?:keep|leave)\s+(?:the\s+)?(?:rest|remainder|everything\s+else)\b[^\n]{0,30}\b(?:unchanged|as\s+is|intact)\b/i,

  // Bare ellipsis comment: "// ..." or "# ..." alone on a line
  /^\s*(?:\/\/|#)\s*\.{3,}\s*$/m,

  // "your code here" / "your implementation here" / "add your code"
  /\b(?:your|the)\s+(?:code|implementation|logic|function\s+body)\s+(?:goes\s+)?here\b/i,
  /\badd\s+(?:your|the)\s+(?:code|implementation|logic)\s+here\b/i,
  /\bimplementation\s+(?:goes\s+)?here\b/i,
  /\b(?:TODO|FIXME)?:?\s*implement\s+(?:this|here|me)\b/i,
];
```

**Reliability: definitive** when matched in a committed source file. This is not
a probabilistic claim — the string is a model artifact.

**Why it works.** These phrases are *edit-format scaffolding*, not code. Aider's
`diff`/`udiff` formats ask the model to return only changed regions; Cursor's
apply model and Cline's diff protocol do the same. When the apply step fails or
the user pastes raw model output, the scaffolding lands in the file. The
`aidermacs` issue tracker has a bug titled *"Most of my source file removed or
replaced with `// ... rest of the file`"* — the failure mode is well attested.

**False-positive risk: low, but not zero.**
- Tutorial and documentation repos legitimately contain `// ... existing code ...`
  inside fenced examples. **Mitigate:** skip files under `docs/`, `examples/`,
  `tutorial/`, `*.md`, and `*.mdx`; skip matches inside fenced code blocks.
- Deliberate placeholder scaffolding in a template repo (`create-*-app`) is
  human-written. **Mitigate:** if the same string appears in > 20 files, it is a
  template, not an accident — downgrade to `moderate`.
- Elision markers in *test fixtures* that assert on generated text. Rare.
- A human writing `// TODO: implement` in a stub is ordinary. This pattern is
  therefore `strong`, not `definitive`, when it is the *only* match.

**Scoring.** One elision hit in a file is enough to mark that file's added lines
at `score ≥ 0.9`. Two or more distinct elision phrases in one repository is a
repo-level `definitive` process signal.

### B.2 Change-narration comments

**What it is.** Comments that describe the *edit* rather than the *code* —
written as if explaining the diff to a reviewer.

**Look for.**

```js
const NARRATION_PATTERNS = [
  /\b(?:the\s+)?fix\s+(?:is|was|here)\b(?!\s+(?:in|for|at)\s+#?\d)/i,
  /\bpreviously\b[^\n]{0,60}\b(?:now|instead|but)\b/i,
  /\b(?:changed|updated|modified|refactored|renamed|moved)\s+(?:from|to)\b/i,
  /\bas\s+(?:requested|discussed|mentioned|suggested|agreed)\b(?!\s+(?:in|by|on|at)\s+#?\d)/i,
  /\bthis\s+(?:fix|change|update|refactor|patch)\s+(?:fixes|addresses|resolves|handles|ensures|adds|removes)\b/i,
  /\bnow\s+(?:uses?|returns?|handles?|supports?|works?)\b/i,
  /\b(?:was|were)\s+(?:previously|originally)\b/i,
  /\bno\s+longer\b[^\n]{0,50}\b(?:uses?|returns?|throws?|exists?)\b/i,
  /\bI(?:'ve|\s+have)?\s+(?:added|removed|changed|updated|fixed|refactored|moved|renamed)\b/i,
  /\b(?:added|removed|introduced)\s+(?:a\s+)?(?:new\s+)?(?:check|guard|validation|helper|fallback)\b/i,
];
```

**Reliability: strong.**

**Why it works.** A comment is written once and read many times; a human writing
for future readers describes the code as it *is*. A model producing a diff
describes the *transition*, because the transition is what it was asked to
produce. The `no-comment-hook` project catalogues exactly this as its
"change-narration" category, with `the fix is`, `previously`, `as requested`,
`changed to async` as canonical examples.

**False-positive risk: moderate.** Real humans do write `// changed from X to Y`
during a migration, and `// as requested in #123` is a legitimate review
reference. **Mitigate:** require the phrase to appear without an issue/PR
reference nearby (`#\d+`, `GH-`, `JIRA-`, a URL). A narration comment that cites
a ticket is human.

### B.3 Over-explanation and redundancy

**What it is.** A comment that restates the line beneath it, or a docstring that
restates the signature.

**Look for.**

```js
// Redundant comment: comment text is a near-verbatim restatement of the
// following line's identifiers.
// Heuristic — tokenise both, compare content-word overlap.
function isRedundant(comment, nextLine) {
  const stop = new Set(["the","a","an","this","that","to","of","for","in","is","it","and","or","with","from"]);
  const words = (s) => s.toLowerCase().match(/[a-z][a-z0-9]+/g)?.filter(w => !stop.has(w)) ?? [];
  const c = new Set(words(comment));
  const n = words(nextLine);
  if (c.size === 0 || n.length === 0) return false;
  const overlap = n.filter(w => c.has(w)).length / n.length;
  return overlap >= 0.6;
}
```

Canonical shapes to match literally:

```js
const REDUNDANT_PATTERNS = [
  /\/\/\s*initialize\s+(?:the\s+)?\w+/i,
  /\/\/\s*(?:declare|define|create|set)\s+(?:the\s+)?\w+\s+(?:variable|array|object|function)/i,
  /\/\/\s*(?:increment|decrement)\s+(?:the\s+)?\w+/i,
  /\/\/\s*(?:loop|iterate)\s+(?:through|over)\s+(?:the\s+)?\w+/i,
  /\/\/\s*return\s+(?:the\s+)?(?:result|value|response|data)\b/i,
  /\/\/\s*check\s+if\s+(?:the\s+)?\w+\s+(?:is|exists|has)\b/i,
  /\/\/\s*(?:get|fetch|retrieve)\s+(?:the\s+)?\w+\s+from\s+(?:the\s+)?\w+/i,
  /\/\/\s*(?:handle|process)\s+(?:the\s+)?(?:error|response|result|data)\b/i,
  /\/\/\s*(?:import|export)\s+(?:the\s+)?\w+/i,
];
```

**Reliability: moderate.**

**Why it works.** Models are trained to produce self-documenting output and are
rewarded for it. `deslop` lists "verbose obvious comments ('Initialize the
variable')" as a medium-severity AI-slop pattern; `vibecheck` has an
"over-commenting" detector at 10% weight. The mechanism is real but the
behaviour is also taught to juniors, and linters like `eslint-plugin-jsdoc`
enforce docstring presence mechanically.

**False-positive risk: high.**
- Junior developers and CS coursework.
- Codebases with a documentation mandate (public-sector, regulated, Java/Spring
  shops with Javadoc gates).
- Generated API clients and protobuf/gRPC stubs — **always** exclude
  `*.pb.go`, `*_pb2.py`, `*.g.cs`, `*.generated.*`, `*.d.ts` from
  `node_modules`, and anything under `vendor/`, `third_party/`, `dist/`.
- **Mitigate:** require density, not presence. Score only when redundant
  comments exceed ~25% of comment lines *and* the file has ≥ 30 comment lines.

### B.4 Section dividers

**What it is.** Banner comments used as visual structure.

```js
const DIVIDER_PATTERNS = [
  // // ===== NAME =====   // ----- NAME -----   # ===== NAME =====
  /^\s*(?:\/\/|#|--|\/\*)\s*[=\-*#~_]{4,}\s*\S.*\S\s*[=\-*#~_]{4,}\s*(?:\*\/)?\s*$/m,
  // /* ===== NAME ===== */ on one line
  /^\s*\/\*\s*[=\-*#~_]{4,}.*[=\-*#~_]{4,}\s*\*\/\s*$/m,
  // // ---------- Section ----------
  /^\s*(?:\/\/|#)\s*-{5,}\s*\S.{0,60}\s*-{5,}\s*$/m,
  // // ***** Section *****
  /^\s*(?:\/\/|#)\s*\*{4,}\s*\S.{0,60}\s*\*{4,}\s*$/m,
];
```

**Reliability: weak.**

**Why it works.** It barely does. This is the most over-claimed signal in the
popular literature. The ground-truth measurement in §0.3 found **zero** section
dividers in a 100%-AI repository. Models emit dividers when asked to write a
long single file, but agents writing many small files have no reason to.

**False-positive risk: very high.** Section dividers are a decades-old
human convention — they predate LLMs by forty years, appear in every
`// ===== CONSTANTS =====` C file, and are enforced by some house styles.
**Do not score this above `weak`, and do not let it contribute more than 0.05
to a commit score.** It is included here because it was requested, and because
its *absence* from the ground-truth repo is itself instructive.

### B.5 Conversational leakage

**What it is.** Chat register surviving into source: first person, direct
address, offers to help.

```js
const CONVERSATIONAL_PATTERNS = [
  /\b(?:here'?s?|here\s+is)\s+(?:the|a|an|how|what|your)\b/i,
  /\blet\s+me\s+(?:know|explain|walk|show|help)\b/i,
  /\bI'?ll\s+(?:add|create|implement|update|fix|use|make|write|refactor)\b/i,
  /\bI'?ve\s+(?:added|created|implemented|updated|fixed|refactored)\b/i,
  /\bwe'?ll\s+(?:need|use|add|create)\b/i,
  /\byou\s+(?:can|could|may|should|might)\s+(?:now|also|then|use|add|call|pass|set)\b/i,
  /\b(?:feel\s+free|don'?t\s+hesitate)\s+to\b/i,
  /\bhope\s+(?:this|that)\s+helps\b/i,
  /\bas\s+an\s+AI\s+(?:language\s+model|assistant|model)\b|\bas\s+a\s+language\s+model\b/i,
  /\b(?:certainly|sure|of\s+course)[,!.]\s/i,
  /\bnote\s+that\b/i,
  /\bimportant:\s/i,
  /\bkeep\s+in\s+mind\s+that\b/i,
  /\bthis\s+(?:function|method|component|class|module|hook|helper)\s+(?:is\s+responsible\s+for|handles|does|takes|returns|will|allows|provides|ensures|serves)\b/i,
];
```

**Reliability: strong** for the first nine (`here's`, `let me`, `I'll`,
`you can now`, `hope this helps`). **Weak** for `note that`, `important:`, and
`this function …` — see below.

**Why it works.** Chat text and code text occupy different registers. A model
that has just been conversing sometimes fails to switch, and the failure is
lexically distinctive. `note that` / `important:` / `this function handles` are
included in the brief but are genuinely weak: they are ordinary technical
prose, extremely common in human-written docs, and `this function` is the
default subject of every hand-written JSDoc block in existence.

**False-positive risk:**
- `here's` / `let me` / `I'll` in comments: **low** — a human writing a code
  comment rarely addresses the reader.
- `note that` / `important:`: **very high** — RFCs, specs, and 30 years of
  human comments. Score at `weak`, cap contribution at 0.05.
- `you can now` in a CHANGELOG is normal. Exclude `CHANGELOG*`, `HISTORY*`,
  `NEWS*`, `RELEASE*`.

**Mitigate** by requiring these to appear in a comment attached to code
(not in a Markdown file, not in a string literal, not in a test fixture).

### B.6 Docstring-on-everything

**What it is.** JSDoc/docstring coverage approaching 100% of functions,
including trivial ones, with a uniform tag set.

```js
// Coverage: fraction of function declarations immediately preceded by a
// doc block. AI-typical: > 0.8. Human-typical: 0.1–0.4.
const DOC_BLOCK = /\/\*\*[\s\S]*?\*\//;
const FUNC_DECL = /\b(?:function\s+\w+|(?:const|let)\s+\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>|(?:public|private|protected|static|async)\s+\w+\s*\()/g;

// Uniform tag set: every block carries @param/@returns, even when trivial.
const TAG_UNIFORMITY = /@param\s+\{?\w+\}?\s+\w+[\s\S]{0,400}@returns?\b/;
```

**Reliability: moderate.**

**Why it works.** Models are trained on well-documented code and default to
documenting everything, including one-line getters. The ground-truth
measurement found only 0.21 JSDoc blocks per function in the AI repo — so this
signal has **poor recall** — but where it does fire at high coverage it is
meaningful, because humans rarely sustain 100% coverage on trivial functions.

**False-positive risk: high.** `eslint-plugin-jsdoc` with `require-jsdoc`,
TypeScript `--declaration` workflows, public library APIs, and any repo with a
"document all exports" rule. **Mitigate:** require coverage > 0.8 *and* the
presence of doc blocks on functions with ≤ 3 lines of body *and* no
`eslint-plugin-jsdoc` in `devDependencies`.

### B.7 Comment density — do not use

Explicitly listed to be excluded. Measured 18.01% (AI) vs 17.96% (human) in
arXiv:2603.27130, and 5.28% in the 100%-AI ground-truth repo. Comment density
carries no signal. Any detector using it is fitting noise.

### B.8 Comment scoring summary

| Signal | Reliability | Weight | Cap |
|---|---|---|---|
| B.1 Elision / placeholder | definitive | 0.90 | — |
| B.2 Change narration | strong | 0.60 | — |
| B.3 Redundant comment | moderate | 0.28 | density-gated |
| B.4 Section dividers | weak | 0.10 | ≤ 0.05 contribution |
| B.5 Conversational leakage | strong (subset) | 0.60 / 0.10 | split by phrase class |
| B.6 Docstring coverage | moderate | 0.28 | gated on linter absence |
| B.7 Comment density | none | 0 | never |

---

## 4. Category C — Commit message style

### C.0 What commit style can and cannot tell you

Commit messages are the highest-leverage *cheap* signal: they are already in the
data you have, they cost nothing to parse, and they are strongly bimodal.

But three warnings before any regex:

1. **Commit style is a property of the developer, not the tool.** A developer who
   has written Conventional Commits for six years will produce perfect
   Conventional Commits with or without an assistant. A developer who writes
   `update` will write `update` after prompting Claude for 4,000 lines.
2. **The strongest commit signal is not style — it is mismatch.** A six-character
   message on a 13,000-line commit is evidence. A perfect Conventional Commit on
   a 12-line commit is not.
3. **Agents are instructed to write good messages.** Claude Code, Codex, and
   Copilot CLI all ship system prompts telling the model to write clear,
   imperative, conventional commit messages. So agentic commits are *designed*
   to look like good human commits. This caps the achievable reliability of
   every signal in this section at `moderate` unless combined with a mismatch
   signal.

The single most reliable commit-message finding in the literature: in a study of
33,580 agent-authored PRs across five agents, **Devin produced conventional
commits 48.9% of the time**, and **Codex produced multiline commits 67.5% of the
time** — both far above the human baseline for the same repositories
(arXiv:2601.17406). The signal is real but the rates are ~50–70%, not ~95%.

### C.1 Conventional-commit perfection

**Look for.**

```js
const CONVENTIONAL = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9\-\.\/]+\))?!?:\s+\S/;

// "Perfection" = conventional AND scope present AND body structured AND
// no deviation anywhere in the window.
function conventionalPerfection(commits) {
  const cc = commits.filter(c => CONVENTIONAL.test(c.subject));
  const withScope = cc.filter(c => /^[a-z]+\([a-z0-9\-\.\/]+\)/.test(c.subject));
  const withBody = cc.filter(c => c.message.split("\n").length > 2);
  return {
    rate: cc.length / commits.length,
    scopeRate: cc.length ? withScope.length / cc.length : 0,
    bodyRate: cc.length ? withBody.length / cc.length : 0,
  };
}
```

**Reliability: moderate** — and only in the *perfection* configuration:
`rate > 0.9` **and** `scopeRate > 0.7` **and** `bodyRate > 0.5` **and** zero
non-conforming subjects in the window.

**Why it works.** Sustaining 100% conformance across dozens of commits requires
either a commitlint hook (which would be visible in `package.json` /
`.husky/` / `.commitlintrc*` — check first and **suppress the signal if
present**) or a generator. A model generating the message from the diff produces
a well-formed subject every time; humans drift under deadline.

**False-positive risk: high.** Conventional Commits is a widely adopted
standard with tooling (`commitizen`, `commitlint`, `semantic-release`,
`cz-git`). Repos using `semantic-release` will show 100% conformance by
construction. **Mitigate:** if any of `.commitlintrc*`, `commitlint.config.*`,
`.husky/commit-msg`, `commitizen` in `devDependencies`, or a
`semantic-release` config exists, drop this signal to `weak` (weight 0.10).

### C.2 Emoji prefixes

**Look for.** The specific gitmoji set named in the brief, plus the wider
gitmoji.dev vocabulary:

```js
const GITMOJI = {
  "✨": "sparkles: new feature",
  "🎨": "art: improve structure/format",
  "🐛": "bug: fix a bug",
  "✅": "white_check_mark: add/update tests",
  "🚀": "rocket: deploy stuff",
  "📝": "memo: documentation",
  "♻️": "recycle: refactor code",
  "🔧": "wrench: add/change config",
  "📦️": "package: add/update compiled files or packages",
  "💄": "lipstick: UI and style files",
  "⚡️": "zap: improve performance",
  "🔥": "fire: remove code or files",
  "🚨": "rotating_light: fix compiler/linter warnings",
  "💚": "green_heart: fix CI build",
  "🔒️": "lock: fix security or privacy issues",
  "🔀": "twisted_rightwards_arrows: merge branches",
  "🏗️": "building_construction: architectural changes",
  "🧪": "test_tube: add a failing test",
  "🩹": "adhesive_bandage: simple fix for a non-critical issue",
  "🥅": "goal_net: catch errors",
  "💡": "bulb: add/update comments in source code",
  "🌐": "globe_with_meridians: internationalization",
  "♿️": "wheelchair: improve accessibility",
  "🚧": "construction: work in progress",
  "🔊": "loud_sound: add/update logs",
  "🔇": "mute: remove logs",
  "👷": "construction_worker: add/update CI build system",
  "📈": "chart_with_upwards_trend: add/update analytics",
  "🎉": "tada: begin a project",
  "🚑️": "ambulance: critical hotfix",
  "🚚": "truck: move/rename resources",
  "🩺": "stethoscope: add/update healthcheck",
  "🧵": "thread: multithreading/concurrency",
  "🦺": "safety_vest: validation",
  "✈️": "airplane: improve offline support",
};

// Leading emoji, optionally followed by a conventional-commit type.
const EMOJI_PREFIX = /^(\p{Extended_Pictographic}(?:\uFE0F)?)\s*(?:[a-z]+(?:\([^)]+\))?!?:\s*)?/u;
```

**Reliability: weak.**

**Why it works.** It mostly does not. Gitmoji is a *human* convention with a
published spec (gitmoji.dev) and a CLI (`gitmoji -c`) that predates LLM commit
generation by years. Models do emit emoji when the repo's history is full of
them — because they read the history — which means the signal is partly
self-reinforcing and partly circular.

**False-positive risk: very high.** Any repo using `gitmoji-cli`, `cz-gitmoji`,
or a team convention. Also: an emoji prefix on a *single* commit is meaningless;
what would matter is a *shift* in emoji usage coinciding with a shift in commit
shape. **Score at 0.10 maximum, and only when emoji-prefixed commits exceed 40%
of the window and the repo has no `gitmoji` dependency.**

### C.3 Structured bulleted bodies

**Look for.**

```js
// Body that is a bulleted list, where bullets are verb phrases, and the
// list is preceded by a summary line.
const BULLET_BODY = /^(?:[-*•]\s+\S.{0,120}\n){2,}/m;

// The distinctive shape: summary, blank line, 3–7 bullets, no other prose.
function structuredBody(message) {
  const lines = message.split("\n");
  if (lines.length < 4) return false;
  const bullets = lines.filter(l => /^\s*[-*•]\s+/.test(l));
  if (bullets.length < 3) return false;
  // Every bullet starts with a verb in a small set.
  const VERB = /^\s*[-*•]\s+(add|adds|added|update|updates|updated|fix|fixes|fixed|remove|removes|removed|improve|improves|improved|refactor|refactors|refactored|implement|implements|implemented|ensure|ensures|ensured|handle|handles|handled|support|supports|supported|enable|enables|enabled|allow|allows|allowed|introduce|introduces|introduced|simplify|simplifies|simplified|enhance|enhances|enhanced|optimize|optimizes|optimized|clean|cleans|cleaned|move|moves|moved|rename|renames|renamed)\b/i;
  const verbBullets = bullets.filter(b => VERB.test(b));
  return verbBullets.length / bullets.length >= 0.8;
}
```

**Reliability: moderate**, when combined with the phrase set below.

**Why it works.** Models summarising a diff produce exactly this shape: a
one-line summary, then an enumerated account of what changed, with every bullet
in a consistent grammatical form. Humans produce it too — but inconsistently,
and usually with at least one bullet that is a note-to-self, a ticket number, or
a sentence fragment.

**False-positive risk: high.** PR-template-driven squash merges produce
identical structure mechanically. **Mitigate:** if the repo has
`.github/PULL_REQUEST_TEMPLATE.md` or `.github/pull_request_template.md`, and
commit bodies match its headings, suppress.

### C.4 Specific phrases

```js
const COMMIT_PHRASES = [
  // strong
  /\bthis\s+commit\s+(?:adds?|introduces?|implements?|updates?|fixes?|refactors?|removes?)\b/i,
  /\bchanges\s+include\b/i,
  /\bkey\s+changes\b/i,
  /\bsummary\s+of\s+(?:changes|updates)\b/i,
  /\bthe\s+(?:changes|updates)\s+(?:include|are\s+as\s+follows)\b/i,
  // moderate
  /\b(?:improves?|enhances?|ensures?)\b/i,
  /\bthis\s+(?:PR|pull\s+request|change)\s+(?:adds?|introduces?|implements?)\b/i,
  /\b(?:additionally|moreover|furthermore)\b/i,
  /\bno\s+functional\s+changes?\b/i,
  /\bbackwards?[-\s]?compatible\b/i,
  // weak
  /\b(?:update|modify|adjust)\s+\w+\s+to\s+(?:use|support|handle|allow)\b/i,
];
```

**Reliability: strong** for `this commit adds`, `changes include`, `key changes`,
`summary of changes`. **Moderate** for `improves` / `enhances` / `ensures`.
**Weak** for the rest.

**Why it works.** `This commit adds` is a *third-person descriptive* construction.
A human writing their own commit writes in the imperative — `Add retry logic` —
because that is what every commit-message guide since 2008 has told them. A model
asked to "summarise the changes" produces the descriptive register. The
`improves` / `enhances` / `ensures` triad is the LLM summarisation tic: three
near-synonyms for "made better", used to avoid repeating `adds`.

**False-positive risk: moderate.** Corporate commit templates and squash-merge
bodies from GitHub's own "Update X" UI. **Mitigate:** require the phrase to
appear in a commit whose subject is *not* a merge commit and whose body was not
auto-generated by a known merge tool (check for `Merge pull request #`,
`Merge branch`, `* commit '`, `Squashed commit of the following:`).

### C.5 Perfect imperative mood with zero typos

**Look for.**

```js
// Imperative mood: subject starts with a base-form verb, no "Added"/"Fixes".
const IMPERATIVE = /^(Add|Remove|Update|Fix|Refactor|Implement|Improve|Move|Rename|Replace|Use|Make|Allow|Support|Handle|Ensure|Simplify|Extract|Introduce|Document|Test|Bump|Revert|Merge|Clean|Optimize|Reduce|Increase|Prevent|Avoid|Enable|Disable|Deprecate|Split|Merge|Wire|Expose|Guard|Validate|Normalize|Format|Sort|Cache|Retry|Log|Emit|Parse|Serialize|Render|Mount|Unmount|Fetch|Load|Save|Delete|Create|Initialize|Configure|Register|Resolve|Apply|Attach|Detach|Bind|Unbind|Toggle|Sync|Migrate|Seed|Prune|Trim|Clamp|Coerce|Map|Filter|Reduce|Group|Flatten|Merge|Clone|Copy|Reset|Restore|Roll\s?back)\b/;

// Typo detection: subject words not in a modest English+code dictionary.
// Cheap approximation — flag subjects containing no misspelling at all over
// a large window, since human subjects almost always contain at least one.
```

**Reliability: weak.**

**Why it works.** Imperative mood is *taught*, not natural, and every commit
guide teaches it. Zero typos is a weak proxy for "generated" because spellcheck,
`typos` CI, and `cspell` all exist and are common.

**False-positive risk: very high.** Any repo with a `typos` or `cspell` hook in
CI, any non-native speaker who proofreads, any repo with a commit template.
**Do not score this above 0.10, and suppress entirely if a spellcheck config
exists.**

### C.6 The mismatch signals — the ones that actually work

These are not in the brief but are the strongest commit-level evidence, and the
existing engine already implements them (`src/lib/ai/engine.ts`). They belong in
the report because they are what makes the difference between a toy and a
detector.

**C.6a Message terseness against change size.**

```js
// chars of message per order of magnitude of lines added.
// "update" on 13,003 lines = 1.5.  A descriptive message runs 10+.
function terseness(additions, message) {
  if (additions < 180) return 0;
  const chars = message.replace(/\s+/g, " ").trim().length;
  const magnitude = Math.log10(additions + 10);
  const ratio = chars / magnitude;
  return clamp01(1 - (ratio - 2) / 8);
}
```

**Reliability: strong.** **Why:** a human who wrote 13,000 lines has something
to say about them. A person who pasted 13,000 lines does not. **FP risk:**
automated release commits, `chore: bump deps`, and merge commits — exclude all
three by pattern.

**C.6b Velocity.**

```js
// lines added per second of wall-clock since the previous commit.
// Human sustained typing: ~0.5 lines/sec. Paste: unbounded.
function velocity(additions, gapSeconds) {
  if (additions < 180) return 0;
  const rate = additions / Math.max(gapSeconds, 1);
  if (rate <= 0.6) return 0;
  const lo = Math.log10(0.6), hi = Math.log10(300);
  return clamp01((Math.log10(rate) - lo) / (hi - lo));
}
```

**Reliability: strong.** **Why:** 137 lines/second sustained is not typing; it is
pasting. **FP risk:** rebases, history rewrites, imports from another VCS,
`git filter-repo` — all produce impossible velocities. **Mitigate:** exclude
commits whose author date and committer date differ by more than a few seconds
(evidence of rebase), and exclude the first commit of a repo created by import.

**C.6c Deletion void.**

```js
// Large commit with essentially no deletions = code written elsewhere, pasted whole.
function deletionVoid(additions, deletions) {
  if (additions < 180) return 0;
  return clamp01(1 - (deletions / additions) / 0.25);
}
```

**Reliability: strong.** **Why:** human work carries deletions because people
change their minds mid-edit; generated work arrives complete. **FP risk:**
vendoring, generated lockfiles, `dist/` commits, initial scaffolding.

**C.6d File burst.**

```js
function fileBurst(files) {
  if (files < 8) return 0;
  return clamp01((files - 8) / 30);
}
```

**Reliability: moderate.** **Why:** humans work a file or two at a time.
**FP risk:** monorepo-wide refactors, formatter runs, dependency upgrades,
license-header sweeps.

### C.7 Commit scoring summary

| Signal | Reliability | Weight | Suppress when |
|---|---|---|---|
| C.1 Conventional perfection | moderate | 0.28 | commitlint/husky/semantic-release present |
| C.2 Emoji prefixes | weak | 0.10 | gitmoji dependency present |
| C.3 Structured bullet bodies | moderate | 0.28 | PR template present |
| C.4 "This commit adds" / "Changes include" | strong | 0.60 | merge commit |
| C.4 "improves/enhances/ensures" | moderate | 0.28 | merge commit |
| C.5 Imperative + zero typos | weak | 0.10 | spellcheck config present |
| C.6a Message terseness | strong | 0.60 | automated commit |
| C.6b Velocity | strong | 0.60 | rebase / import |
| C.6c Deletion void | strong | 0.60 | vendor / dist / lockfile |
| C.6d File burst | moderate | 0.28 | monorepo refactor |

---

## 5. Category D — Code structure and idiom

### D.0 The honest assessment

This is the category with the most popular claims and the least evidence. The
large-scale study (arXiv:2603.27130) measured these directly and found effect
sizes that are real but *small*:

| Metric | AI | Human | Effect size |
|---|---|---|---|
| Cyclomatic complexity | slightly higher | — | very small |
| Loop nesting depth | higher | lower | small |
| Conditional nesting | lower | higher | small |
| Boolean expression complexity | lower | higher | small |
| Blank-line ratio | 15.15% | 13.46% | small |
| Duplicated lines | 18.69% | 25.89% | moderate (AI *less* duplicated) |

Note the direction of the duplication result: AI code is **less** duplicated than
human code, because a model regenerates similar logic rather than copy-pasting a
helper. Any detector that scores "duplication" as an AI signal has the sign
backwards.

The one structural finding with a usable effect size is **verbosity**: AI code
is 33% longer per file (256.57 vs 192.68 physical LOC) and uses more unique
tokens, more operators, more identifiers, and more syntax constructs per
function — with the *same* comment ratio. That is "expanded code bodies", i.e.
explicit implementation over compact abstraction.

### D.1 Defensive optional chaining and null-guard stacking

**Look for.**

```js
// Stacked null guards on the same value.
const TRIPLE_NULL = /\b(\w+)\s*!==?\s*(?:null|undefined)\s*&&\s*\1\s*!==?\s*(?:null|undefined)/;
const NULL_UNDEF_EMPTY = /\b(\w+)\s*!==?\s*(?:null|undefined)\s*&&\s*\1\s*!==?\s*["'`]{2}/;
// Optional chaining density per 100 non-blank lines.
const OPTIONAL_CHAIN = /\?\./g;
```

**Reliability: weak.**

**Why it works.** Models are trained to be defensive and to satisfy TypeScript's
strict-null checks, so they emit `a?.b?.c ?? fallback` where a human would write
`a.b.c`. `deslop` lists "triple null/undefined checks" as a medium-severity
pattern with the canonical bad form `if (value !== null && value !== undefined && value !== '')`
against the human form `if (value)`.

**False-positive risk: high.** TypeScript `strictNullChecks`, `noUncheckedIndexedAccess`,
ESLint `@typescript-eslint/no-unnecessary-condition` (which *forces* guards), and
any codebase consuming an untyped API. **Mitigate:** only score when
`strictNullChecks` is **off** in `tsconfig.json` — then the guards are
gratuitous, which is the actual signal. If strict mode is on, suppress entirely.

### D.2 Try/catch everywhere

**Look for.**

```js
// try/catch density per 100 functions.
const TRY_BLOCK = /\btry\s*\{/g;

// The distinctive shape: catch that only logs, or catch that rethrows a
// generic error.
const CATCH_LOG_ONLY = /catch\s*\([^)]*\)\s*\{\s*(?:console\.(?:error|log|warn)\([^)]*\);?\s*)?\}/;
const CATCH_GENERIC_RETHROW = /catch\s*\(\s*(\w+)\s*\)\s*\{[\s\S]{0,200}throw\s+new\s+Error\(\s*["'`](?:An?\s+)?(?:error|unexpected|something went wrong|operation failed)/i;
```

**Reliability: moderate** for `CATCH_GENERIC_RETHROW` and `CATCH_LOG_ONLY`;
**weak** for raw density.

**Why it works.** A model asked to write a function that does I/O will wrap it in
try/catch because that is the pattern in its training data, and it will rethrow a
generic `Error("Operation failed")` because it does not know your error taxonomy.
A human either handles the error specifically or lets it propagate.

**False-positive risk: high.** Defensive-programming house styles, Java/C#
checked-exception cultures, network/IO-heavy code where catching is correct.
**Mitigate:** score the *generic rethrow* and the *log-only catch*, not the
presence of try/catch. Count `catch` blocks whose body is ≤ 2 statements and
which do not reference the caught error's `.code`, `.status`, `.message`, or a
custom type.

### D.3 Verbose error messages

```js
const VERBOSE_ERROR = /\bthrow\s+new\s+\w*Error\(\s*[`'"](?:Failed to|Unable to|Could not|Error|Invalid|Cannot)\s+\w+[^`'"]{20,}/;
```

**Reliability: weak.** Long, grammatical, user-facing error strings are a model
tell *and* a good-practice tell. **FP risk: very high** in libraries that
prioritise DX. Score at 0.10.

### D.4 Generic identifiers

```js
const GENERIC_NAMES = /\b(result|results|data|response|resp|item|items|value|val|temp|tmp|res|obj|arr|list|output|input|payload|body|content|info|details|options|opts|config|cfg|params|args)\b/g;
// Density per 100 non-blank lines. Ground truth measured 4.72; typical
// human repos run 2–4.
```

**Reliability: weak.**

**Why it works.** Models default to the most probable identifier given the
context, which is the generic one. `vibecheck` scores "generic naming" at 15%
weight and notes an average identifier length of 14.2 characters as its
human/AI boundary.

**False-positive risk: very high.** `data`, `result`, `value`, `item` are the
most common identifiers in all of software. React codebases use `data` for every
query result by convention (`const { data } = useQuery()`). **Mitigate:** measure
*density relative to the repo's own baseline* — a repo where 12% of identifiers
are generic is not evidence; a repo where generic density *doubled* at the
adoption date is.

### D.5 Alphabetized imports

```js
// Import block where specifiers are strictly sorted, in every file.
function importsSorted(src) {
  const block = src.match(/^(?:import[\s\S]*?from\s+["'][^"']+["'];?\s*\n)+/m);
  if (!block) return false;
  const specs = [...block[0].matchAll(/from\s+["']([^"']+)["']/g)].map(m => m[1]);
  if (specs.length < 4) return false;
  return specs.every((s, i) => i === 0 || specs[i - 1].localeCompare(s) <= 0);
}
```

**Reliability: weak.**

**Why it works.** Barely. `vibecheck` lists "alphabetized imports" under code
structure, and models do sort imports when writing a fresh file. But
`eslint-plugin-import/order`, `prettier-plugin-organize-imports`, `isort`,
`gofmt`, `rustfmt`, and IDE "optimize imports on save" all produce the same
result mechanically.

**False-positive risk: extremely high.** **Suppress entirely** if any of
`.prettierrc*`, `eslint.config.*`, `.eslintrc*`, `isort.cfg`, `pyproject.toml`
with `[tool.isort]`, `.editorconfig` with import rules, or a `gofmt`/`rustfmt`
config exists. In practice this means suppressing it in most modern repos, which
is correct.

### D.6 Uniform formatting

```js
// Coefficient of variation of line length. Low CV = uniform = suspicious.
// Ground truth measured 0.72 mean CV.
function lineLengthCV(lines) {
  const lens = lines.filter(l => l.trim()).map(l => l.length);
  const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
  const variance = lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length;
  return Math.sqrt(variance) / mean;
}
```

**Reliability: weak.** Prettier exists. **FP risk: extremely high.** Suppress if
any formatter config is present — which is to say, suppress almost always.

### D.7 TypeScript annotations everywhere

```js
// Explicit annotations on every parameter and return, including inferable ones.
const ANNOTATED_PARAM = /\(\s*\w+\s*:\s*(?:string|number|boolean|unknown|any|Record<|Array<|\w+\[\])/g;
const ANNOTATED_RETURN = /\)\s*:\s*(?:string|number|boolean|void|Promise<|\w+)\s*(?:=>|\{)/g;
```

**Reliability: weak.** **Why:** `noImplicitAny` and team style guides require
this. **FP risk: extremely high** in any TS repo with strict mode. **Do not
score.**

### D.8 What actually works in this category: verbosity

The only structural signal with a defensible effect size is **explicitness per
function** — more statements, more intermediate variables, fewer one-liners.

```js
// Statements per function, and the fraction of functions that are one-liners.
// AI code: more statements, fewer one-liners, more named intermediates.
function verbosity(src) {
  const fns = [...src.matchAll(/\bfunction\s+\w+\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/g)];
  if (fns.length < 5) return null;
  const stmtCounts = fns.map(m => (m[1].match(/;/g) ?? []).length + 1);
  const oneLiners = stmtCounts.filter(n => n <= 1).length;
  return {
    meanStatements: stmtCounts.reduce((a, b) => a + b, 0) / fns.length,
    oneLinerRate: oneLiners / fns.length,
  };
}
```

**Reliability: moderate** when compared against the repo's own pre-adoption
baseline (a within-repo shift is far stronger than an absolute threshold, since
languages and codebases differ enormously in baseline verbosity).

### D.9 Structural scoring summary

| Signal | Reliability | Weight | Suppress when |
|---|---|---|---|
| D.1 Optional chaining / null stacking | weak | 0.10 | `strictNullChecks` on |
| D.2 Try/catch density | weak | 0.10 | — |
| D.2 Generic rethrow / log-only catch | moderate | 0.28 | — |
| D.3 Verbose error strings | weak | 0.10 | library/DX code |
| D.4 Generic identifiers | weak | 0.10 | always relative to baseline |
| D.5 Alphabetized imports | weak | 0.10 | any formatter/linter config |
| D.6 Uniform line length | weak | 0.10 | any formatter config |
| D.7 TS annotations everywhere | none | 0 | always |
| D.8 Verbosity per function | moderate | 0.28 | needs ≥ 5 functions |

---

## 6. Category E — README and documentation

### E.0 Why README signals are weaker than they look

A README is written once, by a human, often *before* any code exists, and often
copied from a template. Three consequences:

1. **A generated README does not mean generated code.** Scaffolders
   (`create-next-app`, `create-vite`, `shadcn init`) emit polished READMEs for
   human-written projects.
2. **A human README does not mean human code.** The 100%-AI ground-truth repo
   has an ordinary README.
3. **README style is the most imitated style in software.** Every "awesome"
   list, every popular OSS project, and every README generator uses emoji
   headers and badge rows. The convention is now human-native.

So: README signals are **weak priors on the repository**, never evidence about
specific lines. They belong in the repo-level prior, not the line-share
calculation. Their real value is in **tool attribution** (E.3), where specific
strings are near-unique.

### E.1 Emoji section headers

```js
const EMOJI_HEADER = /^#{1,3}\s*(?:\p{Extended_Pictographic}(?:\uFE0F)?\s*)+/mu;

// The canonical generated-README header set.
const AI_README_HEADERS = [
  /^#{1,3}\s*✨\s*(?:features?|highlights?)\s*$/im,
  /^#{1,3}\s*🚀\s*(?:quick\s*start|getting\s*started|installation|usage)\s*$/im,
  /^#{1,3}\s*🛠️?\s*(?:tech\s*stack|built\s*with|technologies)\s*$/im,
  /^#{1,3}\s*📦\s*(?:installation|install)\s*$/im,
  /^#{1,3}\s*📖\s*(?:documentation|docs|api)\s*$/im,
  /^#{1,3}\s*🤝\s*(?:contributing|contributors?)\s*$/im,
  /^#{1,3}\s*📄\s*licen[cs]e\s*$/im,
  /^#{1,3}\s*🙏\s*(?:acknowledg\w*|credits?|thanks?)\s*$/im,
  /^#{1,3}\s*❓\s*(?:faq|questions)\s*$/im,
  /^#{1,3}\s*🗺️?\s*(?:roadmap)\s*$/im,
];
```

**Reliability: weak.**

**Why it works.** It barely does, and less every year. The specific *combination*
of `✨ Features` + `🚀 Quick Start` + `🛠️ Tech Stack` + `📦 Installation` in that
order is a recognisable generated-README skeleton — it is what Lovable, v0,
Bolt, and every "generate a README" prompt produce. But it is also what thousands
of human-written READMEs now look like, because the style propagated.

**False-positive risk: very high.** Any repo following the "awesome README"
convention. **Score at 0.10, and only when ≥ 4 of the canonical headers appear
in the canonical order.**

### E.2 Badge rows

```js
// A contiguous run of 3+ shields.io badges on consecutive lines or one line.
const BADGE_ROW = /(?:\[!\[[^\]]*\]\(https:\/\/img\.shields\.io\/[^)]+\)\]\([^)]+\)\s*){3,}/;
const BADGE_LINES = /^(?:\[!\[[^\]]*\]\(https:\/\/img\.shields\.io\/[^)]+\)\]\([^)]+\)\s*){1,}$/m;
```

**Reliability: weak.** **Why:** badges are a human convention from ~2014, and
`shields.io` badge generators are ubiquitous. **FP risk: extremely high.** Score
at 0.05 or omit.

### E.3 Tool-signature strings — the one high-value README signal

These strings are emitted by specific scaffolders and are near-unique. This is
where README analysis earns its place.

```js
const README_TOOL_SIGNATURES = [
  // ---- v0 (Vercel) ----
  { re: /This is a Next\.js project bootstrapped with \[?v0\]?/i, tool: "v0", strength: "strong" },
  { re: /\bBuilt with \[?v0\]?\(?https?:\/\/v0\.(?:dev|app)/i, tool: "v0", strength: "strong" },
  { re: /This repository is linked to a \[?v0\]? project/i, tool: "v0", strength: "strong" },
  { re: /v0\.dev\/chat\/[A-Za-z0-9]+/i, tool: "v0", strength: "strong" },
  { re: /continue\s+(?:the\s+)?conversation\s+(?:in|on)\s+v0/i, tool: "v0", strength: "strong" },

  // ---- Lovable ----
  { re: /lovable\.dev\/projects\/[0-9a-f-]{36}/i, tool: "Lovable", strength: "strong" },
  { re: /^##\s*Project info\s*$/im, tool: "Lovable", strength: "moderate" },
  { re: /Use Lovable/i, tool: "Lovable", strength: "moderate" },
  { re: /lovable-tagger/i, tool: "Lovable", strength: "strong" },
  { re: /This project was (?:built|created) with \[?Lovable\]?/i, tool: "Lovable", strength: "strong" },

  // ---- Bolt ----
  { re: /bolt\.new/i, tool: "Bolt", strength: "moderate" },
  { re: /built with \[?Bolt\]?/i, tool: "Bolt", strength: "moderate" },

  // ---- Replit ----
  { re: /replit\.com\/@[^\/\s]+\/[^\s\)]+/i, tool: "Replit", strength: "moderate" },
  { re: /Run on Replit/i, tool: "Replit", strength: "moderate" },

  // ---- Cursor / Windsurf / generic agent ----
  { re: /generated (?:with|by) \[?Cursor\]?/i, tool: "Cursor", strength: "strong" },
  { re: /generated (?:with|by) \[?Windsurf\]?/i, tool: "Windsurf", strength: "strong" },
  { re: /generated (?:with|by) \[?Claude Code\]?/i, tool: "Claude Code", strength: "strong" },
  { re: /generated (?:with|by) \[?GitHub Copilot\]?/i, tool: "Copilot", strength: "strong" },
  { re: /generated (?:with|by) \[?Devin\]?/i, tool: "Devin", strength: "strong" },
];
```

**Reliability: strong** for the v0 and Lovable URL/string forms, because they
contain a product-specific hostname or a UUID path that a human would not
invent. **Moderate** for `bolt.new` and `Run on Replit`, which appear in
tutorials and link-backs.

**False-positive risk: low** for hostname-bearing patterns; **moderate** for
the `generated with X` forms, which appear in blog posts and comparison repos.

Also check `package.json` for scaffolder fingerprints:

```js
const PKG_TOOL_SIGNATURES = [
  { re: /"lovable-tagger"\s*:/,                          tool: "Lovable" },
  { re: /"@lovable\/[^"]+"\s*:/,                          tool: "Lovable" },
  { re: /"v0[^"]*"\s*:/,                                  tool: "v0" },
  { re: /"@builder\.io\/[^"]+"\s*:/,                      tool: "Builder.io" },
];
```

### E.4 "## ✨ Features" checklists

```js
// A Features section whose entries are all bold-label + colon + description.
const FEATURE_CHECKLIST = /^#{1,3}\s*(?:✨\s*)?Features?\s*$[\s\S]{0,2000}?(?:^[-*]\s+\*\*[^*]+\*\*:\s+\S.*$\n?){3,}/im;
```

**Reliability: weak.** The `**Bold Label**: description` bullet form is what
every README generator produces, and also what every human copying a README
template produces. **FP risk: very high.** Score at 0.10.

### E.5 Documentation volume relative to code

```js
// Ratio of documentation lines to source lines, and doc-file count.
// Generated projects often ship 6+ markdown files for 20 source files.
```

**Reliability: weak.** **Why:** some teams are documentation-heavy by policy.
**FP risk: high.** Use only as a tiebreaker.

### E.6 README scoring summary

| Signal | Reliability | Weight | Notes |
|---|---|---|---|
| E.1 Emoji headers | weak | 0.10 | needs ≥ 4 in canonical order |
| E.2 Badge rows | weak | 0.05 | near-useless alone |
| E.3 Tool-signature strings | strong | 0.60 | hostname/UUID forms only |
| E.3 `package.json` fingerprints | strong | 0.60 | `lovable-tagger` etc. |
| E.4 Features checklist | weak | 0.10 | |
| E.5 Doc volume ratio | weak | 0.10 | tiebreaker only |

**Category E contributes to the repository prior, not the line share.** A
generated README tells you a scaffolder ran; it does not tell you who wrote
`src/lib/parser.ts`.

---

## 7. Category F — Absence of human mess

### F.0 The logic of absence, and why it needs care

Absence is evidence only under a **base-rate argument**. Formally: if human code
contains mess at rate `λ` per 1,000 lines, then observing zero mess in `n`
thousand lines has probability `e^(−λn)` under the human hypothesis. When that
probability is small, absence is evidence.

This is why "no TODOs" is not a signal on its own — a 200-line file with no TODOs
is unremarkable — but "no TODOs, no FIXMEs, no commented-out code, no debug
logs, and no typos across 40,000 lines" is a strong signal, because the joint
probability under the human hypothesis is tiny.

**Implement it as a Poisson surprise score, not as a boolean.**

```js
function absenceScore(observed, expectedPerKloc, kloc) {
  const lambda = expectedPerKloc * kloc;
  if (lambda < 1) return 0;              // not enough exposure to conclude
  const p = Math.exp(-lambda);           // P(observe 0 | human)
  if (observed > 0) return 0;
  return clamp01(-Math.log10(p) / 3);    // p=0.001 -> 1.0
}
```

Calibrate `expectedPerKloc` from the repository's **own pre-adoption history**
where possible; fall back to the published baselines below.

### F.1 No TODO / FIXME / HACK / XXX

```js
const DEBT_MARKERS = /\b(TODO|FIXME|HACK|XXX|WTF|OPTIMIZE|REFACTOR|BUG|KLUDGE|TEMP)\b/g;
```

**Baseline:** self-admitted technical debt appears in roughly 3.95%–4.10% of
files in studied LLM and ML repositories (arXiv:2601.06266), and TODO/FIXME/HACK
regexes are the standard SATD filter across the literature.

**Reliability: weak alone, moderate in combination.**

**Why it works.** Models do not leave TODOs unless asked to; they produce
complete-looking implementations. The `vibecheck` analyzer lists "TODO absence"
explicitly as an AI signal, and the `deslop` tool flags "generic TODO
placeholders without context" as a *different* pattern (a model writing a stub
when it cannot implement).

**The counter-evidence matters.** A 2026 study of 6,540 LLM-referencing code
comments found 81 that self-admit technical debt, with the canonical example
`TODO - this is copilot generated code, needs refactoring` (arXiv:2601.07786).
So AI code *can* carry TODOs — but they are usually written by the *human*
reviewing the AI output, and they usually name the AI. That is a different
signal: a TODO that mentions Copilot/Claude/Gemini is direct evidence of AI
authorship of the surrounding code.

```js
// Direct evidence: a debt marker that names an AI.
const AI_NAMED_TODO = /\b(?:TODO|FIXME|HACK|NOTE)\b[^\n]{0,120}\b(?:copilot|claude|chatgpt|gpt-?4|gemini|codex|cursor|aider|llm|ai[- ]generated|generated by)\b/i;
```

**Reliability of `AI_NAMED_TODO`: strong.** It is a human annotating machine
output — the most honest evidence available, and it is not a trailer.

**False-positive risk for F.1:** low-code/no-code scaffolds, freshly generated
projects of any origin, and small repos. **Mitigate:** require ≥ 5,000 lines of
exposure before scoring.

### F.2 No commented-out code

```js
const COMMENTED_CODE = /^\s*(?:\/\/|#)\s*(?:const|let|var|function|class|def|import|from|if|for|while|return|public|private|async|await|export|type|interface)\s/gm;
```

**Reliability: moderate.**

**Why it works.** Commenting out code instead of deleting it is a deeply human
habit — it is the "I might need this" reflex, and it is what `git` was invented
to make unnecessary but people do anyway. A model rewriting a file deletes what
it removes.

**False-positive risk: moderate.** Disciplined teams with a "no commented code"
lint rule (`eslint-plugin-no-commented-code`, SonarQube rule S125). **Mitigate:**
suppress if such a rule is configured.

### F.3 No debug logging

```js
const DEBUG_LOGS = /\bconsole\.(?:log|debug|dir|trace|table)\s*\(|\bprint\s*\(|\bdebugger\b|\bfmt\.Print(?:ln|f)?\s*\(|\bSystem\.out\.print/;
```

**Reliability: weak — and this is the signal that most often points the wrong
way.**

**Why it works.** It does not, reliably. The ground-truth measurement found
**3.36 `console.log` calls per file** in a 100%-AI repository — more than in most
human repos. Agents add debug logging when iterating on a failing build and
frequently leave it behind.

**False-positive risk: extremely high, in both directions.** Do not score this.
It is included here because it was requested, and because the empirical result
contradicts the folklore. Its only valid use is as a *negative* indicator: a repo
with heavy debug logging is *less* likely to be a clean one-shot generation.

### F.4 No typos

```js
// Requires a dictionary. Practical approach: use the `typos` crate's word list
// or a modest English wordlist plus a code-identifier allowlist.
```

**Reliability: weak.** **Why:** spellcheck CI (`typos`, `cspell`, `codespell`)
is common, and non-native speakers proofread. **FP risk: very high.** Suppress if
any spellcheck config exists.

### F.5 No inconsistent formatting

```js
// Mixed indentation within a file, mixed quote style, inconsistent semicolons,
// trailing whitespace, mixed line endings.
const MIXED_INDENT = (src) => {
  const tabs = (src.match(/^\t/mg) ?? []).length;
  const spaces = (src.match(/^  +/mg) ?? []).length;
  return tabs > 0 && spaces > 0;
};
const MIXED_QUOTES = (src) => {
  const d = (src.match(/"/g) ?? []).length;
  const s = (src.match(/'/g) ?? []).length;
  return d > 10 && s > 10;
};
const TRAILING_WS = /\S[ \t]+$/m;
```

**Reliability: weak.** **Why:** Prettier/ESLint/EditorConfig exist, and
`.editorconfig` is in most repos. **FP risk: extremely high.** Suppress if any
formatter config is present.

### F.6 The composite absence signal — where the power actually is

Individually these are weak. Jointly they are the strongest *style* evidence
available, because the human hypothesis has to explain all of them at once.

```js
function absenceComposite(repo, kloc) {
  const checks = [
    { name: "no debt markers",     observed: repo.todoCount,        expected: 4.0 },
    { name: "no commented-out code", observed: repo.commentedCode,  expected: 2.0 },
    { name: "no trailing whitespace", observed: repo.trailingWs,    expected: 8.0 },
    { name: "no mixed indentation", observed: repo.mixedIndentFiles, expected: 1.5 },
    { name: "no bare TODOs in tests", observed: repo.testTodos,     expected: 3.0 },
  ];
  const scores = checks.map(c => absenceScore(c.observed, c.expected, kloc));
  // Joint: product of independent surprises, capped.
  const joint = 1 - scores.reduce((acc, s) => acc * (1 - 0.5 * s), 1);
  return joint;
}
```

**Reliability: moderate** at the repository level when `kloc ≥ 20` and at least
four of the five sub-checks are zero.

**Why it works.** This is the "no human mess" argument done properly: not "AI
code is clean" (false — see the `console.log` result) but "this codebase has
none of the residue that human work almost always leaves, across a large enough
sample that its absence is improbable".

**False-positive risk: moderate.** Mature, heavily-linted codebases with strict
CI genuinely have no trailing whitespace and no commented-out code. **Mitigate:**
require the absence to be *repo-wide* including test files, scripts, and config —
human mess concentrates in the files nobody lints.

### F.7 Absence scoring summary

| Signal | Reliability | Weight | Gate |
|---|---|---|---|
| F.1 No TODO/FIXME/HACK | weak | 0.10 | ≥ 5 kloc exposure |
| F.1 AI-named TODO | strong | 0.60 | — |
| F.2 No commented-out code | moderate | 0.28 | no lint rule |
| F.3 No debug logs | none (inverted) | 0 | never |
| F.4 No typos | weak | 0.10 | no spellcheck config |
| F.5 No formatting inconsistency | weak | 0.10 | no formatter config |
| F.6 Composite absence | moderate | 0.28 | ≥ 20 kloc, ≥ 4 sub-checks zero |

---

## 8. Category G — Published research, benchmarks and tools

### G.1 Directly on detecting AI authorship of code

| Work | ID / URL | What it establishes | Use it for |
|---|---|---|---|
| **Fingerprinting AI Coding Agents on GitHub** | arXiv:2601.17406 | 33,580 agent PRs, 5 agents, 41 features, XGBoost **97.2% F1**. Per-agent rates: Codex multiline commits 67.5%, Copilot detailed PR bodies 38.4%, Cursor heavy descriptions 17.2%, Devin conventional commits 48.9%, Claude Code 27.2% conditionals / 19.8% comments. Feature groups: commit patterns (9), PR structure (9), code changes (16), patch-level (15), temporal (4). | **The single most useful paper.** Gives per-agent base rates for commit-style signals and confirms they are 20–70%, not 90%+. |
| **A Large-Scale Empirical Study of AI-Generated Code in Real-World Repositories** | arXiv:2603.27130 | AI code is 33% longer per file (256.57 vs 192.68 PLOC), more verbose per function, more blank lines (15.15% vs 13.46%), **identical comment ratio** (18.01% vs 17.96%), **less duplicated** (18.69% vs 25.89%), deeper loop nesting. AI commits are smaller and more localized but get modified more within 30–90 days. | The empirical basis for §D.0 and §B.0. Kills comment-density and duplication signals. |
| **Uncovering LLM-Generated Code: A Zero-Shot Synthetic Code Detector via Code Rewriting** | arXiv:2405.16133 | Rewriting a snippet with an LLM and measuring similarity: synthetic code changes *less* when rewritten. +20.5% AUROC on APPS, +29.1% on MBPP over general-text detectors. | The best available *content-based* method that does not depend on style. Requires an LLM at inference time. |
| **CodeMirage** | arXiv:2506.11059 | Benchmark: 10 languages, original + paraphrased, 10 production LLMs, 10 detectors across 4 paradigms. Nine findings on detector fragility under paraphrase. | Calibration warning: paraphrase destroys most detectors. Relevant because human editing of AI code is paraphrase. |
| **Is This You, LLM? Multilingual Code Stylometry** | arXiv:2412.14611 | 84.1% ± 3.8% across 10 languages using stylometric features; H-AIRosettaMP dataset. | Evidence that *style* carries real signal — but at 84%, not 97%, and only under controlled conditions. |
| **AICD Bench** | arXiv:2602.02079 | 2M examples, 77 models, 9 languages. Classical TF-IDF is the strongest classical baseline; deep models beat it; hybrid (human-edited-AI) is hard. | Sets the ceiling: even purpose-built detectors struggle on hybrid code. |
| **AIGCodeSet** | arXiv:2412.16594 | Human code is longer; Codestral uses more blank lines and comments. | Contradicts arXiv:2603.27130 on comment volume — evidence that these effects are model-specific and unstable. Treat comment-volume signals as noise. |
| **SWEET: watermarking LLM-generated code** | arXiv:2305.15060 | Embedding a watermark in generated code. | Only works if the generating tool cooperates. Not applicable to retrospective detection, but worth citing as the only *definitive* method. |
| **AI-code-detection dataset** | arXiv:2507.21693 | Labelled dataset for training detectors. | Training data if you want a learned model. |
| **AIDev** | arXiv:2602.09185 | 932,791 agentic PRs, 116,211 repos, 72,189 developers. | The largest corpus of known-agentic code. Best source for calibrating base rates. |
| **Autonomous agents** | arXiv:2507.15003 | Agent PR characteristics at scale. | Context on what agent output looks like in aggregate. |
| **LLM commit message generation** | arXiv:2404.14824 | Models generate commit messages from diffs; quality approaches human. | Explains *why* commit-style signals are weak: the messages are genuinely good. |

### G.2 On the surrounding behaviour

| Work | ID / URL | Finding |
|---|---|---|
| **Mining Architectural Quality Under Agentic AI Adoption** | arXiv:2606.13298 | Uses config files + Co-Authored-By trailers as adoption markers; 151 Java repos, 74 treated. Key methodological quote: config files and trailers "arise only in agentic mode… neither artifact arises from autocomplete-only usage." Also validates content-checking ambiguous markers. |
| **From Conversation to Contribution: Characterizing Vibe Coding in OSS** | arXiv:2607.05677 | 1,356 OSS repos with committed chat histories. Heavier AI use in smaller, less mature, less collaborative repos. No broad code-quality deterioration. Chat history files are themselves a detection signal. |
| **Human Contributor Ecosystems After AI Coding Agent Adoption** | arXiv:2606.26289 | 11,097 repos, staggered DiD. Human contributor *density* falls (ATT −0.019, p=0.002) as agent PRs accumulate; newcomer share −3.7pp. |
| **GenAI-Induced Self-Admitted Technical Debt** | arXiv:2601.07786 | 6,540 LLM-referencing comments; 81 self-admit debt. Canonical: `TODO - this is copilot generated code, needs refactoring`. Design debt 33/81, requirement debt 17/81, test debt 17/81. |
| **SATD in LLM Software** | arXiv:2601.06266 | LLM repos accumulate SATD at 3.95% vs ML 4.10%; debt-free 2.4× longer (492 vs 204 days). |
| **On the Quality of AI-Generated Source Code Comments** | arXiv:2408.14007 | 58.8% of LLM-generated Javadoc rated equivalent to human, 27.7% superior. | 
| **Human-AI Synergy in Agentic Code Review** | arXiv:2603.15911 | AI review comments are longer and 95% focused on improvement/defects; AI suggestions adopted at 16.6% vs 56.5% for humans. |
| **Where Do LLMs Fail When Generating Code** | arXiv:2406.08731 | Error taxonomy for LLM code generation. |

### G.3 Tools that implement overlapping detection

| Tool | URL | Signals it uses | Take |
|---|---|---|---|
| **vibecheck** | github.com/o-k-a-y/vibecheck | Comment style; AI signals (all functions documented, TODO absence, no dead code); error handling; naming (avg 14.2 chars); code structure (alphabetized imports); idiom usage | Closest prior art to Category D. Its weights are heuristic, not calibrated. |
| **vibe-check** | github.com/boshu2/vibe-check | 7 weighted detectors: security 25%, repetitive 15%, generic naming 15%, hallucinated imports 15%, over-commenting 10%, placeholders 10%, doc/code ratio 10% | **Hallucinated imports** is a genuinely good signal not in the brief — see §9.1. |
| **deslop** | github.com/dabit3/deslop | High: debug `console.log`, function entry/exit logging. Medium: generic TODOs, triple null checks, empty catch blocks, excessive entry/exit logging. Low: verbose obvious comments, section dividers, redundant `return undefined`, `=== true`, unnecessary try-catch, `Promise.all` with one promise. Slop score 0–100, weighted 10/5/1 by severity, normalised per file. | Good pattern list; the severity weights are arbitrary. |
| **no-comment-hook** | github.com/chenhunghan/no-comment-hook | Comment keys: redundant, change-narration (`the fix is`, `previously`, `as requested`, `changed to async`), non-local, over-explained, commented-out, bare-todo, apology (`// hacky`, `// sorry`, `// simplified version`) | **Apology comments** are a good human signal (negative evidence) — see §9.2. |
| **lintex** | PyPI `lintex` | Rule LX401: placeholder comments, e.g. `... rest of the implementation unchanged` | Confirms elision comments are a recognised lint category. |
| **git-ai** | git-ai (refs/notes/ai) | Line-level attribution in git notes; `git ai checkpoint`; ~12 agents | Requires the tool to be installed *before* the code is written. Out of scope here but the gold standard where available. |
| **vibe-coded-badge-action** | github.com/ai-ecoverse/vibe-coded-badge-action | Commit-author/bot matching across ~20 tools | Trailer/bot-based — explicitly out of scope for this report. |
| **refined-github-with-ai-pr** | github.com/rbbydotdev/refined-github-with-ai-pr | Reads Git AI Standard metadata from git notes for line-level attribution | Same limitation as git-ai. |

### G.4 Specifications and conventions

| Spec | URL | Relevance |
|---|---|---|
| **gitmoji** | gitmoji.dev | The canonical emoji set and meanings; confirms emoji prefixes are a human convention with a CLI, undermining their value as an AI signal. |
| **Conventional Commits** | conventionalcommits.org | The spec that makes C.1 ambiguous. |
| **AGENTS.md** | agents.md | Open standard, 20k+ repos, formalised Aug 2025 by OpenAI, Google, Cursor, Factory, Sourcegraph; now stewarded by the Agentic AI Foundation (Linux Foundation). ~25 tools read it. |
| **llms.txt** | llmstxt.org (v2.1) | Documentation convention for LLM-readable docs. **Not** a coding-tool config. |
| **GitHub Copilot metrics API** | docs.github.com/en/rest/copilot/copilot-metrics | Organisation-level Copilot usage metrics — a *complementary* ground truth where you have admin access. |
| **EFF AI-code policy** | eff.org | Policy position that comments and docs must be human-authored because model-written ones merely restate code. |

---

## 9. Signals worth adding beyond the brief

These emerged from the research and are stronger than several requested signals.

### 9.1 Hallucinated / non-existent imports — strong

```js
// An import whose target does not exist in package.json dependencies,
// node_modules, or the local tree.
```

**Reliability: strong.** **Why it works.** Models invent plausible package names
(`react-use-hooks`, `@types/express-session` when it does not exist) and
plausible local paths. A human importing a package installs it; a model writes
the import and moves on. `vibe-check` weights this at 15%.

**FP risk: moderate** — monorepo path aliases, optional peer deps, and
platform-conditional imports. **Mitigate:** resolve against `package.json` +
`tsconfig.paths` + the actual file tree before flagging.

### 9.2 Apology and hedge comments — negative evidence

```js
const APOLOGY = /\b(?:hacky|hack|sorry|apologies|not\s+ideal|simplified\s+version|quick\s+and\s+dirty|for\s+now|temporary|workaround|should\s+be\s+fine|probably\s+works|might\s+break|not\s+sure\s+why|magic|don'?t\s+touch|here\s+be\s+dragons)\b/i;
```

**Reliability: strong as evidence of *human* authorship.** A model does not
apologise for its own code. When you find `// hacky but works`, that line's
neighbourhood is human. Use it to *subtract* from the AI share, which improves
calibration more than another positive signal would.

### 9.3 Committed chat history — definitive

`.specstory/history/**`, `.aider.chat.history.md`, `.continue/` session logs,
`.claude/` transcripts, or any `*.md` containing a user/assistant turn structure.

**Reliability: definitive.** The file literally contains the prompts. This is the
only in-repo evidence that is as strong as a trailer, and it is not a trailer.
arXiv:2607.05677 built an entire study on 1,356 repos found this way.

### 9.4 Spec-driven artefact triads — strong

`.kiro/specs/*/{requirements,design,tasks}.md` and
`.amazonq/rules/memory-bank/{product,structure,tech}.md` are *generated by the
tool from the repo*. Their presence means the tool read the whole codebase.

### 9.5 Within-repo style discontinuity — the best style signal

Compare the stylometric profile of code added *after* the adoption date against
code added *before* it, on the same repository. This controls for language,
house style, and developer — the three things that destroy cross-repo style
comparisons.

```js
// Per-file features, compared pre/post adoption.
const FEATURES = [
  "meanIdentifierLength", "commentRatio", "blankLineRatio",
  "meanStatementsPerFunction", "oneLinerRate", "optionalChainDensity",
  "genericNameDensity", "meanLineLength", "lineLengthCV",
  "docCoverage", "tryCatchPerFunction",
];
// Score = cosine distance between pre and post centroids, normalised by the
// within-period variance.
```

**Reliability: moderate–strong.** This is the method with the best chance of
generalising, because it needs no absolute thresholds. It is also the method
arXiv:2601.19264 found strongest (feature-based RF/HGB, with avg leading spaces,
avg leading tabs, blank-line ratio and AST depth as top features).

---

## 10. Reference implementation

```ts
// src/lib/ai/signals.ts — sketch. Fits alongside the existing engine.

export type Strength = "definitive" | "strong" | "moderate" | "weak";

const W: Record<Strength, number> = {
  definitive: 0.90, strong: 0.60, moderate: 0.28, weak: 0.10,
};

export type Family = "config" | "comment" | "commit" | "structure" | "readme" | "absence" | "process";

export interface Hit {
  id: string;
  family: Family;
  strength: Strength;
  /** 0..1 normalised match strength. */
  m: number;
  evidence: string;   // the literal matched text, for the UI
  path?: string;
  line?: number;
}

/** Noisy-OR across all hits for one commit. */
export function scoreCommit(hits: Hit[]): { score: number; families: Set<Family> } {
  const families = new Set(hits.map(h => h.family));
  let survive = 1;
  for (const h of hits) survive *= 1 - W[h.strength] * h.m;
  let score = 1 - survive;

  // G1: one family alone cannot exceed 0.50.
  if (families.size < 2) score = Math.min(score, 0.50);
  return { score, families };
}

/** Repo-level assembly. */
export function estimate(repo: {
  commits: { additions: number; hits: Hit[] }[];
  hasConfig: boolean;
  processSignal: boolean;
  families: Set<Family>;
  kloc: number;
}): { share: number; width: number; confidence: "low" | "medium" | "high" } {
  let num = 0, den = 0;
  for (const c of repo.commits) {
    const { score } = scoreCommit(c.hits);
    num += score * c.additions;
    den += c.additions;
  }
  let share = den ? num / den : 0;

  // G2: style-only cap.
  if (!repo.hasConfig && !repo.processSignal) share = Math.min(share, 0.45);

  const width = Math.max(0.05, Math.min(0.30,
    0.30 - 0.10 * repo.families.size - (repo.processSignal ? 0.05 : 0)));

  const confidence =
    repo.commits.length >= 150 && den >= 20_000 && repo.families.size >= 3 && repo.processSignal ? "high"
    : repo.commits.length >= 40 && den >= 5_000 && repo.families.size >= 2 ? "medium"
    : "low";

  return { share, width, confidence };
}
```

### 10.1 Exclusions — apply before any scoring

```js
const EXCLUDE_PATH = [
  /(^|\/)(node_modules|vendor|third_party|dist|build|out|\.next|target)\//,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|composer\.lock)$/,
  /\.(min\.js|min\.css|map)$/,
  /\.(pb\.go|pb\.cc|pb\.h|g\.cs|generated\.\w+|d\.ts)$/,
  /(^|\/)(__generated__|generated|codegen)\//,
  /(^|\/)(docs?|examples?|tutorials?|samples?)\/.*\.(md|mdx)$/,
];

const EXCLUDE_COMMIT = [
  /^Merge (pull request|branch|remote-tracking)/i,
  /^Revert "/,
  /^(chore|build|ci)(\(.+\))?: (bump|update) .*(dependenc|lockfile|version)/i,
  /^v?\d+\.\d+\.\d+$/,
  /\b(dependabot|renovate|github-actions|semantic-release)\b/i,
];
```

### 10.2 Order of operations

1. Fetch commits + per-commit file lists + additions/deletions.
2. Drop excluded commits and excluded paths. Record how much was dropped.
3. Detect Category A paths; find the adoption date.
4. Compute process signals (C.6a–d) per commit.
5. Fetch file contents for a **stratified sample** — not the whole repo. 200
   files or 50k lines, weighted by additions, is enough for style signals and
   costs 200 API calls instead of 20,000.
6. Run comment (B), structure (D), absence (F) scans on the sample.
7. Run README (E) scan on `README*` only.
8. Score, apply G1–G3, produce share + width + confidence.
9. Emit the evidence list: every hit with path, line, and matched text.

### 10.3 What to show the user

Never show only a percentage. Show:

- The share, with its range and confidence.
- The **provenance floor** separately ("AI tooling detected: Cursor, Claude
  Code").
- The **top 5 evidence items**, each with a file path and the literal match.
- The **caveats that apply** (§0.2), selected by which blind spots were hit.
- What was **excluded** and why (automation commits, lockfiles, vendored code).

A number without its evidence is not a measurement; it is a guess with a
decimal point.

---

## 11. Calibration and validation

### 11.1 You need labelled data, and you can get some

| Source | Labels | Size |
|---|---|---|
| `ifilex/retrocraft` | 100% AI, zero metadata | 13,204 lines, 2 commits |
| AIDev (arXiv:2602.09185) | Agent PRs | 932,791 PRs |
| This repository's own history | Human, with AI config present | ~50 commits |
| `create-next-app` / `create-vite` output | Human-authored scaffold | ~30 files |
| Any long-lived OSS project pre-2022 | Human | unlimited |

### 11.2 The four cases that must pass

1. **100% AI, no metadata** (retrocraft) → share ≥ 0.85. *Currently the hardest
   case and the one that broke the previous engine.*
2. **Human repo, no AI config** → share < 0.25.
3. **Human repo, AI config present** → share < 0.35. *(Config must not leak into
   the share — this is the most common failure mode.)*
4. **AI-assisted, human-edited, squash-merged** → share in 0.3–0.7 with `low`
   confidence. *(The honest answer is "we cannot tell", and the tool should say
   so.)*

### 11.3 Metrics

Do not report accuracy. Report:

- **MAE** against labelled repos, and **the MAE of the range** (does the true
  value fall inside `share ± width` at least 80% of the time?).
- **Brier score** on the binary "is this repo >50% AI" question.
- **Per-signal lift**: for each signal, P(AI | fires) / P(AI), measured on the
  labelled set. Any signal with lift < 1.5 should be removed regardless of how
  plausible it sounds.

### 11.4 The failure mode to watch for

The detector will systematically **under-count autocomplete-heavy repos** and
**over-count squash-merging repos**. Both are structural, not fixable by tuning.
Detect the second and downgrade confidence:

```js
// Squash-merge detector: many commits with identical author/committer
// timestamps and PR-numbered subjects.
const squashRate = commits.filter(c =>
  /\(#\d+\)$/.test(c.subject) && c.authorDate === c.committerDate
).length / commits.length;
if (squashRate > 0.6) confidence = "low";
```

---

## 12. Summary table — every signal, ranked

| # | Signal | Cat | Reliability | Weight | Best used for |
|---|---|---|---|---|---|
| 1 | Committed chat history | 9.3 | definitive | 0.90 | Direct proof of AI authorship |
| 2 | Elision / placeholder comments | B.1 | definitive | 0.90 | Direct proof of pasted model output |
| 3 | AI tool config file present | A | definitive | — | Provenance floor, adoption date |
| 4 | Velocity (lines/sec) | C.6b | strong | 0.60 | Paste detection |
| 5 | Message terseness vs change size | C.6a | strong | 0.60 | Paste detection |
| 6 | Deletion void | C.6c | strong | 0.60 | Paste detection |
| 7 | AI-named TODO | F.1 | strong | 0.60 | Human annotating AI output |
| 8 | Hallucinated imports | 9.1 | strong | 0.60 | Model-specific error |
| 9 | "This commit adds" / "Changes include" | C.4 | strong | 0.60 | Commit register |
| 10 | Change-narration comments | B.2 | strong | 0.60 | Comment register |
| 11 | Conversational leakage (`here's`, `let me`) | B.5 | strong | 0.60 | Comment register |
| 12 | Tool-signature README strings | E.3 | strong | 0.60 | Tool attribution |
| 13 | Spec-driven artefact triads | 9.4 | strong | 0.60 | Tool read whole repo |
| 14 | Apology comments | 9.2 | strong (negative) | −0.60 | Human evidence |
| 15 | File burst | C.6d | moderate | 0.28 | Generation event |
| 16 | Structured bullet bodies | C.3 | moderate | 0.28 | Commit register |
| 17 | Conventional perfection | C.1 | moderate | 0.28 | Commit register |
| 18 | Redundant comments | B.3 | moderate | 0.28 | Comment register |
| 19 | Docstring coverage > 0.8 | B.6 | moderate | 0.28 | Comment register |
| 20 | Generic rethrow / log-only catch | D.2 | moderate | 0.28 | Error handling |
| 21 | Verbosity per function | D.8 | moderate | 0.28 | Structure |
| 22 | Composite absence | F.6 | moderate | 0.28 | Absence |
| 23 | No commented-out code | F.2 | moderate | 0.28 | Absence |
| 24 | Within-repo style discontinuity | 9.5 | moderate–strong | 0.45 | Best style method |
| 25 | Section dividers | B.4 | weak | 0.10 | Do not rely on |
| 26 | Emoji commit prefixes | C.2 | weak | 0.10 | Do not rely on |
| 27 | Imperative + zero typos | C.5 | weak | 0.10 | Do not rely on |
| 28 | Optional chaining / null stacking | D.1 | weak | 0.10 | Gated on strict mode |
| 29 | Generic identifiers | D.4 | weak | 0.10 | Relative only |
| 30 | Alphabetized imports | D.5 | weak | 0.10 | Suppress w/ formatter |
| 31 | Uniform line length | D.6 | weak | 0.10 | Suppress w/ formatter |
| 32 | Emoji README headers | E.1 | weak | 0.10 | Prior only |
| 33 | Badge rows | E.2 | weak | 0.05 | Prior only |
| 34 | Features checklist | E.4 | weak | 0.10 | Prior only |
| 35 | No TODO/FIXME | F.1 | weak | 0.10 | Needs exposure |
| 36 | No typos | F.4 | weak | 0.10 | Suppress w/ spellcheck |
| 37 | No formatting inconsistency | F.5 | weak | 0.10 | Suppress w/ formatter |
| 38 | `note that` / `important:` / `this function` | B.5 | weak | 0.05 | Near-useless |
| 39 | Comment density | B.7 | none | 0 | **Never** |
| 40 | Duplication | D.0 | none (inverted) | 0 | **Never** — sign is backwards |
| 41 | Debug `console.log` | F.3 | none (inverted) | 0 | **Never** — fires on AI |
| 42 | TS annotations everywhere | D.7 | none | 0 | **Never** |

### The three things this report is most confident about

1. **Config files prove tool use, not code share.** They set a floor and an
   adoption date. They do not measure authorship. Treating them as a percentage
   is the single most common error in this space.
2. **Style signals have poor recall against real agentic output.** The
   ground-truth repository is 100% AI and has no elision comments, no TODOs, no
   dividers, no JSDoc-everywhere, and 5.28% comment density. It is caught by
   *process* evidence — 13,003 lines in 95 seconds with zero deletions.
3. **Absence is evidence only with exposure.** "No TODOs" in 500 lines is
   nothing. "No TODOs, no commented-out code, no trailing whitespace across
   40,000 lines" is a Poisson surprise worth ~0.28.

### The three things it is least confident about

1. **Whether any style signal generalises across models.** arXiv:2603.27130 and
   arXiv:2412.16594 disagree on comment volume; arXiv:2412.14611 gets 84% where
   arXiv:2601.17406 gets 97%. These are not the same measurement, and the field
   has not converged.
2. **Whether emoji and conventional-commit signals mean anything at all.** The
   evidence says they are human conventions that models imitate, with per-agent
   rates of 17–67%. They are included because they were requested; they are
   weighted at 0.10–0.28 because that is what the evidence supports.
3. **Whether the share can be estimated at all for autocomplete-heavy repos.**
   It cannot. The honest output is "≥ 0%, unmeasurable", and the tool should say
   that rather than inventing a number.
