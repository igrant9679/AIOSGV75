import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { dropChecks } from "./projectChecks";
import { cleanEnv } from "./runners";
import { readStoredSync, renameOver } from "./safeWrite";

/**
 * Projects made from Daedalus (rule 79). Before this, a session could only start in a folder that an earlier
 * session had used, so a new app meant opening a terminal or the Claude app on that machine first. Now each
 * machine has a PROJECTS FOLDER (its own setting; %USERPROFILE%\Projects unless changed there) and can make a
 * project in it: an empty folder with git started, or a clone of a GitHub repository.
 *
 * What a request may name: a project NAME (letters, digits, . _ -) and, for a clone, "owner/repository" on
 * github.com. Never a path, a URL or a command: the folder is this machine's projects folder + the name, and it
 * must not exist yet. The folders made here are kept in data/project-folders.json and count, with the folders
 * sessions already use, as places a session may start and the Workbench may read (`isKnownFolder`).
 * Other machines see the list as paths only (the shared summary's `projects`).
 */
export interface ProjectFolder {
  path: string;
  name: string;
  createdAt: number;
  kind: "empty" | "clone";
  /** "owner/repository" it was cloned from */
  repo?: string;
}
/** A project taken off the list: its folder was MOVED to a holding folder beside the projects, never deleted. */
export interface RemovedProject extends ProjectFolder {
  /** where it is kept now */
  keptAt: string;
  removedAt: number;
}
interface Store {
  root?: string;
  folders: ProjectFolder[];
  removed?: RemovedProject[];
}

const FILE = path.join(process.cwd(), "data", "project-folders.json");
export const PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const GITHUB_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|\.git|node_modules)$/i;
const MAX_FOLDERS = 300;
const MAX_REMOVED = 100;
/** The holding folder's name, inside the folder a project was in. A dot name, so it can never be a project's. */
export const HOLDING = ".removed";

function read(): Store {
  try {
    const j = readStoredSync(FILE) as Store;
    return {
      root: typeof j.root === "string" ? j.root : undefined,
      folders: Array.isArray(j.folders) ? j.folders.filter((f) => f && typeof f.path === "string") : [],
      removed: Array.isArray(j.removed) ? j.removed.filter((f) => f && typeof f.path === "string" && typeof f.keptAt === "string") : [],
    };
  } catch {
    return { folders: [] };
  }
}
async function write(s: Store): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(s, null, 1));
  await renameOver(tmp, FILE);
}

/** Paths compared the way the file system does: separators and, on Windows and macOS, case. */
export const samePath = (a: string, b: string) => {
  const n = (p: string) => path.resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "linux" ? n(a) === n(b) : n(a).toLowerCase() === n(b).toLowerCase();
};
/** Is `child` the folder `parent` or inside it? (after resolving, so ".." can't climb out) */
export function inside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function projectsRoot(): string {
  return read().root || path.join(os.homedir(), "Projects");
}

/** This machine's projects folder, changed at the machine only. It must be a full path, not a drive root or the home folder itself. */
export async function setProjectsRoot(dir: string): Promise<string> {
  const p = path.resolve(String(dir ?? "").trim());
  if (!path.isAbsolute(p) || p.length > 240) throw new Error("Give the folder's full path.");
  if (path.parse(p).root === p || samePath(p, os.homedir())) throw new Error("Pick a folder for projects, not a whole drive or your home folder.");
  await fsp.mkdir(p, { recursive: true });
  const s = read();
  await write({ ...s, root: p });
  return p;
}

/** The projects made here that still exist, newest first. */
export function listProjectFolders(): ProjectFolder[] {
  return read()
    .folders.filter((f) => {
      try {
        return fs.statSync(f.path).isDirectory();
      } catch {
        return false;
      }
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

export const isProjectFolder = (p: string) => !!p && listProjectFolders().some((f) => samePath(f.path, p));

/** The projects removed here whose folder is still in the holding folder, newest first. */
export function listRemovedProjects(): RemovedProject[] {
  return (read().removed ?? [])
    .filter((f) => {
      try {
        return fs.statSync(f.keptAt).isDirectory();
      } catch {
        return false;
      }
    })
    .sort((a, b) => b.removedAt - a.removedAt);
}

/**
 * What the shared summary carries: the projects folder and the paths made in it. `remove: 1` says this version
 * can remove and put back a project (an older one would answer "bad setup change"); `removed` is names only.
 */
export async function sharedProjects(): Promise<{ root: string; folders: string[]; remove: 1; removed: string[]; copies: string[] }> {
  // task copies (rule 134): other machines may start a session in one, and the Workbench lists them
  const copies = await import("./worktrees").then((m) => m.sharedCopies()).catch(() => [] as string[]);
  return { root: projectsRoot(), folders: listProjectFolders().map((f) => f.path).slice(0, MAX_FOLDERS), remove: 1, removed: [...new Set(listRemovedProjects().map((f) => f.name))].slice(0, MAX_REMOVED), copies };
}

/** A rename that waits out a file being held for a moment (an indexer, a sync client), then says what is wrong. */
async function moveFolder(from: string, to: string, label: string): Promise<void> {
  let last: NodeJS.ErrnoException | null = null;
  for (let i = 0; i < 5; i++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (e) {
      last = e as NodeJS.ErrnoException;
      if (!["EPERM", "EBUSY", "EACCES"].includes(last.code ?? "")) break;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  if (["EPERM", "EBUSY", "EACCES"].includes(last?.code ?? "")) throw new Error(`Something on ${label} is still using ${from} (a running app, a terminal, an editor or a preview). Stop it and try again.`);
  throw new Error(`Couldn't move ${from}: ${last?.message ?? "no reason given"}`);
}

/**
 * Take a project made from Daedalus off this machine's list. A request names only the NAME; the folder is the one
 * THIS machine recorded when it made the project. Nothing is deleted: the folder moves to ".removed" beside it,
 * under its name and the time, and `restoreProject` moves it back. A folder this machine didn't make is refused.
 */
export async function removeProject(nameIn: string, label: string): Promise<{ folder: string; reply: string }> {
  const name = String(nameIn ?? "");
  if (!PROJECT_NAME_RE.test(name)) throw new Error("bad project name");
  const s = read();
  const entry = s.folders.find((f) => f.name === name);
  if (!entry) throw new Error(`${label} has no project named ${name} that was made from Daedalus. Other folders are not removed from here.`);
  const rest = s.folders.filter((f) => f !== entry);
  let there = false;
  try {
    there = fs.statSync(entry.path).isDirectory();
  } catch {
    /* already gone */
  }
  if (!there) {
    await write({ ...s, folders: rest });
    return { folder: entry.path, reply: `${name} was already gone from ${label}; it is off the list now.` };
  }
  // a task copy (rule 134) points at the project's own .git by path: moving the project would strand it
  const { listCopies } = await import("./worktrees");
  const norm = (p: string) => path.resolve(p).toLowerCase();
  const copies = listCopies().filter((c) => norm(c.of) === norm(entry.path));
  if (copies.length)
    throw new Error(`${name} on ${label} still has ${copies.length} task cop${copies.length === 1 ? "y" : "ies"} (${copies.map((c) => c.branch).join(", ")}). Merge or remove ${copies.length === 1 ? "it" : "them"} in the Workbench first, so no work is stranded.`);
  const holding = path.join(path.dirname(entry.path), HOLDING);
  await fsp.mkdir(holding, { recursive: true });
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  const keptAt = path.join(holding, `${name}-${stamp}`);
  await moveFolder(entry.path, keptAt, label);
  const removed: RemovedProject = { ...entry, keptAt, removedAt: Date.now() };
  await write({ ...s, folders: rest, removed: [removed, ...(s.removed ?? [])].slice(0, MAX_REMOVED) });
  return { folder: entry.path, reply: `Removed ${name} from ${label}'s projects. Nothing was deleted: the folder is kept in ${keptAt}, and "Put back" (New project → Removed projects) restores it.` };
}

/**
 * Delete a REMOVED project for good: the newest one of that name in this machine's holding folder. The only thing
 * here that deletes, so it is narrow: a folder this machine itself moved into ".removed", named <name>-<time>,
 * found through this machine's own record. A project still on the list is never touched: remove it first.
 */
export async function purgeProject(nameIn: string, label: string): Promise<{ folder: string; reply: string }> {
  const name = String(nameIn ?? "");
  if (!PROJECT_NAME_RE.test(name)) throw new Error("bad project name");
  const rec = listRemovedProjects().find((f) => f.name === name);
  if (!rec) throw new Error(`${label} keeps no removed project named ${name}.`);
  const kept = path.resolve(rec.keptAt);
  if (path.basename(path.dirname(kept)) !== HOLDING || !path.basename(kept).startsWith(`${name}-`)) throw new Error("That folder isn't in the holding folder, so it is left alone.");
  if (fs.lstatSync(kept).isSymbolicLink()) throw new Error("That folder is a link, so it is left alone.");
  await fsp.rm(kept, { recursive: true, force: true, maxRetries: 3, retryDelay: 400 });
  if (fs.existsSync(kept)) throw new Error(`Something on ${label} is still using ${kept}. Close it and try again.`);
  const s = read();
  await write({ ...s, removed: (s.removed ?? []).filter((f) => f.keptAt !== rec.keptAt) });
  // its checks go with it, unless something else has that name now (then they are that project's, not ours to drop)
  // or an older removed copy could still be put back there
  const older = (s.removed ?? []).some((f) => f.keptAt !== rec.keptAt && samePath(f.path, rec.path));
  const dropped = !older && !fs.existsSync(rec.path) ? await dropChecks(rec.path) : 0;
  return { folder: rec.path, reply: `Deleted ${name} for good from ${label} (${kept}).${dropped ? ` Its ${dropped === 1 ? "check was" : `${dropped} checks were`} forgotten too.` : ""}` };
}

/** Put the newest removed project of that name back where it was. Refused when something else has that name now. */
export async function restoreProject(nameIn: string, label: string): Promise<{ folder: string; reply: string }> {
  const name = String(nameIn ?? "");
  if (!PROJECT_NAME_RE.test(name)) throw new Error("bad project name");
  const rec = listRemovedProjects().find((f) => f.name === name);
  if (!rec) throw new Error(`${label} keeps no removed project named ${name}.`);
  if (fs.existsSync(rec.path)) throw new Error(`${label} has a ${rec.path} again, so ${name} can't be put back under that name. Remove or rename the new one first.`);
  await fsp.mkdir(path.dirname(rec.path), { recursive: true });
  await moveFolder(rec.keptAt, rec.path, label);
  const s = read();
  const { keptAt: _k, removedAt: _r, ...entry } = rec;
  void _k;
  void _r;
  await write({ ...s, folders: [entry, ...s.folders.filter((f) => !samePath(f.path, rec.path))].slice(0, MAX_FOLDERS), removed: (s.removed ?? []).filter((f) => f.keptAt !== rec.keptAt) });
  return { folder: rec.path, reply: `Put ${name} back on ${label}, in ${rec.path}.` };
}

function sh(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<{ code: number | null; out: string; missing: boolean }> {
  return new Promise((resolve) => {
    let out = "";
    let child: ReturnType<typeof spawn>;
    try {
      // never ask for a password in a window nobody sees: fail instead
      child = spawn(cmd, args, { cwd, shell: false, windowsHide: true, env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GH_PROMPT_DISABLED: "1" } });
    } catch {
      resolve({ code: null, out: "", missing: true });
      return;
    }
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: null, out: e.message, missing: (e as NodeJS.ErrnoException).code === "ENOENT" });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out, missing: false });
    });
  });
}

/**
 * Make a project in this machine's projects folder. Returns the folder and a sentence for the job's reply.
 * A clone goes through the GitHub CLI when it is installed (its own sign-in reaches private repositories),
 * else plain git over https (public ones).
 */
export async function createProject(input: { name: string; repo?: string }, label: string): Promise<{ folder: string; reply: string }> {
  const name = String(input.name ?? "");
  if (!PROJECT_NAME_RE.test(name) || RESERVED.test(name) || name.endsWith(".")) throw new Error("A project name is letters, digits, dots, dashes and underscores (up to 64), starting with a letter or digit.");
  const repo = input.repo ? String(input.repo) : undefined;
  if (repo && !GITHUB_REPO_RE.test(repo)) throw new Error("A repository is named owner/repository, as on github.com.");
  const root = projectsRoot();
  const folder = path.join(root, name);
  if (!inside(root, folder) || samePath(root, folder)) throw new Error("bad project name");
  if (fs.existsSync(folder)) throw new Error(`${label} already has ${folder}. Pick another name, or start a session in that project.`);
  await fsp.mkdir(root, { recursive: true });
  // nothing is at that path, so checks recorded for it belong to an earlier project of the same name: a new one
  // (above all a copy of someone's repository) starts with none, and the owner accepts its own (rule 21)
  await dropChecks(folder);

  let how: string;
  if (repo) {
    let r = await sh("gh", ["repo", "clone", repo, folder], root, 10 * 60_000);
    if (r.missing || (r.code !== 0 && !fs.existsSync(path.join(folder, ".git")))) {
      await fsp.rm(folder, { recursive: true, force: true }).catch(() => {});
      r = await sh("git", ["clone", `https://github.com/${repo}.git`, folder], root, 10 * 60_000);
    }
    if (r.code !== 0 || !fs.existsSync(path.join(folder, ".git"))) {
      await fsp.rm(folder, { recursive: true, force: true }).catch(() => {});
      const said = r.out.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(" · ").slice(0, 300);
      throw new Error(
        r.missing
          ? `${label} has no git installed, so it can't copy a repository.`
          : `Couldn't copy ${repo} to ${label}: ${said || "git gave no reason"}. A private repository needs the GitHub CLI signed in on that machine (\`gh auth login\` in a normal terminal).`,
      );
    }
    how = `Copied ${repo} from GitHub`;
  } else {
    await fsp.mkdir(folder);
    const r = await sh("git", ["init", "-b", "main"], folder, 60_000);
    how = r.code === 0 ? "Made an empty project with git started (branch main)" : "Made an empty project (git isn't installed there, so no history yet)";
  }
  const s = read();
  const entry: ProjectFolder = { path: folder, name, createdAt: Date.now(), kind: repo ? "clone" : "empty", ...(repo ? { repo } : {}) };
  await write({ ...s, folders: [entry, ...s.folders.filter((f) => !samePath(f.path, folder))].slice(0, MAX_FOLDERS) });
  return { folder, reply: `${how} on ${label}, in ${folder}.` };
}
