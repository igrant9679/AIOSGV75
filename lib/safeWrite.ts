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
const unread = new Map<string, number>();
const UNREAD_MS = 10_000;
const keyOf = (file: string) => path.resolve(file).toLowerCase();

function refuseUnread(file: string): void {
  const at = unread.get(keyOf(file));
  if (at === undefined || Date.now() - at > UNREAD_MS) return;
  throw notNow(file);
}
/**
 * For whoever changes a list after reading it: stops here when that reading failed. Otherwise a change looks its item up in an
 * empty list ("That task isn't in the list any more"), or starts something it can't write down.
 */
export const mustRead = refuseUnread;
const notNow = (file: string, why = "couldn't be read just now, so nothing was changed") => Object.assign(new Error(`${path.basename(file)} ${why}. Try again in a moment.`), { status: 503 });
/** whatever is in it, like JSON.parse says it */
type Parsed = ReturnType<typeof JSON.parse>;
const missing = (file: string) => Object.assign(new Error(`${path.basename(file)} is damaged: put aside`), { code: "ENOENT" });

/**
 * Damaged for good? In this app's own folder: untouched for a minute (`brokenForGood`). A file in the vault arrives through
 * OneDrive with its OLD time, so a half-arrived one looks untouched too: it must have been the same broken file for ten minutes,
 * because putting it aside takes it from every machine.
 */
const brokenSince = new Map<string, { mtime: number; at: number }>();
const OWN = path.join(process.cwd(), "data").toLowerCase() + path.sep;
const SHARED_BROKEN_MS = 10 * 60_000;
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
    unread.set(keyOf(file), Date.now()); // held by something: next time
    return e as Error;
  }
  console.warn(`[mission-control] ${path.basename(file)} was damaged; kept as ${path.basename(aside)} and started again`);
  unread.delete(keyOf(file));
  brokenSince.delete(keyOf(file));
  return missing(file);
}

/**
 * What a stored JSON file holds. Throws ENOENT when there is none; a busy one is tried again for about two seconds, and then the
 * read fails AND the next save of that file is refused (`unread`). One that is no JSON although nobody has touched it for a
 * minute is damaged: it is kept beside it (".broken-…") and counts as none, or everything about it would fail for good.
 * Callers keep their `catch { return [] }`: nothing on the page beats an error, only a save must not be built on it.
 */
export async function readStored(file: string, tries = 5): Promise<Parsed> {
  const stamps: number[] = [];
  let broken = true;
  for (let i = 0; ; i++) {
    try {
      const v: unknown = JSON.parse(await fsp.readFile(file, "utf8"));
      unread.delete(keyOf(file));
      return v;
    } catch (e) {
      if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") {
        unread.delete(keyOf(file));
        throw e;
      }
      if (!(e instanceof SyntaxError)) broken = false;
      stamps.push((await fsp.stat(file).catch(() => null))?.mtimeMs ?? -1);
      if (i >= tries - 1) {
        if (broken && damaged(file, stamps)) throw putAside(file);
        unread.set(keyOf(file), Date.now());
        throw e;
      }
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

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** The same for the readers that can't wait: a third of a second at most, so nothing stands still. */
export function readStoredSync(file: string, tries = 4): Parsed {
  const stamps: number[] = [];
  let broken = true;
  for (let i = 0; ; i++) {
    try {
      const v: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
      unread.delete(keyOf(file));
      return v;
    } catch (e) {
      if (codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR") {
        unread.delete(keyOf(file));
        throw e;
      }
      if (!(e instanceof SyntaxError)) broken = false;
      stamps.push(fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? -1);
      if (i >= tries - 1) {
        if (broken && damaged(file, stamps)) throw putAside(file);
        unread.set(keyOf(file), Date.now());
        throw e;
      }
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
    refuseUnread(file);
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

/** Replace a file whole: a temporary copy, renamed over it (`renameOver`). Every save goes through this (or the one below). */
export async function replaceFile(file: string, content: string, tries = 8): Promise<void> {
  refuseUnread(file);
  const tmp = tempFor(file);
  await fsp.writeFile(tmp, content, "utf8");
  await renameOver(tmp, file, tries);
}

/** The same for code that can't wait: half a second at most, then written in place. Its folder is made when it isn't there. */
export function replaceFileSync(file: string, content: string, tries = 4): void {
  refuseUnread(file);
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
export async function sweepTemps(dir = path.join(process.cwd(), "data"), now = Date.now()): Promise<number> {
  let gone = 0;
  for (const n of await fsp.readdir(dir).catch(() => [] as string[])) {
    if (!/\.\d+\.\d{13}(\.[a-z0-9]{1,5})?\.tmp$/.test(n)) continue;
    const file = path.join(dir, n);
    const s = await fsp.lstat(file).catch(() => null);
    if (s?.isFile() && now - s.mtimeMs > 24 * 3_600_000) await fsp.unlink(file).then(() => gone++, () => {});
  }
  return gone;
}
