import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";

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
interface Store {
  root?: string;
  folders: ProjectFolder[];
}

const FILE = path.join(process.cwd(), "data", "project-folders.json");
export const PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const GITHUB_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|\.git|node_modules)$/i;
const MAX_FOLDERS = 300;

function read(): Store {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8")) as Store;
    return { root: typeof j.root === "string" ? j.root : undefined, folders: Array.isArray(j.folders) ? j.folders.filter((f) => f && typeof f.path === "string") : [] };
  } catch {
    return { folders: [] };
  }
}
async function write(s: Store): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(s, null, 1));
  await fsp.rename(tmp, FILE);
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

/** What the shared summary carries: the projects folder and the paths made in it. */
export function sharedProjects(): { root: string; folders: string[] } {
  return { root: projectsRoot(), folders: listProjectFolders().map((f) => f.path).slice(0, MAX_FOLDERS) };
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
