/**
 * Fetch and parse committed chat transcripts for a repository.
 *
 * Kept separate from the engine so the engine stays pure: it takes parsed
 * evidence, it does not do I/O.
 *
 * Only .specstory/history is read. That is the format verified against real
 * repositories: it names the model on every agent turn. Other agent
 * directories (.claude/, .cursor/) hold configuration, not transcripts, so
 * reading them would produce nothing but noise.
 *
 * Bounded on purpose: a repository can commit hundreds of transcript files.
 * We read the newest ones, because model attribution is about what is being
 * used now, and cap the total bytes so one huge file cannot stall a page load.
 */
import { parseTranscript, mergeTranscripts, type TranscriptSummary } from "./transcripts";

const HISTORY_DIR = ".specstory/history";
const MAX_FILES = 12;
const MAX_BYTES_PER_FILE = 400_000;

interface TreeEntry {
  path: string;
  type: string;
  size?: number;
}

export interface TranscriptFetchResult {
  summary: TranscriptSummary | null;
  /** Files considered, before the cap. */
  available: number;
  /** Why nothing was parsed, when nothing was. */
  reason?: string;
}

/**
 * @param listTree  returns the repo tree at HEAD
 * @param readFile  returns decoded UTF-8 content for a path, or null
 */
export async function fetchTranscripts(
  listTree: () => Promise<TreeEntry[]>,
  readFile: (path: string) => Promise<string | null>,
): Promise<TranscriptFetchResult> {
  let tree: TreeEntry[];
  try {
    tree = await listTree();
  } catch {
    return { summary: null, available: 0, reason: "Could not read the repository tree." };
  }

  const files = tree
    .filter((e) => e.type === "blob" && e.path.startsWith(HISTORY_DIR + "/") && e.path.endsWith(".md"))
    .filter((e) => (e.size ?? 0) <= MAX_BYTES_PER_FILE)
    .sort((a, b) => b.path.localeCompare(a.path)) // newest first: names are timestamps
    .slice(0, MAX_FILES);

  if (files.length === 0) {
    return { summary: null, available: 0, reason: "No committed chat transcripts." };
  }

  const parts = [];
  let unparsed = 0;
  for (const f of files) {
    const text = await readFile(f.path);
    if (!text) { unparsed++; continue; }
    const parsed = parseTranscript(text);
    if (parsed) parts.push(parsed);
    else unparsed++;
  }

  if (parts.length === 0) {
    return {
      summary: null,
      available: files.length,
      reason: `Found ${files.length} transcript file${files.length === 1 ? "" : "s"} but none matched the expected format.`,
    };
  }

  const summary = mergeTranscripts(parts);
  summary.unparsed = unparsed;
  return { summary, available: files.length };
}