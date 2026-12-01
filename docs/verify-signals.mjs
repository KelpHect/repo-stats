/**
 * Validates every regex published in docs/ai-authorship-signals.md.
 *
 * Two checks:
 *   1. Compilation — every pattern must parse.
 *   2. Behaviour — each pattern must fire on a positive sample and stay quiet
 *      on a negative sample. A regex that compiles but never matches is worse
 *      than no regex at all, because it looks like coverage.
 */
import fs from "node:fs";

let pass = 0;
let fail = 0;
const failures = [];

function check(name, re, positive, negative) {
  let compiled;
  try {
    compiled = new RegExp(re.source, re.flags);
  } catch (e) {
    fail++;
    failures.push(`${name}: DOES NOT COMPILE — ${e.message}`);
    return;
  }
  const pos = Array.isArray(positive) ? positive : [positive];
  const neg = Array.isArray(negative) ? negative : [negative];

  // Fresh copy per test: a /g regex carries lastIndex between .test() calls.
  const missed = pos.filter((s) => !new RegExp(compiled.source, compiled.flags).test(s));
  if (missed.length) {
    fail++;
    failures.push(`${name}: missed ${JSON.stringify(missed[0].slice(0, 70))}`);
    return;
  }
  // Reset lastIndex for /g patterns before the negative pass.
  compiled.lastIndex = 0;
  const falsePos = neg.filter((s) => {
    compiled.lastIndex = 0;
    return compiled.test(s);
  });
  if (falsePos.length) {
    fail++;
    failures.push(`${name}: false positive on ${JSON.stringify(falsePos[0].slice(0, 70))}`);
    return;
  }
  pass++;
}

/* ------------------------------------------------------------------ */
/* B.1 — elision / placeholder comments                                */
/* ------------------------------------------------------------------ */

const ELISION = [
  /(?:\/\/|#|\/\*|<!--|--)\s*\.{2,3}\s*(?:the\s+)?(?:existing|rest|remaining|unchanged|other|previous|old)\b[^\n]{0,60}(?:code|file|implementation|content|methods?|functions?|lines?)?[^\n]{0,20}\.{0,3}/i,
  /\b(?:the\s+)?rest\s+of\s+(?:the\s+)?(?:code|file|function|implementation|class|method)\b[^\n]{0,40}\b(?:remains?|stays?|is)\b[^\n]{0,20}\b(?:the\s+same|unchanged|identical|as\s+is)\b/i,
  /\b(?:existing|unchanged|omitted|remaining)\s+(?:code|lines?|portion|section)\b[^\n]{0,30}\b(?:remains?|stays?|omitted|unchanged|here)\b/i,
  /\b(?:omitted|truncated|elided|skipped)\s+for\s+(?:brevity|clarity|space)\b/i,
  /(?:\/\/|#)\s*(?:same\s+as\s+before|as\s+before|no\s+changes?)\s*$/im,
  /\b(?:keep|leave)\s+(?:the\s+)?(?:rest|remainder|everything\s+else)\b[^\n]{0,30}\b(?:unchanged|as\s+is|intact)\b/i,
  /^\s*(?:\/\/|#)\s*\.{3,}\s*$/m,
  /\b(?:your|the)\s+(?:code|implementation|logic|function\s+body)\s+(?:goes\s+)?here\b/i,
  /\badd\s+(?:your|the)\s+(?:code|implementation|logic)\s+here\b/i,
  /\bimplementation\s+(?:goes\s+)?here\b/i,
  /\b(?:TODO|FIXME)?:?\s*implement\s+(?:this|here|me)\b/i,
];

check("B.1a ... existing code ...", ELISION[0],
  ["// ... existing code ...", "// ... rest of the code ...", "# ... unchanged ..."],
  ["// existing code is fine", "const x = 1;"]);

check("B.1b rest of the code remains the same", ELISION[1],
  ["// rest of the code remains the same", "the rest of the file stays unchanged"],
  ["// the rest of the code is below"]);

check("B.1c existing code remains", ELISION[2],
  ["// existing code remains unchanged", "// remaining code omitted"],
  ["// existing code is in utils.ts"]);

check("B.1d omitted for brevity", ELISION[3],
  ["// code omitted for brevity", "# truncated for brevity"],
  ["// omitted the deprecated path"]);

check("B.1e same as before", ELISION[4],
  ["// same as before", "# as before"],
  ["// same as the previous implementation"]);

check("B.1f keep the rest", ELISION[5],
  ["// keep the rest unchanged", "leave everything else as is"],
  ["// keep the rest of the file in sync"]);

check("B.1g bare ellipsis", ELISION[6],
  ["  // ...", "# ..."],
  ["// ... but only when x is set"]);

check("B.1h your code here", ELISION[7],
  ["// your code here", "// the implementation here"],
  ["// your code is in the handler"]);

check("B.1i add your code here", ELISION[8],
  ["// add your code here", "# add the logic here"],
  ["// add your code to the registry"]);

check("B.1j implementation goes here", ELISION[9],
  ["// implementation goes here", "// implementation here"],
  ["// implementation lives in core.ts"]);

check("B.1k implement this", ELISION[10],
  ["// TODO: implement this", "// implement here"],
  ["// implement the parser"]);

/* ------------------------------------------------------------------ */
/* B.2 — change narration                                              */
/* ------------------------------------------------------------------ */

const NARRATION = [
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

check("B.2a the fix is", NARRATION[0], ["// the fix is to await first"], ["// the fix is in #412"]);
check("B.2b previously ... now", NARRATION[1], ["// previously this threw, now it returns null"], ["// previously defined above"]);
check("B.2c changed from", NARRATION[2], ["// changed from sync to async"], ["// changed the signature"]);
check("B.2d as requested", NARRATION[3], ["// as requested, this returns a promise"], ["// as requested in #123"]);
check("B.2e this fix addresses", NARRATION[4], ["// this change ensures the token is refreshed"], ["// this fixes the parser"]);
check("B.2f now uses", NARRATION[5], ["// now returns a Result type"], ["// now the parser runs"]);
check("B.2g was previously", NARRATION[6], ["// was previously a class"], ["// was defined earlier"]);
check("B.2h no longer", NARRATION[7], ["// no longer throws on empty input"], ["// no longer needed"]);
check("B.2i I've added", NARRATION[8], ["// I've added a retry loop"], ["// added below"]);
check("B.2j added a guard", NARRATION[9], ["// added a guard for null"], ["// added the module"]);

/* ------------------------------------------------------------------ */
/* B.4 — section dividers                                              */
/* ------------------------------------------------------------------ */

const DIVIDER = [
  /^\s*(?:\/\/|#|--|\/\*)\s*[=\-*#~_]{4,}\s*\S.*\S\s*[=\-*#~_]{4,}\s*(?:\*\/)?\s*$/m,
  /^\s*\/\*\s*[=\-*#~_]{4,}.*[=\-*#~_]{4,}\s*\*\/\s*$/m,
  /^\s*(?:\/\/|#)\s*-{5,}\s*\S.{0,60}\s*-{5,}\s*$/m,
  /^\s*(?:\/\/|#)\s*\*{4,}\s*\S.{0,60}\s*\*{4,}\s*$/m,
];

check("B.4a // ===== NAME =====", DIVIDER[0],
  ["// ===== CONSTANTS =====", "# ===== Helpers =====", "// ----- Section -----"],
  ["// =======", "// a = b"]);

check("B.4b /* ===== NAME ===== */", DIVIDER[1],
  ["/* ===== API ===== */"],
  ["/* a comment */"]);

check("B.4c // ---------- Section ----------", DIVIDER[2],
  ["// ---------- Helpers ----------"],
  ["// -----"]);

check("B.4d // ***** Section *****", DIVIDER[3],
  ["// ***** Internals *****"],
  ["// ***"]);

/* ------------------------------------------------------------------ */
/* B.5 — conversational leakage                                        */
/* ------------------------------------------------------------------ */

const CONVERSATIONAL = [
  /\b(?:here'?s?|here\s+is)\s+(?:the|a|an|how|what|your)\b/i,
  /\blet\s+me\s+(?:know|explain|walk|show|help)\b/i,
  /\bI'?ll\s+(?:add|create|implement|update|fix|use|make|write|refactor)\b/i,
  /\bI'?ve\s+(?:added|created|implemented|updated|fixed|refactored)\b/i,
  /\bwe'?ll\s+(?:need|use|add|create)\b/i,
  /\byou\s+(?:can|could|may|should|might)\s+(?:now|also|then|use|add|call|pass|set)\b/i,
  /\b(?:feel\s+free|don'?t\s+hesitate)\s+to\b/i,
  /\bhope\s+(?:this|that)\s+helps\b/i,
  /\bas\s+an\s+AI\s+(?:language\s+model|assistant|model)\b|\bas\s+a\s+language\s+model\b/i,
  /\bnote\s+that\b/i,
  /\bimportant:\s/i,
  /\bthis\s+(?:function|method|component|class|module|hook|helper)\s+(?:is\s+responsible\s+for|handles|does|takes|returns|will|allows|provides|ensures|serves)\b/i,
];

check("B.5a here's the", CONVERSATIONAL[0], ["// Here's the updated function"], ["// here is where it lives"]);
check("B.5b let me know", CONVERSATIONAL[1], ["// Let me know if this works"], ["// let me define the type"]);
check("B.5c I'll add", CONVERSATIONAL[2], ["// I'll add validation later"], ["// I'll be back"]);
check("B.5d I've added", CONVERSATIONAL[3], ["// I've added the guard"], ["// I've seen this before"]);
check("B.5e we'll need", CONVERSATIONAL[4], ["// We'll need to migrate this"], ["// we'll see"]);
check("B.5f you can now", CONVERSATIONAL[5], ["// You can now pass a callback"], ["// you can find it below"]);
check("B.5g feel free", CONVERSATIONAL[6], ["// Feel free to adjust"], ["// feel free of side effects"]);
check("B.5h hope this helps", CONVERSATIONAL[7], ["// Hope this helps!"], ["// hope is not a strategy"]);
check("B.5i as an AI", CONVERSATIONAL[8], ["// As an AI, I cannot run this"], ["// as an AI project"]);
check("B.5j note that", CONVERSATIONAL[9], ["// Note that this mutates"], ["// notable difference"]);
check("B.5k important:", CONVERSATIONAL[10], ["// Important: call this last"], ["// importance of ordering"]);
check("B.5l this function handles", CONVERSATIONAL[11],
  ["// This function handles the retry loop"],
  ["// This function is called from main"]);

/* ------------------------------------------------------------------ */
/* C.1 — conventional commits                                          */
/* ------------------------------------------------------------------ */

check("C.1 conventional", /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9\-\.\/]+\))?!?:\s+\S/,
  ["feat(auth): add token refresh", "fix: handle empty input", "refactor(core)!: drop v1"],
  ["Feature: add thing", "feat add thing", "featx: nope"]);

/* ------------------------------------------------------------------ */
/* C.2 — emoji prefix                                                  */
/* ------------------------------------------------------------------ */

check("C.2 emoji prefix", /^(\p{Extended_Pictographic}(?:\uFE0F)?)\s*(?:[a-z]+(?:\([^)]+\))?!?:\s*)?/u,
  ["✨ Add dark mode", "🐛 fix: null deref", "♻️ refactor parser"],
  ["Add dark mode", "fix: null deref"]);

/* ------------------------------------------------------------------ */
/* C.4 — commit phrases                                                */
/* ------------------------------------------------------------------ */

const COMMIT_PHRASES = [
  /\bthis\s+commit\s+(?:adds?|introduces?|implements?|updates?|fixes?|refactors?|removes?)\b/i,
  /\bchanges\s+include\b/i,
  /\bkey\s+changes\b/i,
  /\bsummary\s+of\s+(?:changes|updates)\b/i,
  /\bthe\s+(?:changes|updates)\s+(?:include|are\s+as\s+follows)\b/i,
  /\b(?:improves?|enhances?|ensures?)\b/i,
];

check("C.4a this commit adds", COMMIT_PHRASES[0],
  ["This commit adds retry logic", "this commit introduces a cache"],
  ["This commit is large"]);

check("C.4b changes include", COMMIT_PHRASES[1],
  ["Changes include:", "changes include a new endpoint"],
  ["the changes are minor"]);

check("C.4c key changes", COMMIT_PHRASES[2], ["Key changes:"], ["keys changed"]);
check("C.4d summary of changes", COMMIT_PHRASES[3], ["Summary of changes:"], ["summary of the diff"]);
check("C.4e the changes include", COMMIT_PHRASES[4], ["The changes include a fix"], ["the changes are done"]);
check("C.4f improves", COMMIT_PHRASES[5], ["Improves error handling", "ensures the token is fresh"], ["improved"]);

/* ------------------------------------------------------------------ */
/* D — structure                                                       */
/* ------------------------------------------------------------------ */

check("D.1 triple null", /\b(\w+)\s*!==?\s*(?:null|undefined)\s*&&\s*\1\s*!==?\s*(?:null|undefined)/,
  ["if (value !== null && value !== undefined) {"],
  ["if (a !== null && b !== undefined) {"]);

check("D.1 null/undefined/empty", /\b(\w+)\s*!==?\s*(?:null|undefined)\s*&&\s*\1\s*!==?\s*["'`]{2}/,
  ["if (value !== null && value !== '') {"],
  ["if (value !== null && other !== '') {"]);

check("D.2 catch log only", /catch\s*\([^)]*\)\s*\{\s*(?:console\.(?:error|log|warn)\([^)]*\);?\s*)?\}/,
  ["} catch (e) { console.error(e); }", "} catch (e) {}"],
  ["} catch (e) { throw new ParseError(e); }"]);

check("D.2 generic rethrow", /catch\s*\(\s*(\w+)\s*\)\s*\{[\s\S]{0,200}throw\s+new\s+Error\(\s*["'`](?:An?\s+)?(?:error|unexpected|something went wrong|operation failed)/i,
  ['} catch (err) { throw new Error("Operation failed"); }'],
  ['} catch (err) { throw new ParseError(err.message); }']);

check("D.3 verbose error", /\bthrow\s+new\s+\w*Error\(\s*[`'"](?:Failed to|Unable to|Could not|Error|Invalid|Cannot)\s+\w+[^`'"]{20,}/,
  ['throw new Error("Failed to process the user action because the token expired");'],
  ['throw new Error("bad input")']);

/* ------------------------------------------------------------------ */
/* E.1 — README emoji headers                                          */
/* ------------------------------------------------------------------ */

check("E.1 emoji header", /^#{1,3}\s*(?:\p{Extended_Pictographic}(?:\uFE0F)?\s*)+/mu,
  ["## ✨ Features", "### 🚀 Quick Start"],
  ["## Features", "# Title"]);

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

check("E.1a ✨ Features", AI_README_HEADERS[0], ["## ✨ Features"], ["## Features"]);
check("E.1b 🚀 Quick Start", AI_README_HEADERS[1], ["## 🚀 Quick Start"], ["## Getting there"]);
check("E.1c 🛠️ Tech Stack", AI_README_HEADERS[2], ["## 🛠️ Tech Stack", "## 🛠 Tech Stack"], ["## Stack"]);
check("E.1d 📦 Installation", AI_README_HEADERS[3], ["## 📦 Installation"], ["## Install notes"]);
check("E.1e 📖 Documentation", AI_README_HEADERS[4], ["## 📖 Documentation"], ["## Docs"]);
check("E.1f 🤝 Contributing", AI_README_HEADERS[5], ["## 🤝 Contributing"], ["## Contribute"]);
check("E.1g 📄 License", AI_README_HEADERS[6], ["## 📄 License", "## 📄 Licence"], ["## Licensing"]);
check("E.1h 🙏 Credits", AI_README_HEADERS[7], ["## 🙏 Acknowledgments"], ["## Thanks"]);
check("E.1i ❓ FAQ", AI_README_HEADERS[8], ["## ❓ FAQ"], ["## Frequently asked"]);
check("E.1j 🗺️ Roadmap", AI_README_HEADERS[9], ["## 🗺️ Roadmap", "## 🗺 Roadmap"], ["## Plan"]);

/* ------------------------------------------------------------------ */
/* E.3 — tool signatures                                               */
/* ------------------------------------------------------------------ */

check("E.3 v0 bootstrapped", /This is a Next\.js project bootstrapped with \[?v0\]?/i,
  ["This is a Next.js project bootstrapped with v0.", "This is a Next.js project bootstrapped with [v0](https://v0.dev)"],
  ["This is a Next.js project bootstrapped with create-next-app"]);

check("E.3 v0 linked", /This repository is linked to a \[?v0\]? project/i,
  ["This repository is linked to a v0 project."],
  ["This repository is linked to a Figma project"]);

check("E.3 v0 chat url", /v0\.dev\/chat\/[A-Za-z0-9]+/i,
  ["https://v0.dev/chat/abc123XYZ"], ["https://v0.dev/docs"]);

check("E.3 lovable uuid", /lovable\.dev\/projects\/[0-9a-f-]{36}/i,
  ["https://lovable.dev/projects/6f1c2a3e-8b4d-4c9a-9f2e-1d3b5a7c9e0f"],
  ["https://lovable.dev/projects"]);

check("E.3 lovable tagger", /lovable-tagger/i,
  ['"lovable-tagger": "^1.1.0"', 'import { componentTagger } from "lovable-tagger";'],
  ['"tailwindcss": "^4"']);

check("E.3 replit url", /replit\.com\/@[^\/\s]+\/[^\s\)]+/i,
  ["https://replit.com/@alice/my-app"], ["https://replit.com"]);

/* ------------------------------------------------------------------ */
/* F — absence                                                         */
/* ------------------------------------------------------------------ */

check("F.1 debt markers", /\b(TODO|FIXME|HACK|XXX|WTF|OPTIMIZE|REFACTOR|BUG|KLUDGE|TEMP)\b/g,
  ["// TODO: fix this", "// FIXME later", "# HACK"],
  ["// todolist", "// fix this"]);

check("F.1 AI-named TODO", /\b(?:TODO|FIXME|HACK|NOTE)\b[^\n]{0,120}\b(?:copilot|claude|chatgpt|gpt-?4|gemini|codex|cursor|aider|llm|ai[- ]generated|generated by)\b/i,
  ["// TODO - this is copilot generated code, needs refactoring",
   "// FIXME: Claude wrote this, verify it"],
  ["// TODO: add tests", "// NOTE: uses the legacy path"]);

check("F.2 commented code", /^\s*(?:\/\/|#)\s*(?:const|let|var|function|class|def|import|from|if|for|while|return|public|private|async|await|export|type|interface)\b/gm,
  ["// const oldValue = 1;", "# def old_impl():", "// import { x } from 'y'"],
  ["// constrains the input", "// returns the cached value"]);

check("F.3 debug logs", /\bconsole\.(?:log|debug|dir|trace|table)\s*\(|\bprint\s*\(|\bdebugger\b|\bfmt\.Print(?:ln|f)?\s*\(|\bSystem\.out\.print/,
  ["console.log(x)", "debugger;", "fmt.Println(x)", "print(y)"],
  ["console.error(e)", "printer.start()"]);

/* ------------------------------------------------------------------ */
/* 9.2 — apology comments                                              */
/* ------------------------------------------------------------------ */

check("9.2 apology", /\b(?:hacky|hack|sorry|apologies|not\s+ideal|simplified\s+version|quick\s+and\s+dirty|for\s+now|temporary|workaround|should\s+be\s+fine|probably\s+works|might\s+break|not\s+sure\s+why|magic|don'?t\s+touch|here\s+be\s+dragons)\b/i,
  ["// hacky but works", "// sorry, this is ugly", "// don't touch this"],
  ["// works well", "// temporaryDirectory"]);

/* ------------------------------------------------------------------ */
/* A — config paths                                                    */
/* ------------------------------------------------------------------ */

const CONFIG = [
  [/(^|\/)\.cursorrules$/i, ".cursorrules", "docs/.cursorrules.bak"],
  [/(^|\/)\.cursor\/rules\/.*\.(mdc|md)$/i, ".cursor/rules/style.mdc", ".cursor/rules-old/style.mdc"],
  [/(^|\/)CLAUDE\.md$/i, "CLAUDE.md", "docs/CLAUDE.md.bak"],
  [/(^|\/)\.claude\/(settings|settings\.local)\.json$/i, ".claude/settings.json", ".claude/settings.json.bak"],
  [/(^|\/)\.github\/copilot-instructions\.md$/i, ".github/copilot-instructions.md", ".github/copilot.md"],
  [/(^|\/)\.github\/instructions\/.*\.instructions\.md$/i, ".github/instructions/ts.instructions.md", ".github/instructions/ts.md"],
  [/(^|\/)\.github\/prompts\/.*\.prompt\.md$/i, ".github/prompts/test.prompt.md", ".github/prompts/test.md"],
  [/(^|\/)\.windsurfrules$/i, ".windsurfrules", ".windsurfrules.bak"],
  [/(^|\/)\.windsurf\/rules\/.*\.md$/i, ".windsurf/rules/a.md", ".windsurf/other/a.md"],
  [/(^|\/)\.devin\/rules\/.*\.md$/i, ".devin/rules/a.md", ".devin/mcp_config.json"],
  [/(^|\/)\.aider\.conf\.ya?ml$/i, ".aider.conf.yml", "aider.conf.yml"],
  [/(^|\/)\.aiderignore$/i, ".aiderignore", ".aiderignore.txt"],
  [/(^|\/)\.continue\/rules\/.*\.md$/i, ".continue/rules/a.md", ".continue/rule/a.md"],
  [/(^|\/)\.clinerules$/i, ".clinerules", ".clinerules.bak"],
  [/(^|\/)\.roo\/rules(\-[a-z0-9-]+)?\//i, ".roo/rules-architect/a.md", ".roo/other/a.md"],
  [/(^|\/)\.roomodes$/i, ".roomodes", ".roomodes.bak"],
  [/(^|\/)\.kiro\/steering\/.*\.md$/i, ".kiro/steering/product.md", ".kiro/specs/a.md"],
  [/(^|\/)\.aiassistant\/rules\/.*\.md$/i, ".aiassistant/rules/a.md", ".aiassistant/a.md"],
  [/(^|\/)\.junie\/(AGENTS\.md|playbook\.md)$/i, ".junie/AGENTS.md", ".junie/other.md"],
  [/(^|\/)\.sourcegraph\/.*\.rule\.md$/i, ".sourcegraph/rules/a.rule.md", ".sourcegraph/a.md"],
  [/(^|\/)\.tabnine\//i, ".tabnine/agent/a.json", ".tabninex/a.json"],
  [/(^|\/)AGENTS\.override\.md$/i, "AGENTS.override.md", "AGENTS.md"],
  [/(^|\/)\.codex\/config\.toml$/i, ".codex/config.toml", ".codex/other.toml"],
  [/(^|\/)replit\.md$/i, "replit.md", "docs/replit.md.bak"],
  [/(^|\/)WARP\.md$/i, "WARP.md", "warp.md.bak"],
  [/(^|\/)\.openhands\/microagents\/.*\.md$/i, ".openhands/microagents/repo.md", ".openhands/other.md"],
  [/(^|\/)\.augment\/rules\/.*\.(md|mdc)$/i, ".augment/rules/a.mdc", ".augment/other/a.md"],
  [/(^|\/)\.pr_agent\.toml$/i, ".pr_agent.toml", "pr_agent.toml"],
  [/(^|\/)\.specstory\/history\//i, ".specstory/history/a.md", ".specstory/.project.json"],
  [/(^|\/)GEMINI\.md$/i, "GEMINI.md", "docs/GEMINI.md.bak"],
  [/(^|\/)\.gemini\/settings\.json$/i, ".gemini/settings.json", ".gemini/other.json"],
  [/(^|\/)opencode\.jsonc?$/i, "opencode.json", "opencode.json.bak"],
  [/(^|\/)\.amazonq\/rules\/.*\.md$/i, ".amazonq/rules/a.md", ".amazonq/other/a.md"],
  [/(^|\/)\.kilocoderules$/i, ".kilocoderules", ".kilocoderules.bak"],
  [/(^|\/)AGENTS\.md$/i, "AGENTS.md", "AGENTS.md.bak"],
  [/(^|\/)llms(-full)?\.txt$/i, "llms.txt", "llms.txt.bak"],
];

for (const [re, pos, neg] of CONFIG) {
  check(`A ${re.source.slice(0, 42)}`, re, pos, neg);
}

/* ------------------------------------------------------------------ */
/* 10.1 — exclusions                                                   */
/* ------------------------------------------------------------------ */

const EXCLUDE_PATH = [
  [/(^|\/)(node_modules|vendor|third_party|dist|build|out|\.next|target)\//, "node_modules/react/index.js", "src/build.ts"],
  [/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|composer\.lock)$/, "pnpm-lock.yaml", "package.json"],
  [/\.(min\.js|min\.css|map)$/, "app.min.js", "app.js"],
  [/\.(pb\.go|pb\.cc|pb\.h|g\.cs|generated\.\w+|d\.ts)$/, "api.pb.go", "api.go"],
  [/(^|\/)(__generated__|generated|codegen)\//, "src/__generated__/types.ts", "src/generated-utils.ts"],
];

for (const [re, pos, neg] of EXCLUDE_PATH) {
  check(`10.1 ${re.source.slice(0, 40)}`, re, pos, neg);
}

const EXCLUDE_COMMIT = [
  [/^Merge (pull request|branch|remote-tracking)/i, "Merge pull request #12 from x/y", "Merge sort implementation"],
  [/^Revert "/, 'Revert "add cache"', "Revert the change"],
  [/^v?\d+\.\d+\.\d+$/, "v1.2.3", "release 1.2.3"],
];

for (const [re, pos, neg] of EXCLUDE_COMMIT) {
  check(`10.1 commit ${re.source.slice(0, 30)}`, re, pos, neg);
}

/* ------------------------------------------------------------------ */
/* 11.4 — squash detection                                             */
/* ------------------------------------------------------------------ */

check("11.4 PR-numbered subject", /\(#\d+\)$/, "Add cache (#412)", "Add cache");

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

console.log(`\n${"=".repeat(64)}`);
console.log(`  regex validation: ${pass} passed, ${fail} failed`);
console.log(`${"=".repeat(64)}\n`);

if (failures.length) {
  for (const f of failures) console.log(`  FAIL  ${f}`);
  console.log("");
}

// Also confirm every regex literal inside every fenced js/ts block compiles.
// Parsing whole blocks as JS is unreliable (TS syntax, fragments, comments that
// contain apostrophes), but the regexes are the deliverable — so validate those
// directly with a literal scanner that respects escapes and character classes.
const md = fs.readFileSync("docs/ai-authorship-signals.md", "utf8");
const blocks = [...md.matchAll(/```(?:js|ts)\n([\s\S]*?)```/g)].map((m) => m[1]);

function extractRegexLiterals(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    // Skip comments: /** ... */ and // ... are not regex literals.
    if (src[i] === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 1;
      continue;
    }
    if (src[i] === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i + 2);
      i = end < 0 ? src.length : end;
      continue;
    }
    if (src[i] !== "/") continue;
    // A regex literal can only start where an expression may begin.
    let j = i - 1;
    while (j >= 0 && /\s/.test(src[j])) j--;
    const prev = j >= 0 ? src[j] : "\n";
    if (!"(,=:[!&|?{};+-*%~^<>".includes(prev) && prev !== "\n") continue;

    let k = i + 1;
    let inClass = false;
    let closed = false;
    for (; k < src.length; k++) {
      const ch = src[k];
      if (ch === "\\") { k++; continue; }
      if (ch === "\n") break;              // unterminated
      if (inClass) { if (ch === "]") inClass = false; continue; }
      if (ch === "[") { inClass = true; continue; }
      if (ch === "/") { closed = true; break; }
    }
    if (!closed) continue;

    const body = src.slice(i + 1, k);
    let f = k + 1;
    let flags = "";
    while (f < src.length && /[dgimsuvy]/.test(src[f])) flags += src[f++];
    out.push({ body, flags, raw: src.slice(i, f) });
    i = f - 1;
  }
  return out;
}

let litOk = 0;
let litBad = 0;
const badLits = [];
for (const b of blocks) {
  for (const lit of extractRegexLiterals(b)) {
    try {
      new RegExp(lit.body, lit.flags);
      litOk++;
    } catch (e) {
      litBad++;
      badLits.push(`${lit.raw.slice(0, 80)} — ${e.message}`);
    }
  }
}

console.log(`  fenced js/ts blocks: ${blocks.length}`);
console.log(`  regex literals in report: ${litOk} compiled, ${litBad} invalid\n`);
for (const b of badLits) console.log(`  INVALID REGEX  ${b}\n`);

process.exit(fail === 0 && litBad === 0 ? 0 : 1);