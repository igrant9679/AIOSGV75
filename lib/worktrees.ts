import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { git, said, one, isRepo, headCommit, WHO, codeCheckpoint, resolveFolder } from "./codeOps";
import { samePath } from "./projectFolders";
import { copyFolderFor, copySlug, COPIES_DIR } from "./worktreeRules";
import { renameOver } from "./safeWrite";

/**
 * Task copies (rule 134): a project's own git worktree per task, so two sessions can work on one repository at once
 * without editing the same files. Each copy is a folder beside the project (<parent>/.daedalus-copies/<project>/<task>)
 * on its own branch (task/<task>), started from the main folder's last commit. Uncommitted changes in the main folder
 * stay there.
 *
 * Nothing here loses work: a copy is merged only when it AND the main folder have nothing uncommitted (the main
 * folder gets an undo point first, and a merge that conflicts is called off with `git merge --abort`, leaving both
 * as they were); a copy is removed only when it has nothing uncommitted and no session is working in it, with
 * `git worktree remove` (never --force), and its branch is always kept. Copies made here are listed in
 * data/task-copies.json, which makes them folders sessions may start in and the Workbench may read (`isCopyFolder`).
 */
export interface TaskCopy {
  path: string;
  /** the main folder it was made from */
  of: string;
  branch: string;
  createdAt: number;
}
export interface CopyView extends TaskCopy {
  /** files changed and not committed in the copy */
  uncommitted: number;
  /** commits on the copy's branch that the main folder's branch lacks, and the other way round */
  ahead: number;
  behind: number;
  /** a session or check is running or waiting there */
  busy?: boolean;
  /** git no longer knows it as a working copy (its folder was deleted by hand) */
  broken?: boolean;
}

const FILE = path.join(process.cwd(), "data", "task-copies.json");
const MAX = 200;

function read(): TaskCopy[] {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8")) as TaskCopy[];
    return Array.isArray(j) ? j.filter((c) => c && typeof c.path === "string" && typeof c.of === "string") : [];
  } catch {
    return [];
  }
}
async function write(list: TaskCopy[]): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(list.slice(0, MAX), null, 1));
  await renameOver(tmp, FILE);
}

/** The copies made here whose folder still exists. */
export function listCopies(): TaskCopy[] {
  return read().filter((c) => {
    try {
      return fs.statSync(c.path).isDirectory();
    } catch {
      return false;
    }
  });
}
export const isCopyFolder = (p: string) => !!p && listCopies().some((c) => samePath(c.path, p));
/** What the shared summary carries: the copies' paths (other machines may start a session in one). */
export const sharedCopies = () => listCopies().map((c) => c.path).slice(0, MAX);

/** The main folder of a project or of one of its copies. */
async function mainOf(folder: string): Promise<string> {
  const rec = listCopies().find((c) => samePath(c.path, folder));
  if (rec) return rec.of;
  const r = await git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const common = one(r.out);
  if (r.code === 0 && common && path.basename(common).toLowerCase() === ".git") return path.dirname(path.resolve(common));
  return folder;
}

async function currentBranch(folder: string): Promise<string | null> {
  const r = await git(folder, ["symbolic-ref", "-q", "--short", "HEAD"]);
  return r.code === 0 && one(r.out) ? one(r.out) : null;
}

async function uncommitted(folder: string): Promise<number> {
  const r = await git(folder, ["status", "--porcelain", "--untracked-files=normal"], { timeoutMs: 60_000 });
  return r.code === 0 ? r.out.split(/\r?\n/).filter(Boolean).length : 0;
}

/** Is a session or check running or waiting in this folder? (this machine's jobs and sessions) */
async function busyIn(folder: string): Promise<string | null> {
  const [{ listJobs }, { sessionsSnapshot }] = await Promise.all([import("./sessionActions"), import("./sessions")]);
  const job = (await listJobs()).find((j) => (j.status === "running" || j.status === "queued") && j.cwd && samePath(j.cwd, folder));
  if (job) return job.title || job.mode;
  const s = (await sessionsSnapshot()).sessions.find((x) => (x.status === "running" || x.status === "waiting") && x.cwd && samePath(x.cwd, folder));
  return s ? s.title || "a session" : null;
}

/** The project's copies (from the project or from any of its copies), with what each holds. */
export async function copiesView(folderIn: unknown): Promise<{ main: string; mainBranch: string | null; copies: CopyView[]; canCopy: boolean; why?: string }> {
  const folder = await resolveFolder(folderIn);
  if (!(await isRepo(folder))) return { main: folder, mainBranch: null, copies: [], canCopy: false, why: "This folder has no git history, so it can't have task copies. Make the project with git first." };
  const main = await mainOf(folder);
  const mainBranch = await currentBranch(main);
  const head = await headCommit(main);
  const known = new Set<string>();
  const wl = await git(main, ["worktree", "list", "--porcelain"]);
  for (const block of wl.out.split(/\r?\n\r?\n/)) {
    const p = /^worktree (.+)$/m.exec(block)?.[1];
    if (p) known.add(path.resolve(p).toLowerCase());
  }
  const mine = listCopies().filter((c) => samePath(c.of, main));
  const copies: CopyView[] = [];
  for (const c of mine) {
    const broken = !known.has(path.resolve(c.path).toLowerCase());
    let ahead = 0;
    let behind = 0;
    if (!broken && mainBranch) {
      const ab = await git(main, ["rev-list", "--left-right", "--count", `${mainBranch}...${c.branch}`]);
      const m = one(ab.out).match(/^(\d+)\s+(\d+)$/);
      if (m) [behind, ahead] = [Number(m[1]), Number(m[2])];
    }
    copies.push({ ...c, uncommitted: broken ? 0 : await uncommitted(c.path), ahead, behind, ...(broken ? { broken: true } : {}), ...((await busyIn(c.path)) ? { busy: true } : {}) });
  }
  copies.sort((a, b) => b.createdAt - a.createdAt);
  return {
    main,
    mainBranch,
    copies,
    canCopy: Boolean(head && mainBranch),
    ...(!head ? { why: "Nothing is committed in this project yet: commit once, then a copy can start from it." } : !mainBranch ? { why: "The main folder isn't on a branch (a detached checkout). Switch it to a branch first." } : {}),
  };
}

/** Make a copy for a task: a new branch task/<name> from the main folder's last commit, in its own folder. */
export async function copyNew(folderIn: unknown, nameIn: unknown): Promise<{ reply: string; folder: string; branch: string }> {
  const folder = await resolveFolder(folderIn);
  if (!(await isRepo(folder))) throw new Error("This folder has no git history, so it can't have task copies.");
  const main = await mainOf(folder);
  const mainBranch = await currentBranch(main);
  if (!mainBranch) throw new Error("The main folder isn't on a branch. Switch it to one first.");
  if (!(await headCommit(main))) throw new Error("Nothing is committed in this project yet: commit once first.");
  const slug = copySlug(typeof nameIn === "string" ? nameIn : "");
  const branch = `task/${slug}`;
  const ok = await git(main, ["check-ref-format", "--branch", branch]);
  if (ok.code !== 0) throw new Error("That name won't do for a branch: use letters, numbers and dashes.");
  if ((await git(main, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`])).code === 0) throw new Error(`The branch ${branch} exists already. Pick another name for the task.`);
  const dest = copyFolderFor(main, slug);
  if (fs.existsSync(dest)) throw new Error(`${dest} exists already. Pick another name for the task.`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const r = await git(main, ["worktree", "add", "-b", branch, dest, mainBranch], { timeoutMs: 300_000 });
  if (r.code !== 0) throw new Error(`git couldn't make the copy: ${said(r)}`);
  await write([{ path: dest, of: main, branch, createdAt: Date.now() }, ...read().filter((c) => !samePath(c.path, dest))]);
  const left = await uncommitted(main);
  return {
    folder: dest,
    branch,
    reply: `Made a copy for "${slug}" on the branch ${branch}, starting from ${mainBranch}'s last commit. A session started there works only on that copy.${left ? ` The ${left} uncommitted change${left === 1 ? "" : "s"} in the main folder stayed there.` : ""}`,
  };
}

const conflicted = async (folder: string) => (await git(folder, ["diff", "--name-only", "--diff-filter=U"])).out.split(/\r?\n/).filter(Boolean).slice(0, 12);

/** Bring the copy's committed work into the main folder's branch (a merge commit). Both must have nothing uncommitted. */
export async function copyMerge(folderIn: unknown, by?: { name: string }): Promise<{ reply: string }> {
  const folder = await resolveFolder(folderIn);
  const rec = listCopies().find((c) => samePath(c.path, folder));
  if (!rec) throw new Error("This folder isn't a task copy made from Daedalus.");
  const main = rec.of;
  const mainBranch = await currentBranch(main);
  if (!mainBranch) throw new Error("The main folder isn't on a branch, so there is nothing to merge into.");
  if (mainBranch === rec.branch) throw new Error("The main folder is on the copy's own branch. Switch it back first.");
  const inCopy = await uncommitted(folder);
  if (inCopy) throw new Error(`The copy has ${inCopy} uncommitted change${inCopy === 1 ? "" : "s"}. Commit them in the copy first (Save & share → Commit), so nothing is left behind.`);
  const inMain = await uncommitted(main);
  if (inMain) throw new Error(`The main folder has ${inMain} uncommitted change${inMain === 1 ? "" : "s"}. Commit or put them aside there first: a merge must not mix with unsaved work.`);
  const ab = await git(main, ["rev-list", "--count", `${mainBranch}..${rec.branch}`]);
  if (ab.code === 0 && Number(one(ab.out)) === 0) return { reply: `Nothing to merge: ${mainBranch} already has everything committed in the copy.` };
  await codeCheckpoint(main, `before merging ${rec.branch}`).catch(() => null);
  const who = await git(main, ["config", "user.email"]);
  const env = who.code === 0 && one(who.out) ? undefined : WHO;
  const msg = `Merge ${rec.branch} into ${mainBranch}${by?.name ? `\n\nRequested-by: ${by.name.replace(/[<>\r\n]/g, "").slice(0, 60)}` : ""}`;
  const m = await git(main, ["merge", "--no-ff", "-m", msg, rec.branch], { env, timeoutMs: 300_000 });
  if (m.code !== 0) {
    const files = await conflicted(main);
    await git(main, ["merge", "--abort"]);
    if (files.length) throw new Error(`The copy and ${mainBranch} changed the same lines in ${files.join(", ")}, so nothing was merged and both are as they were. Use "Bring in ${mainBranch}" on the copy and have its session settle the clash there, then merge again.`);
    throw new Error(`The merge didn't go through, and nothing changed: ${said(m)}`);
  }
  const h = await git(main, ["rev-parse", "--short", "HEAD"]);
  return { reply: `Merged ${rec.branch} into ${mainBranch} in the main folder (${one(h.out)}). Nothing was pushed. The copy is still there; remove it when you're done with it.` };
}

/** Bring the main folder's branch into the copy, so its session works on the latest. Same safety as a merge. */
export async function copySync(folderIn: unknown): Promise<{ reply: string }> {
  const folder = await resolveFolder(folderIn);
  const rec = listCopies().find((c) => samePath(c.path, folder));
  if (!rec) throw new Error("This folder isn't a task copy made from Daedalus.");
  const mainBranch = await currentBranch(rec.of);
  if (!mainBranch) throw new Error("The main folder isn't on a branch.");
  const inCopy = await uncommitted(folder);
  if (inCopy) throw new Error(`The copy has ${inCopy} uncommitted change${inCopy === 1 ? "" : "s"}. Commit them first, so nothing is mixed in.`);
  const busy = await busyIn(folder);
  if (busy) throw new Error(`A session is working in the copy (${busy}). Wait for it to finish first.`);
  await codeCheckpoint(folder, `before bringing in ${mainBranch}`).catch(() => null);
  const who = await git(folder, ["config", "user.email"]);
  const env = who.code === 0 && one(who.out) ? undefined : WHO;
  const m = await git(folder, ["merge", "--no-edit", mainBranch], { env, timeoutMs: 300_000 });
  if (m.code !== 0) {
    const files = await conflicted(folder);
    await git(folder, ["merge", "--abort"]);
    if (files.length) throw new Error(`${mainBranch} and the copy changed the same lines in ${files.join(", ")}. Nothing changed. Ask the copy's session: "merge ${mainBranch} into this branch and settle the conflicts".`);
    throw new Error(`Couldn't bring in ${mainBranch}, and nothing changed: ${said(m)}`);
  }
  return { reply: /Already up to date/i.test(m.out) ? `The copy already has everything in ${mainBranch}.` : `Brought ${mainBranch}'s latest commits into the copy.` };
}

/** Remove a copy's folder. Only with nothing uncommitted and nothing working there; its branch (and commits) stay. */
export async function copyRemove(folderIn: unknown): Promise<{ reply: string; main: string }> {
  const raw = typeof folderIn === "string" ? folderIn : "";
  const rec = listCopies().find((c) => samePath(c.path, raw)) ?? read().find((c) => samePath(c.path, raw));
  if (!rec) throw new Error("This folder isn't a task copy made from Daedalus.");
  if (!fs.existsSync(rec.path)) {
    await git(rec.of, ["worktree", "prune"]);
    await write(read().filter((c) => !samePath(c.path, rec.path)));
    return { main: rec.of, reply: `The copy's folder was already gone; it's off the list now. Its branch ${rec.branch} is kept.` };
  }
  const busy = await busyIn(rec.path);
  if (busy) throw new Error(`A session is working in the copy (${busy}). Stop it or wait, then remove the copy.`);
  const n = await uncommitted(rec.path);
  if (n) throw new Error(`The copy has ${n} uncommitted change${n === 1 ? "" : "s"}. Commit them (they stay on ${rec.branch}) or discard them, then remove it.`);
  const r = await git(rec.of, ["worktree", "remove", rec.path], { timeoutMs: 120_000 });
  if (r.code !== 0) throw new Error(`git wouldn't remove the copy: ${said(r)}`);
  await write(read().filter((c) => !samePath(c.path, rec.path)));
  // the empty <project> folder under .daedalus-copies goes too; never anything with files in it
  await fsp.rmdir(path.dirname(rec.path)).catch(() => {});
  await fsp.rmdir(path.join(path.dirname(rec.of), COPIES_DIR)).catch(() => {});
  const mainBranch = await currentBranch(rec.of);
  const ahead = mainBranch ? Number(one((await git(rec.of, ["rev-list", "--count", `${mainBranch}..${rec.branch}`])).out)) || 0 : 0;
  return { main: rec.of, reply: `Removed the copy. Its branch ${rec.branch} is kept${ahead ? `, with ${ahead} commit${ahead === 1 ? "" : "s"} not merged into ${mainBranch}` : ""}.` };
}
