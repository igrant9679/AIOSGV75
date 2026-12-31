import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Apart } from "./noteMergeRules";
import { replaceWhole } from "./safeWrite";

/**
 * Rule 319: which saves of a note arrived. A page whose answer never came asks with its next save (`tried`): the one that did arrive is what
 * its new text was made from. Each text is kept a few days under its number in data/note-saves (this machine only, never the vault), and
 * then its number alone: a browser that was closed too early comes back with the same words for 60 days (lib/keptNotes.ts), and by then
 * they may have been changed or taken out by somebody else.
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
/** the numbers whose text isn't kept any more, one on a line */
const OLD = path.join(DIR, "old.txt");
const OLD_MS = 65 * 86_400_000;
/** a number begins with the moment it was made (`newId`, lib/keptNotes.ts) */
const madeAt = (id: string): number => parseInt(id.slice(0, 8), 36) || 0;
const g = globalThis as { __mcNoteSaves?: { texts: Map<string, string>; late: Set<string>; swept: number; old?: Promise<Set<string>> } };
const store: NonNullable<typeof g.__mcNoteSaves> = (g.__mcNoteSaves ??= { texts: new Map(), late: new Set(), swept: 0 });

export const thisMachine = (): string => os.hostname();

/** …as a request brings it */
export function saveInfo(body: { id?: unknown; tried?: unknown; from?: unknown }): SaveInfo {
  const ok = (x: unknown): x is string => typeof x === "string" && ID_RE.test(x);
  return { id: ok(body.id) ? body.id : undefined, tried: Array.isArray(body.tried) ? body.tried.filter(ok).slice(0, 400) : [], from: typeof body.from === "string" ? body.from.slice(0, 100) : undefined };
}

const oldOnes = (): Promise<Set<string>> =>
  (store.old ??= fs.readFile(OLD, "utf8").then(
    (t) => new Set(t.split("\n").filter((id) => ID_RE.test(id))),
    (e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") store.old = undefined; // busy: asked again next time
      return new Set<string>();
    },
  ));
/** The text a save came with; null when it arrived too long ago for that; undefined when it never did. */
async function textOf(id: string): Promise<string | null | undefined> {
  const held = store.texts.get(id);
  if (held !== undefined) return held;
  const text = await fs.readFile(path.join(DIR, `${id}.txt`), "utf8").catch(() => undefined);
  return text ?? ((await oldOnes()).has(id) ? null : undefined);
}
async function sweep(): Promise<void> {
  const gone: string[] = [];
  for (const f of await fs.readdir(DIR).catch(() => [] as string[])) {
    const st = ID_RE.test(f.slice(0, -4)) ? await fs.stat(path.join(DIR, f)).catch(() => null) : null;
    if (st && Date.now() - st.mtimeMs > KEEP_MS) gone.push(f.slice(0, -4));
  }
  if (!gone.length) return;
  const old = await oldOnes();
  // its number is written down before its text goes
  const noted = await fs.appendFile(OLD, gone.map((id) => `${id}\n`).join("")).then(() => true, () => false);
  if (!noted) return;
  for (const id of gone) {
    old.add(id);
    store.texts.delete(id);
    await fs.unlink(path.join(DIR, `${id}.txt`)).catch(() => {});
  }
  if (!store.old) return; // it couldn't be read just now: nothing is left out of it then
  const stay = [...old].filter((id) => Date.now() - madeAt(id) < OLD_MS);
  if (old.size - stay.length < 500) return;
  await replaceWhole(OLD, stay.map((id) => `${id}\n`).join("")).catch(() => {});
  store.old = Promise.resolve(new Set(stay));
}
async function arrived(id: string, text: string): Promise<void> {
  store.texts.set(id, text);
  if (store.texts.size > 60) store.texts.delete(store.texts.keys().next().value as string);
  // for after a restart; the note itself is saved, whatever becomes of this
  await fs.mkdir(DIR, { recursive: true }).catch(() => {});
  await replaceWhole(path.join(DIR, `${id}.txt`), text).catch(() => {});
  if (Date.now() - store.swept < 3_600_000) return;
  store.swept = Date.now();
  await sweep();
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
  merge: (was: T, mine: T, now: T, apart?: Apart) => T;
  write: (next: T) => Promise<void>;
}): Promise<T> {
  const { id, tried, from } = o.info ?? { tried: [] };
  // sent a second time, or overtaken by the page's next save, which has it all: nothing more to do
  if (id && (store.late.has(id) || (await textOf(id)) !== undefined)) return o.read();
  let was = o.was;
  // another machine's copy of the note may be older or newer than this one's: nothing in either counts as taken out
  let apart: Apart = Boolean(from && from !== thisMachine());
  for (const t of tried) {
    const text = await textOf(t);
    if (text === undefined) continue;
    // too long ago to say what it said: what the page began with, then, and a line that goes on from one there is that same line
    if (text === null) apart ||= "typedOn";
    else [was, apart] = [JSON.parse(text) as T, false];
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
