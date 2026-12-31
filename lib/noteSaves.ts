import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { replaceWhole } from "./safeWrite";

/**
 * Rule 319: which saves of a note arrived. A page whose answer never came asks with its next save (`tried`): the one that did arrive is what
 * its new text was made from. Each text is kept a few days under its number in data/note-saves (this machine only, never the vault).
 */
export interface SaveInfo {
  id?: string;
  /** numbers of saves that no answer came to, the newest first */
  tried: string[];
  /** the machine the page's text came from */
  from?: string;
}
const DIR = path.join(process.cwd(), "data", "note-saves");
const ID_RE = /^[a-z0-9]{10,60}$/;
const KEEP_MS = 3 * 86_400_000;
const g = globalThis as { __mcNoteSaves?: { texts: Map<string, string>; late: Set<string>; swept: number } };
const store = (g.__mcNoteSaves ??= { texts: new Map(), late: new Set(), swept: 0 });

export const thisMachine = (): string => os.hostname();

/** …as a request brings it */
export function saveInfo(body: { id?: unknown; tried?: unknown; from?: unknown }): SaveInfo {
  const ok = (x: unknown): x is string => typeof x === "string" && ID_RE.test(x);
  return { id: ok(body.id) ? body.id : undefined, tried: Array.isArray(body.tried) ? body.tried.filter(ok).slice(0, 400) : [], from: typeof body.from === "string" ? body.from.slice(0, 100) : undefined };
}

async function textOf(id: string): Promise<string | undefined> {
  const held = store.texts.get(id);
  if (held !== undefined) return held;
  return fs.readFile(path.join(DIR, `${id}.txt`), "utf8").catch(() => undefined);
}
async function arrived(id: string, text: string): Promise<void> {
  store.texts.set(id, text);
  if (store.texts.size > 60) store.texts.delete(store.texts.keys().next().value as string);
  // for after a restart; the note itself is saved, whatever becomes of this
  await fs.mkdir(DIR, { recursive: true }).catch(() => {});
  await replaceWhole(path.join(DIR, `${id}.txt`), text).catch(() => {});
  if (Date.now() - store.swept < 3_600_000) return;
  store.swept = Date.now();
  for (const f of await fs.readdir(DIR).catch(() => [] as string[])) {
    const file = path.join(DIR, f);
    const st = await fs.stat(file).catch(() => null);
    if (st && Date.now() - st.mtimeMs > KEEP_MS) await fs.unlink(file).catch(() => {});
  }
}

/**
 * One save, in the note's turn. `was`: what the page started from; without it the note becomes `mine` (an older page, another program).
 * Answers what the note says afterwards.
 */
export async function saveOnce<T>(o: {
  info?: SaveInfo;
  was?: T;
  mine: T;
  /** what the note says; asked for last, so that hardly anything can come between that and the writing */
  read: () => Promise<T>;
  merge: (was: T, mine: T, now: T, apart?: boolean) => T;
  write: (next: T) => Promise<void>;
}): Promise<T> {
  const { id, tried, from } = o.info ?? { tried: [] };
  // sent a second time, or overtaken by the page's next save, which has it all: nothing more to do
  if (id && (store.late.has(id) || (await textOf(id)) !== undefined)) return o.read();
  let was = o.was;
  // another machine's copy of the note may be older or newer than this one's: nothing in either counts as taken out
  let apart = Boolean(from && from !== thisMachine());
  for (const t of tried) {
    const text = await textOf(t);
    if (text === undefined) continue;
    [was, apart] = [JSON.parse(text) as T, false];
    break;
  }
  for (const t of tried) if (!store.texts.has(t)) store.late.add(t);
  while (store.late.size > 3000) store.late.delete(store.late.values().next().value as string);
  const now = await o.read();
  const next = was === undefined ? o.mine : o.merge(was, o.mine, now, apart);
  if (next !== now) await o.write(next);
  if (id) await arrived(id, JSON.stringify(o.mine));
  return next;
}
