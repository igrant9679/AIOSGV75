import path from "path";
import { readStored, replaceFile } from "./safeWrite";

/**
 * Rule 341: bookmarks in long files. What was worked out of a session's transcript is forgotten after an hour and at every
 * update, and the next one to open that session waited for the whole file: 5.6 seconds for 1.4 GB (2027-01-01), to show its last
 * few hundred steps. A bookmark says where the part that is shown begins. It is a few numbers, no words of anybody, on this
 * machine only, and it is only used while the file is still the same one (`edges` in lib/growingFile.ts). Lost or damaged: the
 * file is read whole once more.
 */
export interface Bookmark {
  /** where in the file: the byte a line begins at, and that line's number */
  offset: number;
  lines: number;
  /** how many entries came before it */
  before: number;
  ino: number;
  /** a fingerprint of the file's first bytes, and of those before `offset` */
  head: string;
  tail: string;
  at: number;
}
const FILE = () => path.join(process.cwd(), "data", "long-files.json");
const MOST = 60;
interface Store {
  marks: Map<string, Bookmark>;
  read?: Promise<void>;
  save?: Promise<void>;
}
const G = globalThis as unknown as { __mcLongFiles?: Store };
const store = (): Store => (G.__mcLongFiles ??= { marks: new Map<string, Bookmark>() });
const sound = (m: unknown): m is Bookmark => {
  const b = m as Bookmark;
  return !!b && [b.offset, b.lines, b.before, b.ino, b.at].every((n) => Number.isFinite(n) && n >= 0) && typeof b.head === "string" && typeof b.tail === "string";
};

export async function bookmark(key: string): Promise<Bookmark | undefined> {
  const s = store();
  await (s.read ??= readStored(FILE())
    .then((j) => {
      for (const [k, m] of Object.entries((j as { marks?: Record<string, unknown> })?.marks ?? {})) if (sound(m) && !s.marks.has(k)) s.marks.set(k, m);
    })
    .catch(() => {})); // none yet, or not readable now: what it saves is time, so nobody waits for it
  return s.marks.get(key);
}

/** Kept in memory at once and on disk a moment later; the ones nobody made anew for the longest time go first. */
export async function setBookmark(key: string, m: Bookmark): Promise<void> {
  await bookmark(key); // what the disk has, or saving this one would drop the others
  const s = store();
  s.marks.delete(key);
  s.marks.set(key, m);
  for (const k of s.marks.keys()) if (s.marks.size > MOST) s.marks.delete(k);
  s.save = (s.save ?? Promise.resolve()).then(() => replaceFile(FILE(), JSON.stringify({ marks: Object.fromEntries(s.marks) })).catch(() => {}));
  return s.save;
}
