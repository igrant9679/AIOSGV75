/**
 * Rule 311, the part that looks at the disk: a step that reads by its words (`plan`, lib/onlyReadsRules.ts) must read by what
 * stands there too. Every file and folder it names has to be there and is judged by where it really lies (a link may lead to
 * keys, a short Windows name hides the long one); git runs programs that a project's own settings name, so its folder has to
 * be a project like any other. What can't be found, or not within a second, is a no: the hook that asks waits three
 * (scripts/mc-hook.mjs).
 */
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { hiddenName, keptFolder, keyName, passable, plainFile, plan, type Need } from "./onlyReadsRules";
import { runQuiet } from "./runQuiet";

export const LOOK_MS = 1_000;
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

/** Where it really lies, or null: not there, on another computer, or a way that leads up out of a link. */
async function real(at: string, p: string): Promise<string | null> {
  const to = own(p);
  if (to === null) return null;
  const full = path.resolve(at, to);
  if (/^[\\/]{2}/.test(full)) return null;
  const found = await fsp.realpath(full).catch(() => null);
  return found && !/^[\\/]{2}/.test(found) ? found : null;
}

/** A drive, a home folder, or what lies above one: nobody means all of that. */
function whole(p: string): boolean {
  const home = path.resolve(os.homedir());
  return path.dirname(p) === p || same(p, home) || `${home}${path.sep}`.toLowerCase().startsWith(`${p}${path.sep}`.toLowerCase());
}

/** Would git, started in `dir`, open a project's own .git? Looked for as git does: from the folder upwards. */
export async function plainRepo(dir: string): Promise<boolean> {
  const store = async (p: string) => Boolean((await there(path.join(p, "HEAD")))?.isFile() && (await there(path.join(p, "objects")))?.isDirectory());
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const git = path.join(at, ".git");
    const s = await fsp.lstat(git).catch(() => null);
    if (s?.isDirectory()) return store(git); // an empty one is none, and git would go on looking
    if (s?.isFile()) {
      // a work tree of another project, or a project inside one, names where its store is
      const to = /^gitdir: ([^\r\n]+?)\s*$/.exec(await fsp.readFile(git, "utf8").catch(() => ""))?.[1] ?? "";
      const m = /^(.*[\\/]\.git)[\\/](worktrees|modules)[\\/][^\r\n]+$/.exec(to);
      if (!m || /^[\\/]{2}/.test(to)) return false;
      return m[2] === "modules" ? store(path.resolve(at, to)) : Boolean(await there(path.resolve(at, to, "HEAD"))) && store(path.resolve(at, m[1]));
    }
    if (s) return false;
    if ((await there(path.join(at, "HEAD"))) && (await there(path.join(at, "objects")))) return false;
    if (path.dirname(at) === at) return false; // no project: there git compares any two folders of the disk
  }
}

/** May a search show the lines of whatever lies in this folder? `code`: it reads only plain kinds of files. Not when a file in
 *  it holds keys by its name, a link leads out of it, or it is too big to be sure in time. */
export async function nothingKept(folder: string, code: boolean, until = Date.now() + LOOK_MS): Promise<boolean> {
  const todo = [folder];
  for (const dir of todo) {
    if (Date.now() > until) return false;
    const list = await fsp.readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!list) return false;
    for (const e of list) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) {
        // packages and builds are no secrets by their names, and have no end
        if (code && /^(?:node_modules|\.git|\.next|dist|build)$/.test(e.name)) continue;
        if (!code && e.name === ".git") return false; // an address in its settings may hold a sign-in
        todo.push(at);
      } else if (e.isSymbolicLink() ? !code : !passable(at, code)) return false;
    }
  }
  return true;
}

/** Are these commits (or tags of one)? `plan` lets only names and numbers through, and the folder is an ordinary project. */
const commits = async (dir: string, revs: string[]): Promise<boolean> => (await runQuiet("git", ["-C", dir, "rev-parse", "--quiet", ...revs.map((r) => `${r}^{commit}`), "--"], { timeoutMs: LOOK_MS })).code === 0;

async function look(needs: Need[], cwd: string, until: number): Promise<boolean> {
  const start = await fsp.realpath(cwd).catch(() => null);
  if (!start) return false;
  let at = start;
  // from a folder that was reached through a link, ".." is one place for the shell and another for the program
  let straight = same(start, path.resolve(cwd));
  let project = start;
  const place = async (p: string) => (/^\.\.(?:[\\/]|$)/.test(p) && !straight ? null : real(at, p));
  for (const n of needs) {
    if (Date.now() > until) return false;
    if ("cd" in n) {
      const to = await place(n.cd);
      if (!to || !(await there(to))?.isDirectory() || keptFolder(to)) return false;
      straight = same(to, path.resolve(at, own(n.cd) ?? "."));
      at = to;
    } else if ("names" in n) {
      const to = await place(n.names);
      if (!to || (n.deep && whole(to)) || (n.searched && hiddenName(to))) return false;
      if ((await there(to))?.isDirectory() ? keptFolder(to) : keyName(to)) return false;
    } else if ("shows" in n) {
      const to = await place(n.shows);
      const s = to && (await there(to));
      if (!to || !s) return false;
      if (s.isFile()) {
        if (!plainFile(to) || !plainFile(n.shows)) return false;
      } else if (!s.isDirectory() || !n.below || whole(to) || keptFolder(to) || hiddenName(to) || !(await nothingKept(to, n.code, until))) return false;
    } else if ("project" in n) {
      let dir: string | null = at;
      for (const p of n.project) dir = dir && (await place(p));
      if (!dir || keptFolder(dir) || !(await plainRepo(dir))) return false;
      project = dir;
    } else if ("older" in n) {
      if ((await there(path.resolve(project, n.older)))?.isDirectory()) return false;
    } else if (!(await commits(project, n.commits))) return false;
  }
  return true;
}

/** Does this step only look at something, here on this machine? */
export async function looksOnly(tool: string, input: Record<string, unknown>, cwd: string, ms = LOOK_MS): Promise<boolean> {
  const needs = plan(tool, input);
  if (!needs || !cwd) return false;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), ms)));
  return Promise.race([look(needs, cwd, Date.now() + ms).catch(() => false), late]).finally(() => clearTimeout(timer));
}
