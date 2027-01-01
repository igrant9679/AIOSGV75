import { askFromTool } from "./needsYouRules";
import type { Thread, ThreadEntry } from "./sessionThread";

/**
 * Rule 318: a session's conversation comes without what is folded away, and only what is new. Pure; scripts/test-thread-parts.mjs.
 *
 * On 31 December 2026 the newest 600 entries of a long session were 2.3 MB, nearly all of it the input and result of tool calls whose
 * rows are closed, and an open page fetched the whole of it again every four seconds while the session worked.
 *
 *  - `lighten`: a long tool call comes with its line only (`more`: there is an input and a result to ask for, `entryOf`).
 *  - `blocksOf`: the entries in blocks by their place in the WHOLE session, so a new entry changes the last block and no other;
 *    lib/answerPartsRules.ts sends the blocks that changed.
 *  - `threadOf`: the page's side, also for a machine on an older version, which sends everything.
 */
export type LightEntry = ThreadEntry & { /** a tool call whose input and result are asked for when its row is opened */ more?: true };
export interface LightThread {
  key: string;
  entries: LightEntry[];
  total: number;
  truncated: boolean;
  /** the place of the first entry in the whole session: the row's name, so it stays the same row while the window moves on */
  from: number;
}

/** how the list of sessions describes the one whose conversation is on the page */
export interface Listed {
  key: string;
  /** when something was last written in it */
  at: number;
  /** the page looks again every few seconds */
  live: boolean;
}
/**
 * Must the page look once more, though nobody looks every few seconds any more? A session ends the moment its last words are written: when
 * the list said so before the page had looked again, the conversation stayed without them until it was reloaded. The same for one that
 * went on for a moment in its own program, between two readings of the list.
 */
export const lookOnceMore = (was: Listed, is: Listed) => was.key === is.key && !is.live && (was.live || was.at !== is.at);

/** together this short, they come with the line: asking again would cost more */
const SHORT = 300;
export function lighten(e: LightEntry): LightEntry {
  if (e.kind !== "tool" || e.more || !e.id || e.input.length + (e.output?.length ?? 0) <= SHORT) return e;
  if (askFromTool(e.name, e.input)) return e; // a question: its words and choices are read from the input
  return { ...e, input: "", ...(e.output === undefined ? {} : { output: "" }), more: true };
}

const BLOCK = 40;
/** a page may name 60 parts (lib/answerPartsRules.ts); the other few are the thread's own fields */
const BLOCKS = 50;
/** what to ask for when the page is to have at least `limit`: the window begins at the start of a block */
export const withBlock = (limit: number): number => (limit > 0 ? limit + BLOCK : 0);

export function blocksOf(t: Thread): Record<string, unknown> {
  const start = t.total - t.entries.length;
  const size = BLOCK * Math.max(1, Math.ceil(t.entries.length / (BLOCK * BLOCKS)));
  // a first block that loses an entry at each step would be sent every time: the window begins where a block does
  const from = start > 0 ? Math.min(Math.ceil(start / size) * size, t.total) : 0;
  const out: Record<string, unknown> = { key: t.key, total: t.total, from };
  for (let i = from; i < t.total; i += size - (i % size)) out[`b${size}_${Math.floor(i / size)}`] = t.entries.slice(i - start, i - start + size - (i % size)).map(lighten);
  return out;
}

const BLOCK_KEY = /^b(\d+)_(\d+)$/;
/** The thread out of what the page has put together, or out of an older machine's whole answer. */
export function threadOf(a: Record<string, unknown>): LightThread {
  const total = Number(a.total) || 0;
  if (Array.isArray(a.entries)) {
    const entries = a.entries as LightEntry[];
    return { key: String(a.key), entries, total, truncated: entries.length < total, from: Math.max(0, total - entries.length) };
  }
  const blocks = Object.keys(a).flatMap((k) => {
    const m = BLOCK_KEY.exec(k);
    return m ? [{ n: Number(m[2]), of: a[k] as LightEntry[] }] : [];
  });
  const entries = blocks.sort((x, y) => x.n - y.n).flatMap((b) => b.of);
  return { key: String(a.key), entries, total, truncated: entries.length < total, from: Number(a.from) || 0 };
}

/**
 * One tool call whole, for the row that was opened. `at`: the row's place in the whole session. Some models count their calls from 0
 * in every reply, so an id may be that of many: the one at that place is meant, or the nearest to it.
 */
export function entryOf(t: { entries: readonly ThreadEntry[]; total: number }, id: string, at?: number): { input: string; output?: string } | null {
  const place = t.total - t.entries.length;
  let far = Infinity;
  let found: { input: string; output?: string } | null = null;
  for (const [i, e] of t.entries.entries()) {
    const off = at === undefined ? 0 : Math.abs(place + i - at);
    if (e.kind !== "tool" || e.id !== id || off > far) continue;
    far = off;
    found = { input: e.input, output: e.output };
  }
  return found;
}
/** …as a request names it: `&at=` */
export const placeOf = (x: string | null): number | undefined => (x && /^\d{1,9}$/.test(x) ? Number(x) : undefined);
