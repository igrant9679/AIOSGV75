import fs, { promises as fsp } from "fs";
import path from "path";
import { brokenForGood } from "./jobListRules";

const RETRY = new Set(["EPERM", "EBUSY", "EACCES"]);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? "";

/**
 * Rule 285: files whose last read failed although they are there (busy, or caught half-written). Whoever reads a list, changes it
 * and writes it back would write back only the change: so a save within a few seconds of such a read is refused instead.
 */
const unread = new Map<string, { at: number; /** its modified time then */ stamp?: number; /** somebody has read it since */ ok?: true }>();
const UNREAD_MS = 60_000; // what was read may be worked on for a while before it is saved; reading it again ends this at once
const keyOf = (file: string) => path.resolve(file).toLowerCase();
const missed = (file: string, stamp?: number) => void unread.set(keyOf(file), { at: Date.now(), stamp });
const wasRead = (file: string) => {
  const m = unread.get(keyOf(file));
  if (m) m.ok = true;
};

/**
 * That somebody has read it since doesn't say what THIS save was made from: a page reads the same list while whoever met the busy
 * file still holds an empty one. So within that minute a save that would drop more than half of the file is refused as well.
 */
function refuseUnread(file: string, /** bytes to be written */ size?: number): void {
  const m = unread.get(keyOf(file));
  if (!m || Date.now() - m.at > UNREAD_MS) return;
  if (m.ok && (size === undefined || size * 2 >= (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0))) return;
  throw notNow(file);
}
/**
 * For whoever changes a list after reading it: stops here when that reading failed. Otherwise a change looks its item up in an
 * empty list ("That task isn't in the list any more"), or starts something it can't write down.
 */
export const mustRead = (file: string): void => refuseUnread(file);
const notNow = (file: string, why = "couldn't be read just now, so nothing was changed") => Object.assign(new Error(`${path.basename(file)} ${why}. Try again in a moment.`), { status: 503 });
/** whatever is in it, like JSON.parse says it */
type Parsed = ReturnType<typeof JSON.parse>;
/** PowerShell 5.1 begins a file with a mark that JSON.parse refuses: a good file would count as damaged */
const parsed = (text: string): Parsed => JSON.parse(text.replace(/^\uFEFF/, ""));
const missing = (file: string) => Object.assign(new Error(`${path.basename(file)} is damaged: put aside`), { code: "ENOENT" });

/**
 * Damaged for good? In this app's own folder: untouched for a minute (`brokenForGood`). A file in the vault arrives through
 * OneDrive with its OLD time, so a half-arrived one looks untouched too: it must have been the same broken file for ten minutes,
 * because putting it aside takes it from every machine.
 * Only OUR files are put aside. One of another program (Claude's own settings, a build's stamp) stays where it is, whatever is in it.
 */
const brokenSince = new Map<string, { mtime: number; at: number }>();
const OWN = path.join(process.cwd(), "data").toLowerCase() + path.sep;
const SHARED = `${path.sep}Agentic OS${path.sep}`.toLowerCase();
const SHARED_BROKEN_MS = 10 * 60_000;
const ours = (file: string) => keyOf(file).startsWith(OWN) || keyOf(file).includes(SHARED);
function damaged(file: string, stamps: number[], now = Date.now()): boolean {
  if (!brokenForGood(stamps, now)) return false;
  const k = keyOf(file);
  if (k.startsWith(OWN)) return true;
  const was = brokenSince.get(k);
  if (was?.mtime !== stamps[0]) brokenSince.set(k, { mtime: stamps[0], at: now });
  return was?.mtime === stamps[0] && now - was.at > SHARED_BROKEN_MS;
}

function putAside(file: string): Error {
  const aside = file.replace(/(\.[^.\\/]*)?$/, (ext) => `.broken-${Date.now()}${ext}`);
  try {
    fs.renameSync(file, aside);
  } catch (e) {
    missed(file, brokenSince.get(keyOf(file))?.mtime); // held by something: next time
    return e as Error;
  }
  console.warn(`[mission-control] ${path.basename(file)} was damaged; kept as ${path.basename(aside)} and started again`);
  unread.delete(keyOf(file));
  brokenSince.delete(keyOf(file));
  return missing(file);
}

/** What a reader that gives up throws: the file is put aside when it is damaged for good and ours; otherwise the next save of it waits. */
function givenUp(file: string, e: unknown, broken: boolean, stamps: number[], stay: boolean): unknown {
  if (broken && damaged(file, stamps)) {
    if (ours(file) && !stay) return putAside(file);
    unread.delete(keyOf(file)); // not busy, and nothing in it to lose: a new save may take its place
    return e;
  }
  missed(file, stamps[stamps.length - 1]);
  return e;
}

/**
 * What a stored JSON file holds. Throws ENOENT when there is none; a busy one is tried again for about two seconds, and then the
 * read fails AND the next save of that file is refused (`unread`). One that is no JSON although nobody has touched it for a
 * minute is damaged: it is kept beside it (".broken-…") and counts as none, or everything about it would fail for good.
 * Callers keep their `catch { return [] }`: nothing on the page beats an error, only a save must not be built on it.
 */
export async function readStored(file: string, tries = 5, /** a damaged one stays where it is (`readSwitch`) */ stay = false): Promise<Parsed> {
  const stamps: number[] = [];
  let broken = true;
  for (let i = 0; ; i++) {
    try {
      const v: unknown = parsed(await fsp.readFile(file, "utf8"));
      wasRead(file);
      return v;
    } catch (e) {
      if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") {
        unread.delete(keyOf(file));
        throw e;
      }
      if (!(e instanceof SyntaxError)) broken = false;
      stamps.push((await fsp.stat(file).catch(() => null))?.mtimeMs ?? -1);
      if (i >= tries - 1) throw givenUp(file, e, broken, stamps, stay);
      await wait(150 * (i + 1));
    }
  }
}

/** For a change that looks something up first: undefined when there is no such file; unreadable is told ("try again"), never taken for "not found". */
export async function readToChange(file: string): Promise<Parsed | undefined> {
  try {
    return await readStored(file);
  } catch (e) {
    if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") return undefined;
    throw notNow(file);
  }
}

/**
 * The same for a note or any other text that is changed and written back whole: null when there is none. Busy (Obsidian, OneDrive,
 * a virus scan): tried again for about two seconds, then told, never taken for empty; the next save of it waits as well.
 */
export async function readText(file: string, tries = 5): Promise<string | null> {
  for (let i = 0; ; i++) {
    try {
      const text = await fsp.readFile(file, "utf8");
      wasRead(file);
      return text;
    } catch (e) {
      if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") {
        unread.delete(keyOf(file));
        return null;
      }
      if (i >= tries - 1) {
        missed(file);
        throw notNow(file);
      }
      await wait(150 * (i + 1));
    }
  }
}

/**
 * For a file that holds something BACK (off, view only, no commands, paused): the usual "can't be read = the defaults" would open
 * what the owner closed. Busy: what it said last. Damaged: that too, and it is written back; it is never put aside, because no file
 * means the defaults. No such file: undefined, the defaults are right. Never read yet: it throws, and the caller takes the strictest.
 */
const said = ((globalThis as { __mcSaid?: Map<string, string> }).__mcSaid ??= new Map<string, string>());
function saidLast(file: string, e: unknown): Parsed | undefined {
  if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") {
    said.delete(keyOf(file));
    return undefined;
  }
  const last = said.get(keyOf(file));
  if (last === undefined) throw e;
  if (e instanceof SyntaxError && !unread.has(keyOf(file))) {
    try {
      replaceFileSync(file, last);
    } catch {
      /* held by something: next time */
    }
  }
  return JSON.parse(last);
}
const keepSaid = (file: string, v: Parsed): Parsed => (said.set(keyOf(file), JSON.stringify(v)), v);
export async function readSwitch(file: string): Promise<Parsed | undefined> {
  try {
    return keepSaid(file, await readStored(file, 5, true));
  } catch (e) {
    return saidLast(file, e);
  }
}
export function readSwitchSync(file: string): Parsed | undefined {
  try {
    return keepSaid(file, readStoredSync(file, 4, true));
  } catch (e) {
    return saidLast(file, e);
  }
}

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/**
 * The same for the readers that can't wait: a third of a second at most, so nothing stands still. One that failed a moment ago is
 * tried once: a page that asks for the same busy file ten times must not stand still ten times.
 */
export function readStoredSync(file: string, tries = 4, stay = false): Parsed {
  const stamps: number[] = [];
  const m = unread.get(keyOf(file));
  if (m && !m.ok && Date.now() - m.at < 2_000) {
    tries = 1;
    if (m.stamp !== undefined) stamps.push(m.stamp); // or one that is asked for all the time would never count as damaged
  }
  let broken = true;
  for (let i = 0; ; i++) {
    try {
      const v: unknown = parsed(fs.readFileSync(file, "utf8"));
      wasRead(file);
      return v;
    } catch (e) {
      if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") {
        unread.delete(keyOf(file));
        throw e;
      }
      if (!(e instanceof SyntaxError)) broken = false;
      stamps.push(fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1);
      if (i >= tries - 1) throw givenUp(file, e, broken, stamps, stay);
      pause(50 * (i + 1));
    }
  }
}

/**
 * Put a finished temporary copy in a file's place. On Windows the rename is refused (EPERM / EBUSY / EACCES) for a moment while
 * anything else has the file open: a virus scan of the file just written, a backup copying it, OneDrive (rule 24). So retry
 * with a growing wait, and as a last resort write the file in place. Still held then (about four seconds): the change is refused
 * in plain words (503). Other errors (disk full, missing folder) are told as they are, and the temporary copy never stays behind.
 */
export async function renameOver(tmp: string, file: string, tries = 8): Promise<void> {
  try {
    refuseUnread(file, (await fsp.stat(tmp)).size);
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        return await fsp.rename(tmp, file);
      } catch (e) {
        if (!RETRY.has(codeOf(e))) throw e;
        await wait(100 * (attempt + 1));
      }
    }
    const text = await fsp.readFile(tmp);
    await fsp.writeFile(file, text).catch((e) => {
      throw RETRY.has(codeOf(e)) ? Object.assign(notNow(file, "is held open by another program, so this change wasn't saved"), { code: codeOf(e) }) : e;
    });
  } finally {
    await fsp.unlink(tmp).catch(() => {});
  }
}

/** A name of its own for every copy: two parts of one server (rule 1) share the process number, and took each other's copy away. */
const tempFor = (file: string) => `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;

/**
 * Replace a file whole: a temporary copy, renamed over it (`renameOver`). Every save goes through this (or the one below). Its
 * folder is made when it isn't there; `mode` for one that only its owner may read.
 */
export async function replaceFile(file: string, content: string | Uint8Array, tries = 8, mode?: number): Promise<void> {
  refuseUnread(file, Buffer.byteLength(content));
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = tempFor(file);
  try {
    await fsp.writeFile(tmp, content, { encoding: "utf8", ...(mode === undefined ? {} : { mode }) });
  } catch (e) {
    await fsp.unlink(tmp).catch(() => {}); // a full disk: half a copy, and another one at every try
    throw e;
  }
  await renameOver(tmp, file, tries);
}

/** For what is written whole and never from what was read (a pause, a switch): a look that failed a moment ago doesn't stand in its way. */
export async function replaceWhole(file: string, content: string): Promise<void> {
  unread.delete(keyOf(file));
  await replaceFile(file, content);
}

/**
 * A log made shorter, from what was read of it (`was`): only when nothing was written to it since, and nobody has it open.
 * Otherwise it is left for another time: a line written meanwhile would be gone.
 */
export async function shortenLog(file: string, was: string, content: string): Promise<boolean> {
  const tmp = tempFor(file);
  try {
    await fsp.writeFile(tmp, content, "utf8");
    if ((await fsp.stat(file)).size !== Buffer.byteLength(was)) return false;
    await fsp.rename(tmp, file);
    return true;
  } catch {
    return false;
  } finally {
    await fsp.unlink(tmp).catch(() => {});
  }
}

/**
 * The same for code that can't wait: half a second at most, then written in place. The server stands still for that long, so one
 * that is written every few seconds, whole each time, asks for fewer `tries`.
 */
export function replaceFileSync(file: string, content: string, tries = 4): void {
  refuseUnread(file, Buffer.byteLength(content));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tempFor(file);
  try {
    fs.writeFileSync(tmp, content, "utf8");
    for (let i = 0; i < tries; i++) {
      try {
        return fs.renameSync(tmp, file);
      } catch (e) {
        if (!RETRY.has(codeOf(e))) throw e;
        pause(50 * (i + 1));
      }
    }
    fs.writeFileSync(file, content, "utf8");
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Copies that a server stopped in the middle of a save left behind: ours by their name (process, time), a day old. How many went. */
export async function sweepTemps(dir = path.join(process.cwd(), "data"), now = Date.now(), /** its folders too, one level */ below = false): Promise<number> {
  let gone = 0;
  for (const d of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[])) {
    const file = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (below) gone += await sweepTemps(file, now);
      continue;
    }
    if (!d.isFile() || !/\.\d+\.\d{13}(\.[a-z0-9]{1,5})?\.tmp$/.test(d.name)) continue;
    const s = await fsp.lstat(file).catch(() => null);
    if (s?.isFile() && now - s.mtimeMs > 24 * 3_600_000) await fsp.unlink(file).then(() => gone++, () => {});
  }
  return gone;
}
/** Everywhere this app saves: its own folder (where a copy of .env.local would lie, keys and all), data/, and in the vault `Agentic OS/` (`shared`) and its Cluster folder. */
export async function sweepAll(shared?: string, app = process.cwd()): Promise<number> {
  let gone = (await sweepTemps(app)) + (await sweepTemps(path.join(app, "data"), Date.now(), true));
  if (shared) for (const d of [shared, path.join(shared, "Cluster")]) gone += await sweepTemps(d, Date.now(), true);
  return gone;
}
