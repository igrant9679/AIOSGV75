import fs from "fs/promises";
import path from "path";
import { chunk, ECHO_WEIGHT, indexParts, passageKey, terms as tokens } from "./passageRules";
import { vaultInfo } from "./vault";

/**
 * Vault-wide retrieval: chunks every markdown note in the Obsidian vault
 * (journals, chat logs, mission archives, the user's own notes) into passages
 * and ranks them against a query with a BM25-style keyword score. No external
 * embedding API — works fully offline and rebuilds at most every 2 minutes.
 *
 * The index is BUDGETED PER FOLDER, newest notes first (see FOLDER_BUDGETS).
 * It used to fill in directory order until it hit one global cap; once session
 * digests reached ~38,000 passages the cap landed inside Sessions/ and
 * Missions, Journal, History, Chats, Daily Summaries and Agents contributed
 * nothing at all — search still returned results, just never from them.
 * Agentic OS/Archive is left out on purpose: the weekly roll-up notes in
 * Agentic OS/Weekly stand in for what was moved there (lib/rollup.ts).
 */
export interface VaultPassage {
  file: string; // vault-relative path
  text: string;
  score: number;
  /** true when pulled in by following a [[wikilink]] from a scored passage */
  linked?: boolean;
}

interface IndexedPassage {
  file: string;
  text: string;
  terms: Set<string>;
  /** what the Hub was asked before (rule 208): ranked after the notes it was answered from */
  echo?: boolean;
}

const REBUILD_MS = 120_000;
// Raised from 800 when session digests and tool memory joined the vault (v43.5).
const MAX_FILES = 3000;
const MAX_FILE_BYTES = 200_000;
/** Backstop only — the per-folder budgets below are what normally bound the index. */
const MAX_PASSAGES = 16_000; // 11,500 until long paragraphs were read whole (rule 207)
/** Files the index will look at (stat only; it reads far fewer). */
const MAX_INDEX_FILES = 25_000;

interface FolderBudget {
  /** most passages this folder may contribute */
  max: number;
  /** most passages one note may contribute */
  perFile: number;
  /** which passages of a long note to keep */
  pick: "head" | "tail" | "ends";
}

/**
 * Folders under "Agentic OS" that grow without limit get a fixed share. A long
 * session keeps its opening (the ask) and its end (the outcome); a mission log
 * keeps its end, because the first part is the prompt — which for scheduled
 * briefs is a multi-page digest of OTHER notes.
 */
const FOLDER_BUDGETS: Record<string, FolderBudget> = {
  Sessions: { max: 2000, perFile: 24, pick: "ends" },
  // living project pages (rule 67): short, current, the first answer to "where are we on X"
  "Project Pages": { max: 1500, perFile: 80, pick: "head" },
  // a month of one machine's session notes (rule 66): newest first in the file, so "head" keeps the recent ones
  "Session Notes": { max: 4300, perFile: 400, pick: "head" },
  // what each machine's assistants wrote down: every note whole (rule 207; 24 of a note's passages before, and the
  // other machines' copies of the same note used up half the folder's share)
  "Tool Memory": { max: 3600, perFile: 320, pick: "head" },
  History: { max: 1200, perFile: 12, pick: "head" },
  Missions: { max: 800, perFile: 10, pick: "tail" },
};
/** Everything else under Agentic OS: Weekly, Journal, Chats, Agents, the Guide, … */
const DEFAULT_BUDGET: FolderBudget = { max: 700, perFile: 250, pick: "head" };
/** The user's own notes, outside Agentic OS (per top-level folder). */
const OWN_NOTES_BUDGET: FolderBudget = { max: 1500, perFile: 250, pick: "head" };
/** Filled last, so the backstop can never starve the small folders. */
const HEAVY_ORDER = ["Missions", "History", "Session Notes", "Tool Memory", "Sessions"];
const SKIP_DIRS = new Set([".obsidian", ".trash", ".git"]);

let index: {
  passages: IndexedPassage[];
  df: Map<string, number>;
  /** lowercase full path (no .md) and basename → first passage, for wikilink resolution */
  byName: Map<string, { file: string; text: string }>;
  /** hitKey of every echo passage, for the hits that come from the meaning index */
  echoes: Set<string>;
  builtAt: number;
} | null = null;
let building: Promise<void> | null = null;

/**
 * Every note in the vault, NEWEST FIRST, at most `limit` of them, and how many
 * there were in all.
 *
 * This used to stop at 3,000 files in the order the folders happened to be
 * walked, so past the cap whole folders would have dropped out of the Library,
 * the Graph and the reports while everything still "worked" — the same blind
 * spot that once hid most folders from search (AGENTS.md rule 14). Now the walk
 * sees every file (up to MAX_INDEX_FILES) and the cap keeps the most recently
 * changed ones, so what drops out is the oldest, and callers can say so.
 */
export async function collectVaultFilesInfo(root: string, limit = MAX_FILES): Promise<{ files: string[]; total: number }> {
  const all: string[] = [];
  const stack = [root];
  while (stack.length > 0 && all.length < MAX_INDEX_FILES) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(path.join(dir, e.name));
      } else if (e.name.endsWith(".md") && all.length < MAX_INDEX_FILES) {
        all.push(path.join(dir, e.name));
      }
    }
  }
  const dated: { file: string; mtime: number }[] = [];
  for (let i = 0; i < all.length; i += 64) {
    const batch = all.slice(i, i + 64);
    const stats = await Promise.all(batch.map((f) => fs.stat(f).then((s) => s.mtimeMs).catch(() => 0)));
    batch.forEach((file, j) => dated.push({ file, mtime: stats[j] }));
  }
  dated.sort((a, b) => b.mtime - a.mtime);
  return { files: dated.slice(0, Math.max(0, limit)).map((d) => d.file), total: all.length };
}

/** The newest `limit` notes (see collectVaultFilesInfo). */
export async function collectVaultFiles(root: string, limit = MAX_FILES): Promise<string[]> {
  return (await collectVaultFilesInfo(root, limit)).files;
}

interface IndexFile {
  file: string;
  rel: string; // vault-relative, forward slashes
  mtime: number;
}

/** Budget group of a note: its folder under Agentic OS, or the user's own top-level folder. */
function groupOf(rel: string): string {
  const parts = rel.split("/");
  if (parts[0] !== "Agentic OS") return parts.length > 1 ? `~/${parts[0]}` : "~";
  return parts.length > 2 ? parts[1] : "(root)";
}

function budgetFor(group: string): FolderBudget {
  if (group.startsWith("~")) return OWN_NOTES_BUDGET;
  return FOLDER_BUDGETS[group] ?? DEFAULT_BUDGET;
}

/** Every markdown note with its mtime, minus Agentic OS/Archive. Cheap: stat only. */
async function collectIndexFiles(root: string): Promise<IndexFile[]> {
  const out: IndexFile[] = [];
  const archive = path.join(root, "Agentic OS", "Archive").toLowerCase();
  const stack = [root];
  while (stack.length > 0 && out.length < MAX_INDEX_FILES) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && full.toLowerCase() !== archive) stack.push(full);
      } else if (e.name.endsWith(".md") && out.length < MAX_INDEX_FILES) {
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size > MAX_FILE_BYTES) continue;
        out.push({ file: full, rel: path.relative(root, full).replace(/\\/g, "/"), mtime: stat.mtimeMs });
      }
    }
  }
  return out;
}

const hitKey = (p: { file: string; text: string }) => `${p.file}\n${p.text.slice(0, 200)}`;

function pickPassages<T>(chunks: T[], b: FolderBudget): T[] {
  if (chunks.length <= b.perFile) return chunks;
  if (b.pick === "head") return chunks.slice(0, b.perFile);
  if (b.pick === "tail") return chunks.slice(-b.perFile);
  const head = Math.ceil(b.perFile / 3);
  return [...chunks.slice(0, head), ...chunks.slice(-(b.perFile - head))];
}

async function buildIndex(): Promise<void> {
  const { root } = vaultInfo();
  const files = await collectIndexFiles(root);
  const passages: IndexedPassage[] = [];
  const df = new Map<string, number>();
  const byName = new Map<string, { file: string; text: string }>();
  const echoes = new Set<string>();

  const groups = new Map<string, IndexFile[]>();
  for (const f of files) {
    const g = groupOf(f.rel);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(f);
  }
  const rank = (g: string) => HEAVY_ORDER.indexOf(g); // -1 for every small folder, so they go first
  const order = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

  for (const group of order) {
    const budget = budgetFor(group);
    let used = 0;
    const seen = new Set<string>(); // the same passage in another machine's copy of a note is one passage
    // newest first: when a folder is over budget, it is the old notes that drop out
    for (const f of groups.get(group)!.sort((a, b) => b.mtime - a.mtime)) {
      if (used >= budget.max || passages.length >= MAX_PASSAGES) break;
      let content: string;
      try {
        content = await fs.readFile(f.file, "utf8");
      } catch {
        continue;
      }
      const all = indexParts(group, content).flatMap((part) => chunk(part.text).map((text) => ({ text, echo: part.echo })));
      if (all.length === 0) continue;
      // wikilinks resolve to a note's opening passage, whichever passages were kept
      const noExt = f.rel.replace(/\.md$/i, "").toLowerCase();
      const base = path.basename(f.rel, ".md").toLowerCase();
      byName.set(noExt, { file: f.rel, text: all[0].text });
      if (!byName.has(base)) byName.set(base, { file: f.rel, text: all[0].text });
      for (const { text, echo } of pickPassages(all, budget)) {
        if (used >= budget.max || passages.length >= MAX_PASSAGES) break;
        const key = passageKey(text);
        if (seen.has(key)) continue;
        seen.add(key);
        const terms = tokens(text);
        passages.push({ file: f.rel, text, terms, ...(echo ? { echo } : {}) });
        if (echo) echoes.add(hitKey({ file: f.rel, text }));
        for (const t of terms) df.set(t, (df.get(t) ?? 0) + 1);
        used++;
      }
    }
  }
  index = { passages, df, byName, echoes, builtAt: Date.now() };
}

/** What the index currently holds, per folder, so a blind spot shows up as a number and not a silence. */
export async function indexCoverage(): Promise<{ total: number; builtAt: number; folders: { folder: string; passages: number; notes: number }[] }> {
  await ensureIndex();
  const per = new Map<string, { passages: number; notes: Set<string> }>();
  for (const p of index?.passages ?? []) {
    const g = groupOf(p.file);
    if (!per.has(g)) per.set(g, { passages: 0, notes: new Set() });
    const e = per.get(g)!;
    e.passages++;
    e.notes.add(p.file);
  }
  const folders = [...per.entries()]
    .map(([folder, e]) => ({ folder, passages: e.passages, notes: e.notes.size }))
    .sort((a, b) => b.passages - a.passages);
  return { total: index?.passages.length ?? 0, builtAt: index?.builtAt ?? 0, folders };
}

const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

/** Follow [[wikilinks]] found in scored passages and pull in the linked notes. */
function expandLinks(hits: VaultPassage[], maxExtra: number): VaultPassage[] {
  if (!index || maxExtra <= 0) return hits;
  const seen = new Set(hits.map((h) => h.file.toLowerCase()));
  const extra: VaultPassage[] = [];
  for (const hit of hits) {
    if (extra.length >= maxExtra) break;
    for (const m of hit.text.matchAll(WIKILINK_RE)) {
      if (extra.length >= maxExtra) break;
      const target = m[1].trim().toLowerCase();
      const resolved = index.byName.get(target) ?? index.byName.get(path.basename(target));
      if (!resolved || seen.has(resolved.file.toLowerCase())) continue;
      seen.add(resolved.file.toLowerCase());
      extra.push({ file: resolved.file, text: resolved.text, score: 0, linked: true });
    }
  }
  return [...hits, ...extra];
}

async function ensureIndex(): Promise<void> {
  if (index && Date.now() - index.builtAt < REBUILD_MS) return;
  if (!building) {
    building = buildIndex().finally(() => {
      building = null;
    });
  }
  await building;
}

/** Every passage the word index holds (note path + text): what the meaning index embeds (lib/semanticIndex.ts). */
export async function indexPassages(): Promise<{ file: string; text: string }[]> {
  await ensureIndex();
  return (index?.passages ?? []).map((p) => ({ file: p.file, text: p.text }));
}

/** Rank fusion: a passage high in either list ranks high (k = 60, the usual constant). */
function fuse(lists: { file: string; text: string }[][], k: number): VaultPassage[] {
  const by = new Map<string, VaultPassage>();
  for (const list of lists) {
    list.forEach((p, r) => {
      const key = hitKey(p);
      const prev = by.get(key);
      const add = 1 / (60 + r + 1);
      by.set(key, { file: p.file, text: p.text, score: (prev?.score ?? 0) + add });
    });
  }
  for (const [key, p] of by) if (index?.echoes.has(key)) p.score *= ECHO_WEIGHT;
  return [...by.values()].sort((a, b) => b.score - a.score).slice(0, k);
}

export async function searchVault(query: string, k = 3, followLinks = true, byMeaning = true): Promise<VaultPassage[]> {
  await ensureIndex();
  if (!index || index.passages.length === 0) return [];
  const q = tokens(query);
  // by meaning (rule 67): a local or a fleet machine's vector index; empty when there is none
  const semantic = byMeaning ? await import("./semanticIndex").then((m) => m.semanticHits(query, Math.max(40, k * 4))).catch(() => []) : [];
  if (q.size === 0 && !semantic.length) return [];
  const n = index.passages.length;

  const scored: VaultPassage[] = [];
  for (const p of index.passages) {
    let score = 0;
    for (const t of q) {
      if (p.terms.has(t)) score += Math.log(1 + n / (index.df.get(t) ?? 1));
    }
    if (score > 0) scored.push({ file: p.file, text: p.text, score: p.echo ? score * ECHO_WEIGHT : score });
  }
  let ranked = scored.sort((a, b) => b.score - a.score);

  if (semantic.length) {
    // words and meaning, fused by rank: finds "cap on free members" when asked about "the trial limit"
    const hits = fuse([ranked.slice(0, Math.max(40, k * 4)), semantic], k);
    return followLinks ? expandLinks(hits, 2) : hits;
  }

  // no meaning index anywhere yet: when an embeddings endpoint is configured, blend BM25 with
  // semantic similarity over the lexical top candidates
  const { embeddingsConfigured, embedTexts, cosine } = await import("./embeddings");
  if (byMeaning && embeddingsConfigured() && ranked.length > 1) {
    const pool = ranked.slice(0, Math.max(k * 6, 18));
    const vectors = await embedTexts([query, ...pool.map((p) => p.text)]);
    const qv = vectors[0];
    if (qv) {
      const maxBm25 = pool[0].score || 1;
      ranked = pool
        .map((p, i) => {
          const pv = vectors[i + 1];
          const semantic = pv ? (cosine(qv, pv) + 1) / 2 : 0;
          return { ...p, score: 0.55 * (p.score / maxBm25) + 0.45 * semantic };
        })
        .sort((a, b) => b.score - a.score);
    }
  }

  const hits = ranked.slice(0, k);
  // graph edges become context: linked notes ride along with the scored hits
  return followLinks ? expandLinks(hits, 2) : hits;
}
