import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { claudeTranscript } from "./sessionTools";
import { readStoredSync, replaceFile } from "./safeWrite";
import { readOn } from "./growingFile";
import { QUEUED_MARK } from "./midTurnRules";

/**
 * A word index of THIS machine's full session transcripts (rule 67): every word of every message, reply, tool call and
 * tool output, per session, so a search reaches all of them at once instead of scanning newest-first until an 8-second
 * budget runs out (on Raider18's 2.2 GB it never reached the older sessions). Local only: data/transcript-index.json
 * never leaves the machine; other machines ask it to search (GET /peer/search, over the LAN or the web front) and get
 * only short, redacted snippets back. Built in the background by the scheduler's instance; read by any.
 *
 * Words are lower-cased runs of letters, digits, "_", "." and "-" (3 to 40 long), each kept once per session; long
 * hex strings and numbers (hashes, ids) are left out. A query matches a session when every query word starts a word
 * there ("onedrive path" finds "OneDrive" and "paths").
 */

const FILE = path.join(process.cwd(), "data", "transcript-index.json");
const MAX_WORDS = 60_000;
const BUDGET_MS = 25_000;
const AGAIN_MS = 6_000;

interface Entry {
  mtime: number;
  size: number;
  /** " word1 word2 … " */
  words: string;
  /** read with what was said to the session while it worked (rule 293) */
  q?: 1;
}
interface Index {
  v: 1;
  entries: Record<string, Entry>;
  updatedAt: number;
}

const G = globalThis as { __mcTx?: { idx: Index; mtime: number } | null; __mcTxBusy?: boolean; __mcTxAt?: number; __mcTxWrite?: number; __mcTxDirty?: boolean };

const WORD = /[a-z0-9][a-z0-9_.-]{2,39}/g;
const NOISE = /^(?:[0-9a-f]{16,}|\d{6,}|[0-9a-f-]{30,})$/;

export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.toLowerCase().matchAll(WORD)) {
    const w = m[0].replace(/[.-]+$/, "");
    if (w.length >= 3 && !NOISE.test(w)) out.push(w);
  }
  return out;
}

/** The query's words (3+ characters; shorter ones are too common to narrow anything). */
export function queryWords(q: string): string[] {
  return [...new Set(wordsOf(q))].slice(0, 12);
}

function load(): Index | null {
  try {
    const mtime = fs.statSync(FILE).mtimeMs;
    if (G.__mcTx && G.__mcTx.mtime === mtime) return G.__mcTx.idx;
    const idx = readStoredSync(FILE) as Index;
    if (!idx?.entries) return null;
    G.__mcTx = { idx, mtime };
    return idx;
  } catch {
    return G.__mcTx?.idx ?? null;
  }
}

async function save(idx: Index): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(idx));
  G.__mcTx = { idx, mtime: fs.statSync(FILE).mtimeMs };
  G.__mcTxWrite = Date.now();
  G.__mcTxDirty = false;
}

/** Sessions whose index entry matches every query word; null when there is no index yet. */
export function candidates(words: string[]): Set<string> | null {
  const idx = load();
  if (!idx) return null;
  const out = new Set<string>();
  if (!words.length) return out;
  for (const [key, e] of Object.entries(idx.entries)) if (words.every((w) => e.words.includes(` ${w}`))) out.add(key);
  return out;
}

/** Is this session's current file in the index (same size and time)? */
export function covers(key: string, mtime: number, size: number): boolean {
  const e = load()?.entries[key];
  return Boolean(e && e.mtime === mtime && e.size === size);
}

export function transcriptIndexStatus(): { sessions: number; updatedAt: number } {
  const idx = load();
  return { sessions: idx ? Object.keys(idx.entries).length : 0, updatedAt: idx?.updatedAt ?? 0 };
}

/** Index the sessions that are new or changed (newest first), within a time budget; drop the ones gone. Every minute. */
export async function transcriptIndexTick(): Promise<void> {
  if (G.__mcTxBusy || Date.now() - (G.__mcTxAt ?? 0) < 55_000) return;
  if (await (await import("./lightMode")).backgroundWaits()) return; // rules 130, 188: unindexed sessions are still scanned when searched
  G.__mcTxAt = Date.now();
  G.__mcTxBusy = true;
  try {
    const { readLoad, memPressure, MEM_WARN } = await import("./machineLoad");
    if ((memPressure(readLoad()) ?? 0) >= MEM_WARN) return;
    const { localSessionFiles, readDirect } = await import("./sessions");
    const { overCodex } = await import("./codexFile");
    const { textsOfDirect, textsOfLine } = await import("./sessionSearch");
    const files = await localSessionFiles();
    const idx: Index = load() ?? { v: 1, entries: {}, updatedAt: 0 };
    const live = new Set(files.map((f) => f.key));
    let changed = false;
    for (const k of Object.keys(idx.entries)) if (!live.has(k)) (delete idx.entries[k], (changed = true));
    const started = Date.now();
    for (const f of files) {
      if (Date.now() - started > BUDGET_MS) break;
      const st = await fsp.stat(f.file).catch(() => null);
      if (!st) continue;
      const e = idx.entries[f.key];
      const same = Boolean(e && e.mtime === st.mtimeMs && e.size === st.size);
      // an entry from before that is read again when there is time left; it answers meanwhile
      if (same && (e.q === 1 || !claudeTranscript(f.tool) || Date.now() - started > AGAIN_MS)) continue;
      let words = "";
      const take = (words: Set<string>, line: string) => {
        if (words.size >= MAX_WORDS) return;
        for (const t of textsOfLine(line, f.tool)) for (const w of wordsOf(t.text)) if (words.size < MAX_WORDS) words.add(w);
      };
      try {
        if (claudeTranscript(f.tool)) {
          // a session at work grows every minute: only its new lines are read (rule 287)
          words = await readOn({ name: "words", file: f.file, want: ['"message"', QUEUED_MARK], fresh: () => new Set<string>(), take, enough: (s) => s.size >= MAX_WORDS, done: (s) => [...s].join(" ") });
        } else if (f.tool === "gemini") {
          const all = new Set<string>();
          const d = await readDirect(f.key);
          for (const t of d ? textsOfDirect(d) : []) for (const w of wordsOf(t.text)) if (all.size < MAX_WORDS) all.add(w);
          words = [...all].join(" ");
        } else {
          // rule 361: read on too; a step's result can be megabytes of pictures
          words = await overCodex({ name: "codex-words", file: f.file, want: ['"type":"response_item"'], fresh: () => new Set<string>(), take, enough: (s) => s.size >= MAX_WORDS, done: (s) => [...s].join(" ") });
        }
      } catch {
        continue;
      }
      idx.entries[f.key] = { mtime: st.mtimeMs, size: st.size, words: ` ${words} `, q: 1 };
      changed = true;
    }
    if (!changed) return;
    idx.updatedAt = Date.now();
    G.__mcTx = { idx, mtime: G.__mcTx?.mtime ?? 0 };
    G.__mcTxDirty = true;
    // a full rewrite: at most every 5 minutes while catching up
    if (Date.now() - (G.__mcTxWrite ?? 0) > 5 * 60_000 || files.every((f) => idx.entries[f.key])) await save(idx);
  } catch (err) {
    console.error(`[mission-control] transcript index: ${(err as Error).message}`);
  } finally {
    G.__mcTxBusy = false;
  }
}
