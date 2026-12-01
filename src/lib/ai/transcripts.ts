/**
 * Chat history parsing: model-level attribution from committed transcripts.
 *
 * This is the only signal that can NAME the model rather than infer that a
 * machine was involved. It is not a heuristic: the file literally contains
 * the prompts and the model identifier.
 *
 * Verified format (SpecStory, `.specstory/history/*.md`):
 *
 *   ## 2025-07-10 21:46:52Z
 *
 *   <!-- Claude Code Session 7ea0e326-... (2025-07-10_21-46-52Z) -->
 *
 *   _**User**_
 *
 *   I need a venv here and then install openai-whisper
 *
 *   ---
 *
 *   _**Agent (claude-opus-4-20250514)**_
 *
 *   I'll help you create a virtual environment...
 *
 * The model id is in the `_**Agent (model-id)**_` header. Session ids are in
 * the HTML comment. Turn boundaries are `---`.
 *
 * Design: parse conservatively. A transcript that does not match the expected
 * shape yields nothing rather than a guess. The output is evidence, not a
 * score: which models, how many sessions, how many turns.
 */

export interface ModelUsage {
  /** The model identifier exactly as written in the transcript. */
  model: string;
  /** Vendor inferred from the identifier, or "unknown". */
  vendor: string;
  /** Agent turns attributed to this model. */
  turns: number;
}

export interface TranscriptSummary {
  /** Files parsed successfully. */
  files: number;
  /** Distinct sessions found. */
  sessions: number;
  /** Total user turns. */
  userTurns: number;
  /** Total agent turns. */
  agentTurns: number;
  /** Per-model turn counts, most used first. */
  models: ModelUsage[];
  /** Files that did not match the expected shape. */
  unparsed: number;
}

/**
 * Map a model identifier to its vendor.
 *
 * Identifiers observed in real transcripts: `claude-opus-4-20250514`,
 * `claude-sonnet-4-5-20250929`, `gpt-5-codex`, `gemini-2.5-pro`,
 * `deepseek-v3`, `qwen3-coder`, `kimi-k2`, `glm-4.6`.
 *
 * Anything unrecognised is reported as "unknown" rather than guessed.
 */
export function vendorFor(model: string): string {
  const m = model.toLowerCase();
  if (m.includes("claude") || m.includes("anthropic")) return "Anthropic";
  if (m.includes("gpt") || m.includes("openai") || m.includes("codex") || m.includes("o1") || m.includes("o3") || m.includes("o4"))
    return "OpenAI";
  if (m.includes("gemini") || m.includes("palm")) return "Google";
  if (m.includes("deepseek")) return "DeepSeek";
  if (m.includes("qwen") || m.includes("tongyi")) return "Alibaba";
  if (m.includes("kimi") || m.includes("moonshot")) return "Moonshot";
  if (m.includes("glm") || m.includes("chatglm") || m.includes("zhipu")) return "Zhipu";
  if (m.includes("llama") || m.includes("meta-llama")) return "Meta";
  if (m.includes("mistral") || m.includes("mixtral") || m.includes("codestral")) return "Mistral";
  if (m.includes("grok") || m.includes("xai")) return "xAI";
  if (m.includes("command") || m.includes("cohere")) return "Cohere";
  if (m.includes("ernie") || m.includes("wenxin")) return "Baidu";
  if (m.includes("minimax") || m.includes("abab")) return "MiniMax";
  if (m.includes("doubao") || m.includes("bytedance")) return "ByteDance";
  if (m.includes("yi-") || m.includes("01-ai")) return "01.AI";
  return "unknown";
}

// Agent headers come in three shapes, all observed in real transcripts:
//   _**Agent (claude-opus-4-20250514)**_
//   _**Agent (claude-haiku-4-5-20251001) (sidechain)**_
//   _**Agent (claude-opus-5) 2026-09-18 15:34:37Z**_
// The model id is always the first parenthesised group. Anything after it
// (a sidechain marker, a timestamp) is not part of the model name.
const AGENT_HEADER = /^_\*\*Agent\s*(?:\(([^)]+)\))?([^*]*)\*\*_$/;
const USER_HEADER = /^_\*\*User\*\*_$/;
const SESSION_COMMENT = /<!--\s*([A-Za-z][\w ]*?)\s+Session\s+([0-9a-f-]{8,})/i;

/**
 * Parse one transcript file.
 *
 * Returns null when the file does not look like a transcript at all, so the
 * caller can count it as unparsed rather than silently scoring it zero.
 */
/**
 * Reduce a raw agent header value to a bare model identifier.
 *
 * Observed variants:
 *   "claude-opus-4-20250514"                    -> as-is
 *   "claude-opus-5 2026-09-18 11:56:56Z"        -> "claude-opus-5"
 *   "model github.copilot-chat/gpt-4.1"         -> "gpt-4.1"
 *   "<synthetic>"                               -> "" (not a model)
 *
 * A timestamp or a provider prefix is not part of the model name, and
 * leaving them attached splits one model into hundreds of entries.
 */
export function normalizeModelId(raw: string): string {
  let m = raw.trim();
  if (!m || m.startsWith("<")) return "";
  // Drop a trailing timestamp: everything from the first space that is
  // followed by a date-like token.
  m = m.replace(/\s+\d{4}-\d{2}-\d{2}.*$/, "");
  // Drop a provider prefix like "model github.copilot-chat/".
  const slash = m.lastIndexOf("/");
  if (slash >= 0) m = m.slice(slash + 1);
  m = m.replace(/^model\s+/i, "").trim();
  return m;
}

export function parseTranscript(content: string): TranscriptSummary | null {
  const lines = content.split("\n");

  let userTurns = 0;
  let agentTurns = 0;
  let sawAgentHeader = false;
  const sessions = new Set<string>();
  const modelCounts = new Map<string, number>();

  for (const raw of lines) {
    const line = raw.trim();

    const session = line.match(SESSION_COMMENT);
    if (session) sessions.add(session[2]);

    if (USER_HEADER.test(line)) {
      userTurns++;
      continue;
    }

    const agent = line.match(AGENT_HEADER);
    if (agent) {
      sawAgentHeader = true;
      agentTurns++;
      const model = normalizeModelId(agent[1] ?? "");
      if (model) modelCounts.set(model, (modelCounts.get(model) ?? 0) + 1);
    }
  }

  // A transcript must have at least one agent header to be recognisable.
  if (!sawAgentHeader) return null;

  const models: ModelUsage[] = [...modelCounts.entries()]
    .map(([model, turns]) => ({ model, vendor: vendorFor(model), turns }))
    .sort((a, b) => b.turns - a.turns);

  return {
    files: 1,
    sessions: sessions.size || 1,
    userTurns,
    agentTurns,
    models,
    unparsed: 0,
  };
}

/** Merge per-file summaries into one repository-level summary. */
export function mergeTranscripts(parts: TranscriptSummary[]): TranscriptSummary {
  const models = new Map<string, ModelUsage>();
  let sessions = 0, userTurns = 0, agentTurns = 0, files = 0, unparsed = 0;

  for (const p of parts) {
    files += p.files;
    sessions += p.sessions;
    userTurns += p.userTurns;
    agentTurns += p.agentTurns;
    unparsed += p.unparsed;
    for (const m of p.models) {
      const cur = models.get(m.model) ?? { model: m.model, vendor: m.vendor, turns: 0 };
      cur.turns += m.turns;
      models.set(m.model, cur);
    }
  }

  return {
    files,
    sessions,
    userTurns,
    agentTurns,
    models: [...models.values()].sort((a, b) => b.turns - a.turns),
    unparsed,
  };
}