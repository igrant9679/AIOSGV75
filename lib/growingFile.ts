import crypto from "crypto";
import fs from "fs";
import { bookmark, setBookmark, type Bookmark } from "./longFiles";

/**
 * Rule 287: a file that only grows is read on from where the last reading stopped.
 *
 * A session's transcript gets a line every few seconds while it works, and the list of sessions, the search index and the
 * session's page each read it from the start again at every look. On 30 December 2026 one of them was 968 MB: 5 to 7 seconds of
 * processor and disk for every look at the Hub, on the owner's computer, for a handful of new lines.
 *
 * `eachLine` reads lines once; `readOn` keeps what was worked out so far and only takes the new lines. A file that isn't the same
 * one any more (shorter, another file, other bytes at its start or just before the place we stopped) is read whole again.
 * Lines end at a line feed and nowhere else: Node's readline also breaks at U+2028 and U+2029, which stand unescaped inside JSON,
 * and such a message was lost.
 */
const CHUNK = 1 << 20;
const EDGE = 256;
const FEED = 10;

export interface LineOptions {
  /** the byte to start at; the rest of the line it falls in is left out */
  start?: number;
  /** only lines with one of these (plain ASCII) are handed on; all are counted */
  want?: string[];
  /** lines before this one are counted, not handed on */
  fromLine?: number;
  /** rule 341: with `fromLine`: the reader whose bookmark may save the way there */
  near?: string;
}
/** `n`: the line's number from where the reading began (0 = first); `at`: the byte it begins at. Return false when there is enough. */
type Take = (line: string, n: number, at: number) => boolean | void;

interface Scan {
  /** just after the last whole line that was taken */
  offset: number;
  lines: number;
  /** what follows the last line feed */
  rest: Buffer;
  /** `take` had enough, or there wasn't one whole line after `start` */
  over?: true;
}

const textOfLine = (b: Buffer): string => b.toString("utf8", 0, b.length && b[b.length - 1] === 13 ? b.length - 1 : b.length);
const wanted = (b: Buffer, want?: string[]): boolean => {
  if (!want) return true;
  const s = b.toString("latin1"); // three times as fast as reading it as UTF-8, and the marks are ASCII
  return want.some((w) => s.includes(w));
};

/** `cut`: `from` is somewhere in a line, so what is left of that one isn't taken. */
async function scan(fh: fs.promises.FileHandle, from: number, to: number, line0: number, take: Take, o: LineOptions, cut = false): Promise<Scan> {
  let lines = line0;
  let offset = from;
  let pos = from;
  let rest: Buffer[] = [];
  while (pos < to) {
    const buf = Buffer.allocUnsafe(Math.min(CHUNK, to - pos));
    const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
    if (!bytesRead) break;
    const chunk = buf.subarray(0, bytesRead);
    let s = 0;
    for (;;) {
      const i = chunk.indexOf(FEED, s);
      if (i < 0) break;
      const piece = chunk.subarray(s, i);
      const line = rest.length ? Buffer.concat([...rest, piece]) : piece;
      rest = [];
      s = i + 1;
      const begins = offset;
      offset = pos + s;
      if (cut) {
        cut = false;
        continue;
      }
      const n = lines++;
      if (n >= (o.fromLine ?? 0) && wanted(line, o.want) && take(textOfLine(line), n, begins) === false) return { offset, lines, rest: Buffer.alloc(0), over: true };
    }
    if (s < chunk.length) rest.push(chunk.subarray(s));
    pos += bytesRead;
  }
  return { offset, lines, rest: rest.length === 1 ? rest[0] : Buffer.concat(rest), ...(cut ? { over: true as const } : {}) };
}

/** Every line of a file as it is now, the last one also without its line feed. Throws when it can't be read. */
export async function eachLine(file: string, take: Take, o: LineOptions = {}): Promise<void> {
  const fh = await fs.promises.open(file, "r");
  try {
    const st = await fh.stat();
    const start = Math.max(0, o.start ?? 0);
    const m = o.near && o.fromLine && !start ? await markFor(fh, st, `${o.near}|${file.toLowerCase()}`) : undefined;
    const r = m && m.lines <= o.fromLine! ? await scan(fh, m.offset, st.size, m.lines, take, o) : await scan(fh, start, st.size, 0, take, o, start > 0);
    if (!r.over && r.rest.length && r.lines >= (o.fromLine ?? 0) && wanted(r.rest, o.want)) take(textOfLine(r.rest), r.lines, r.offset);
  } finally {
    await fh.close();
  }
}

/** The whole lines after `start`: the end of a file, as a list. */
export async function linesFrom(file: string, start: number, want?: string[]): Promise<string[]> {
  const out: string[] = [];
  await eachLine(file, (line) => void out.push(line), { start, want });
  return out;
}

/**
 * The lines before a reading that began at `start`, from the last one to the first: `eachLine` leaves out the line `start` falls in,
 * here it comes first. For something further back than the end of the file that was read, such as where a long turn begins. Lines that
 * ended before `downTo` are left alone. Return false when there is enough.
 */
export async function linesBack(file: string, start: number, take: (line: string) => boolean | void, o: { want?: string[]; downTo?: number } = {}): Promise<void> {
  const fh = await fs.promises.open(file, "r");
  try {
    const size = (await fh.stat()).size;
    const down = o.downTo ?? 0;
    const read = async (from: number, to: number) => {
      const buf = Buffer.allocUnsafe(to - from);
      for (let n = 0; n < buf.length; ) {
        const { bytesRead } = await fh.read(buf, n, buf.length - n, from + n);
        if (!bytesRead) return buf.subarray(0, n);
        n += bytesRead;
      }
      return buf;
    };
    const give = (line: Buffer) => !line.length || !wanted(line, o.want) || take(textOfLine(line)) !== false;
    let pos = Math.min(Math.max(0, start), size);
    // the pieces of the line whose beginning hasn't been reached yet; first what follows `start` of the line it falls in
    let rest: Buffer[] = [];
    for (let at = pos; at < size; ) {
      const buf = await read(at, Math.min(size, at + CHUNK));
      const i = buf.indexOf(FEED);
      rest.push(i < 0 ? buf : buf.subarray(0, i));
      if (i >= 0 || !buf.length) break;
      at += buf.length;
    }
    while (pos > 0) {
      const from = Math.max(0, pos - CHUNK);
      const buf = await read(from, pos);
      let end = buf.length;
      for (;;) {
        const i = end > 0 ? buf.lastIndexOf(FEED, end - 1) : -1;
        if (i < 0) break;
        const line = rest.length ? Buffer.concat([buf.subarray(i + 1, end), ...rest]) : buf.subarray(i + 1, end);
        rest = [];
        if (!give(line)) return;
        end = i;
        if (from + i < down) return;
      }
      if (end) rest.unshift(buf.subarray(0, end));
      pos = from;
    }
    if (rest.length) give(Buffer.concat(rest));
  } finally {
    await fh.close();
  }
}

export interface Reader<S, R> {
  /** what is worked out, with the file: one of each is kept */
  name: string;
  file: string;
  want?: string[];
  fresh: () => S;
  take: (state: S, line: string, n: number, at: number) => void;
  /** when its last line was written: Windows may leave the time of a file as it was while a program has it open (rule 361) */
  lastAt?: (state: S) => number;
  /** nothing further in the file can change the state: it isn't read on */
  enough?: (state: S) => boolean;
  /** what the caller gets. It must not hand out the state itself, or parts of it that change later. */
  done: (state: S) => R;
  /**
   * Rule 341, for a state that only needs the end of a long file: where that end begins, and the state to go on with from there.
   * Going on from it must give what reading the whole file gives.
   */
  end?: { begins: (state: S) => Place | undefined; from: (p: Place) => S; /** bytes; below it a file is quickly read */ long?: number };
}
/** A line of a file: the byte it begins at, its number, and how many entries came before it. */
export type Place = Pick<Bookmark, "offset" | "lines" | "before">;
/** a shorter way than this isn't worth a bookmark; neither is moving one by less than half of it */
const LONG = 32 << 20;

interface Kept {
  ino: number;
  offset: number;
  lines: number;
  head: string;
  tail: string;
  state: unknown;
  at: number;
}
const G = ((globalThis as unknown as { __mcGrowing?: { kept: Map<string, Kept>; going: Map<string, Promise<unknown>>; rest: Map<string, number> } }).__mcGrowing ??= { kept: new Map(), going: new Map(), rest: new Map() });
/** a state costs memory, so only for files at work and only a few */
const AT_WORK_MS = 6 * 60 * 60_000;
const IDLE_MS = 60 * 60_000;
const MOST = 30;

/**
 * How long a file is left alone after an opening that took `ms`. A virus scanner reads a changed file whole before it lets
 * anyone open it: half a second for 970 MB, and the scanner's own processor time, at every look.
 */
export const restAfter = (ms: number): number => (ms < 100 ? 0 : Math.min(15_000, ms * 10));
/** Opened a moment ago, and that was slow: whoever can do with what is known already doesn't open it again yet. */
export const rests = (file: string): boolean => Date.now() < (G.rest.get(file.toLowerCase()) ?? 0);

async function bytesAt(fh: fs.promises.FileHandle, from: number, to: number): Promise<string> {
  const b = Buffer.alloc(Math.max(0, to - from));
  const { bytesRead } = b.length ? await fh.read(b, 0, b.length, from) : { bytesRead: 0 };
  return b.toString("latin1", 0, bytesRead);
}
const edges = async (fh: fs.promises.FileHandle, offset: number) => ({ head: await bytesAt(fh, 0, Math.min(EDGE, offset)), tail: await bytesAt(fh, Math.max(0, offset - EDGE), offset) });

/** Bytes of a transcript never leave it: on disk stands what they come to. */
const mark = (s: string) => crypto.createHash("sha256").update(s, "latin1").digest("hex").slice(0, 24);

/** The bookmark of this file, when it is still the same file up to there. */
async function markFor(fh: fs.promises.FileHandle, st: fs.Stats, key: string): Promise<Bookmark | undefined> {
  const m = await bookmark(key);
  if (!m || m.ino !== st.ino || st.size < m.offset) return undefined;
  const now = await edges(fh, m.offset);
  return mark(now.head) === m.head && mark(now.tail) === m.tail ? m : undefined;
}

async function moveMark(fh: fs.promises.FileHandle, ino: number, key: string, p: Place | undefined, long: number): Promise<void> {
  if (!p || p.offset < long) return;
  const had = await bookmark(key);
  if (had && had.ino === ino && p.offset >= had.offset && p.offset - had.offset < long / 2) return;
  const e = await edges(fh, p.offset);
  void setBookmark(key, { offset: p.offset, lines: p.lines, before: p.before, ino, head: mark(e.head), tail: mark(e.tail), at: Date.now() });
}

const whole = (rest: Buffer): boolean => {
  if (rest.length < 2 || rest[rest.length - 1] !== 125 /* } */) return false;
  try {
    JSON.parse(rest.toString("utf8"));
    return true;
  } catch {
    return false; // still being written
  }
};

async function look<S, R>(key: string, r: Reader<S, R>): Promise<R> {
  const t0 = performance.now();
  const fh = await fs.promises.open(r.file, "r");
  const rest = restAfter(performance.now() - t0);
  if (rest) G.rest.set(r.file.toLowerCase(), Date.now() + rest);
  else if (!rests(r.file)) G.rest.delete(r.file.toLowerCase());
  try {
    const st = await fh.stat();
    let k = G.kept.get(key);
    G.kept.delete(key); // a reading that fails half-way leaves nothing behind
    if (k && (k.ino !== st.ino || st.size < k.offset)) k = undefined;
    if (k) {
      const now = await edges(fh, k.offset);
      if (now.head !== k.head || now.tail !== k.tail) k = undefined;
    }
    const m = k || !r.end ? undefined : await markFor(fh, st, key);
    const at = k ?? (m ? { ino: st.ino, offset: m.offset, lines: m.lines, head: "", tail: "", state: r.end!.from(m), at: 0 } : { ino: st.ino, offset: 0, lines: 0, head: "", tail: "", state: r.fresh(), at: 0 });
    const state = at.state as S;
    let tail = true;
    if (at.offset < st.size && !r.enough?.(state)) {
      const s = await scan(fh, at.offset, st.size, at.lines, (line, n, begins) => r.take(state, line, n, begins), { want: r.want });
      if (s.rest.length && whole(s.rest)) {
        // its last line has no line feed: taken now, but the next reading can't start in the middle of it
        if (wanted(s.rest, r.want)) r.take(state, textOfLine(s.rest), s.lines, s.offset);
        tail = false;
      }
      if (r.end) await moveMark(fh, st.ino, key, r.end.begins(state), r.end.long ?? LONG);
      if (tail) Object.assign(at, { offset: s.offset, lines: s.lines, ...(await edges(fh, s.offset)) });
    }
    if (tail && Date.now() - Math.max(st.mtimeMs, r.lastAt?.(state) ?? 0) < AT_WORK_MS) {
      at.at = Date.now();
      G.kept.set(key, at);
      for (const [x, v] of G.kept) if (Date.now() - v.at > IDLE_MS || G.kept.size > MOST) G.kept.delete(x); // the oldest come first
    }
    return r.done(state);
  } finally {
    await fh.close();
  }
}

/** What `r` works out of the file as it is now. Two callers at once: the second goes on from the first. */
export async function readOn<S, R>(r: Reader<S, R>): Promise<R> {
  const key = `${r.name}|${r.file.toLowerCase()}`;
  const before = G.going.get(key);
  const mine = (async () => {
    await before?.catch(() => {});
    return look(key, r);
  })();
  G.going.set(key, mine);
  try {
    return await mine;
  } finally {
    if (G.going.get(key) === mine) G.going.delete(key);
  }
}
