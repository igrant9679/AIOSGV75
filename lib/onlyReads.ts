/**
 * Rule 311, the part that looks at the disk: a step that reads by its words (lib/onlyReadsRules.ts) must read by what stands
 * there too. A link may lead to a file that holds keys, and git runs programs that a repository's own settings name: so its
 * folder has to be a project like any other, not a folder that was only made to look like git's own store.
 */
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { holdsKeys, onlyReads, placesOf } from "./onlyReadsRules";

/** "/c/Work" and "~/x" as this machine's own path */
const own = (p: string): string => {
  const t = p.replace(/^~(?=$|[\\/])/, () => os.homedir());
  return process.platform === "win32" ? t.replace(/^[\\/]([a-zA-Z])(?=$|[\\/])/, "$1:/") : t;
};
const there = (p: string) => fsp.stat(p).catch(() => null);

/** Would git, started in `dir`, open a project's own .git? Looked for as git does: from the folder upwards. */
export async function plainRepo(dir: string): Promise<boolean> {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const git = path.join(at, ".git");
    const s = await there(git);
    if (s?.isDirectory()) return true;
    // a work tree of another project, or a project inside one, names where its store is
    if (s?.isFile()) return /^gitdir: .*[\\/]\.git[\\/](?:worktrees|modules)[\\/][^\r\n]+\s*$/.test(await fsp.readFile(git, "utf8").catch(() => ""));
    if ((await there(path.join(at, "HEAD"))) && (await there(path.join(at, "objects")))) return false;
    if (path.dirname(at) === at) return false; // no project: there git compares any two folders of the disk
  }
}

/** May everything in this folder be shown? Not when a file in it holds keys by its name, a link leads out of it, or it is too
 *  big to be sure. */
export const FOLDER_MAX = 5_000;
export async function nothingKept(folder: string): Promise<boolean> {
  const todo = [folder];
  let seen = 0;
  for (const dir of todo) {
    const list = await fsp.readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!list) return false;
    for (const e of list) {
      const at = path.join(dir, e.name);
      if (++seen > FOLDER_MAX || e.isSymbolicLink() || holdsKeys(at)) return false;
      if (!e.isDirectory()) continue;
      if (e.name === ".git") return false; // an address in its settings may hold a sign-in
      todo.push(at);
    }
  }
  return true;
}

/** Does this step only look at something, here on this machine? */
export async function looksOnly(tool: string, input: Record<string, unknown>, cwd: string): Promise<boolean> {
  if (!onlyReads(tool, input)) return false;
  const walked = (walk: string[]) => walk.reduce((at, to) => path.resolve(at, own(to)), cwd);
  const { files, git, whole } = placesOf(tool, input);
  if (files.length > 200 || whole.length > 20) return false;
  for (const p of [input.file_path, input.notebook_path, input.path]) if (typeof p === "string" && p) files.push([p]);
  for (const walk of files) {
    const real = await fsp.realpath(walked(walk)).catch(() => ""); // most words are no file
    if (/^\\\\/.test(real) || holdsKeys(real)) return false;
  }
  for (const walk of whole) {
    const at = walked(walk);
    if ((await there(at))?.isDirectory() && !(await nothingKept(await fsp.realpath(at)))) return false;
  }
  for (const walk of git) if (!(await plainRepo(walked(walk)))) return false;
  return true;
}
