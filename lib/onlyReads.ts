/**
 * Rule 311, the part that looks at the disk: a step that reads by its words (`plan`, lib/onlyReadsRules.ts) must read by what
 * stands there too. Every file and folder it names has to be there and is judged by where it really lies (a link may lead to
 * keys, a short Windows name hides the long one). What can't be found, or not within a second, is a no: the hook that asks
 * waits three (scripts/mc-hook.mjs).
 */
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { hiddenName, keptFolder, keyName, passable, plainFile, plan, type Need, type Search } from "./onlyReadsRules";

export const LOOK_MS = 1_000;
/** a folder with more in it than this is too big to be sure of */
const MOST = 20_000;
const WIN = process.platform === "win32";
const there = (p: string) => fsp.stat(p).catch(() => null);
const same = (a: string, b: string) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);

/** A path of a command as this machine's own; null for one that only Git Bash knows ("/tmp/x", "/etc/x"). */
function own(p: string): string | null {
  const home = p.replace(/^~(?=$|[\\/])/, () => os.homedir());
  if (!WIN) return home;
  const drive = home.replace(/^[\\/]([a-zA-Z])(?=$|[\\/])/, (_m, d: string) => `${d}:/`);
  return /^[\\/]/.test(drive) ? null : drive;
}

/** Where it really lies; "gone": not there; "no": on another computer, or a way that can't be followed. */
async function real(at: string, p: string): Promise<{ to: string } | "gone" | "no"> {
  const to = own(p);
  if (to === null) return "no";
  const full = path.resolve(at, to);
  if (/^[\\/]{2}/.test(full)) return "no";
  const found = await fsp.realpath(full).catch(() => null);
  return !found ? "gone" : /^[\\/]{2}/.test(found) ? "no" : { to: found };
}

/** A drive, a home folder, or what lies above one: nobody means all of that. */
function whole(p: string): boolean {
  const home = path.resolve(os.homedir());
  return path.dirname(p) === p || same(p, home) || `${home}${path.sep}`.toLowerCase().startsWith(`${p}${path.sep}`.toLowerCase());
}

/** May a search go through whatever lies in this folder? Not when a file in it holds keys by its name, a link leads out of it, or it
 *  is too big to be sure in time. */
export async function nothingKept(folder: string, how: Search, until = Date.now() + LOOK_MS): Promise<boolean> {
  const todo = [folder];
  let seen = 0;
  for (const dir of todo) {
    const list = await fsp.opendir(dir, { bufferSize: 256 }).catch(() => null);
    if (!list) return false;
    // a few at a time: one folder with a hundred thousand files made the whole server wait
    for await (const e of list) {
      if (++seen > MOST || Date.now() > until) return false;
      const at = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (keptFolder(at)) return false;
        // packages are no secrets by their names, and have no end; an address in git's settings may hold a sign-in
        if (how === "code" && /^(?:node_modules|\.git|\.next)$/.test(e.name)) continue;
        if (e.name === ".git") return false;
        todo.push(at);
      } else if (e.isSymbolicLink() ? how !== "code" : !passable(at, how)) return false;
    }
  }
  return true;
}

/** A folder the shell may stand in. `straight`: not reached through a link, after which ".." is one place for the shell and another for
 *  the program */
interface Spot {
  at: string;
  straight: boolean;
}

/** Is it a plain look from here? "gone": what it names isn't there. */
async function fits(n: Exclude<Need, { cd: string }>, s: Spot, until: number): Promise<boolean | "gone"> {
  const p = "names" in n ? n.names : "searched" in n ? n.searched : n.shows;
  const r = await place(s, p);
  if (typeof r === "string") return r === "gone" ? "gone" : false;
  const { to } = r;
  const st = await there(to);
  if (!st) return "gone";
  if ("names" in n) return !(n.deep && whole(to)) && !(st.isDirectory() ? keptFolder(to) : keyName(to));
  if ("searched" in n) return st.isDirectory() ? !whole(to) && !keptFolder(to) && !hiddenName(to) && (await nothingKept(to, "which", until)) : plainFile(to);
  // a second name for the same file: what the first one says isn't known here
  if (st.isFile()) return plainFile(to) && plainFile(p) && st.nlink === 1;
  return st.isDirectory() && n.below && !whole(to) && !keptFolder(to) && !hiddenName(to) && (await nothingKept(to, n.code ? "code" : "all", until));
}

const place = async (s: Spot, p: string) => (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(p) && !s.straight ? "no" : real(s.at, p));

async function look(needs: Need[], cwd: string, until: number): Promise<boolean> {
  const start = await fsp.realpath(cwd).catch(() => null);
  if (!start) return false;
  // the first is where it stands when every cd was done; the others where it stands when one of them wasn't, and it goes on all the
  // same ("cd x; cat a.txt"): bash can't go everywhere this server can. It has to be harmless from each of them.
  let spots: Spot[] = [{ at: start, straight: same(start, path.resolve(cwd)) }];
  for (const n of needs) {
    if (Date.now() > until) return false;
    if ("cd" in n) {
      const said = own(n.cd) ?? ".";
      const next: Spot[] = [];
      for (const [i, s] of spots.entries()) {
        const r = await place(s, n.cd);
        const to = typeof r === "string" ? null : r.to;
        if (to && (await there(to))?.isDirectory()) {
          if (keptFolder(to)) return false;
          next.push({ at: to, straight: (s.straight || path.isAbsolute(said)) && same(to, path.resolve(s.at, said)) });
        } else if (!i || r === "no") return false;
      }
      if (n.unsure) next.push(...spots);
      spots = next.filter((s, i) => next.findIndex((x) => same(x.at, s.at) && x.straight === s.straight) === i);
      if (spots.length > 6) return false;
    } else
      for (const [i, s] of spots.entries()) {
        const ok = await fits(n, s, until);
        if (!ok || (ok === "gone" && !i)) return false;
      }
  }
  return Date.now() <= until;
}

/** Does this step only look at something, here on this machine? */
export async function looksOnly(tool: string, input: unknown, cwd: string, ms = LOOK_MS): Promise<boolean> {
  const needs = plan(tool, input);
  if (!needs || !cwd) return false;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), ms)));
  return Promise.race([look(needs, cwd, Date.now() + ms).catch(() => false), late]).finally(() => clearTimeout(timer));
}
