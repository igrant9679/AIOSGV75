import { spawn } from "child_process";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";
import { mediaOf, textOf, type Media } from "./clipRules";
import { inside, isProjectFolder, samePath } from "./projectFolders";
import { wholeText } from "./wholeText";

/**
 * The Workbench's view of a project folder on THIS machine (rule 80): what changed, the files, and the git steps
 * a task needs (a branch, a commit, a push, a pull request, and undo). Another machine's folder is reached
 * through that machine's own copy of this code (GET/POST /peer/code), never by path from here.
 *
 * Which folders: only ones this machine already works in: a folder one of its sessions used, or a project made
 * from Daedalus (`resolveFolder`). Never the home folder or a drive. Every path a request names is resolved
 * inside that folder (links included). Sizes are capped, and the cap is said in the answer.
 *
 * Changes are measured tree to tree: the current files are hashed into a TEMPORARY index (a copy of the real
 * one, so only changed files are read), which gives one exact answer for tracked, new and deleted files alike
 * and never touches the owner's staging area.
 *
 * Undo is a checkpoint: that same tree, committed under refs/daedalus/checkpoints/<id>. It is taken before every
 * Daedalus turn that may edit files (lib/sessionActions.ts) and before every restore, so an undo can be undone.
 * Checkpoints are local refs: they are not branches, are never pushed, and hold only what .gitignore lets git see.
 */

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const CP_PREFIX = "refs/daedalus/checkpoints/";
/** a task copy's own undo points (rule 134): refs/worktree/ is kept per working copy by git, so a copy never lists, or restores, the main folder's */
const CP_PREFIX_COPY = "refs/worktree/daedalus-checkpoints/";
/** Which undo-point refs this folder uses: its own when it is a linked working copy (a task copy), else the shared ones. */
async function cpPrefix(folder: string): Promise<string> {
  const r = await git(folder, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
  const [dir, common] = r.out.trim().split(/\r?\n/);
  return r.code === 0 && dir && common && !samePath(dir, common) ? CP_PREFIX_COPY : CP_PREFIX;
}
const CP_KEEP = 40;
const MAX_PATCH = 1_500_000;
const MAX_FILE = 400_000;
/** a picture goes whole or not at all */
const MAX_PICTURE = 4 * 1024 * 1024;
const MAX_LINES_PER_FILE = 2500;
export const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const CP_ID_RE = /^[a-z0-9]{6,14}$/;

interface Out {
  code: number | null;
  out: string;
  err: string;
  missing?: boolean;
}

function run(cmd: string, args: string[], cwd: string, opts: { timeoutMs?: number; env?: Record<string, string>; max?: number; stdin?: string } = {}): Promise<Out> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    const max = opts.max ?? 4_000_000;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, { cwd, shell: false, windowsHide: true, env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GH_PROMPT_DISABLED: "1", GIT_OPTIONAL_LOCKS: "0", ...opts.env } });
    } catch (e) {
      resolve({ code: null, out: "", err: (e as Error).message, missing: true });
      return;
    }
    const t = setTimeout(() => child.kill(), opts.timeoutMs ?? 60_000);
    child.stdout?.on("data", (d: Buffer) => {
      if (out.length < max) out += d.toString("utf8");
    });
    child.stderr?.on("data", (d: Buffer) => {
      if (err.length < 20_000) err += d.toString("utf8");
    });
    child.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: null, out, err: e.message, missing: (e as NodeJS.ErrnoException).code === "ENOENT" });
    });
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out, err });
    });
    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin);
  });
}

export const git = (cwd: string, args: string[], opts?: Parameters<typeof run>[3]) => run("git", ["-c", "core.quotePath=false", ...args], cwd, opts);
export const said = (r: Out) => (r.err || r.out).trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" · ").slice(0, 400);
export const one = (s: string) => s.trim().split(/\r?\n/)[0] ?? "";

/** The folder, checked: one this machine's sessions use, or a project made here. Throws otherwise. */
export async function resolveFolder(folder: unknown): Promise<string> {
  const f = typeof folder === "string" ? folder.trim() : "";
  if (!f || f === "~" || !path.isAbsolute(f) || f.length > 400) throw new Error("Pick a project that has a folder.");
  const abs = path.resolve(f);
  if (samePath(abs, os.homedir()) || path.parse(abs).root === abs) throw new Error("The Workbench works in a project folder, not a home folder or a whole drive.");
  let known = isProjectFolder(abs);
  // a task copy made here (rule 134)
  if (!known) known = (await import("./worktrees")).isCopyFolder(abs);
  if (!known) {
    const { sessionsSnapshot } = await import("./sessions");
    const snap = await sessionsSnapshot();
    known = snap.sessions.some((s) => (s.folder && samePath(s.folder, abs)) || (s.cwd && samePath(s.cwd, abs)));
  }
  if (!known) throw new Error("That folder isn't one this machine's sessions use.");
  const st = await fsp.stat(abs).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`${abs} doesn't exist on this machine any more.`);
  return abs;
}

/** A path inside the folder, links resolved; throws when it would leave it. */
async function insidePath(folder: string, rel: unknown): Promise<string> {
  const r = typeof rel === "string" ? rel : "";
  if (r.length > 600 || r.includes("\0")) throw new Error("bad path");
  const abs = path.resolve(folder, r);
  if (!inside(folder, abs)) throw new Error("That path is outside the project.");
  const real = await fsp.realpath(abs).catch(() => abs);
  const realRoot = await fsp.realpath(folder).catch(() => folder);
  if (!inside(realRoot, real)) throw new Error("That path leads outside the project.");
  return abs;
}

// ─── the current files as a tree ───

export async function isRepo(folder: string): Promise<boolean> {
  const r = await git(folder, ["rev-parse", "--is-inside-work-tree"], { timeoutMs: 15_000 });
  return r.code === 0 && one(r.out) === "true";
}

/** Hash the working files into a throwaway index (a copy of the real one) and return the tree. */
async function snapshotTree(folder: string): Promise<string> {
  const tmp = path.join(os.tmpdir(), `mc-idx-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    const idx = one((await git(folder, ["rev-parse", "--git-path", "index"])).out);
    if (idx) await fsp.copyFile(path.resolve(folder, idx), tmp).catch(() => {});
    const env = { GIT_INDEX_FILE: tmp };
    const add = await git(folder, ["add", "-A", "--", "."], { env, timeoutMs: 120_000 });
    if (add.code !== 0) throw new Error(`git couldn't read the project's files: ${said(add)}`);
    const wt = await git(folder, ["write-tree"], { env });
    const tree = one(wt.out);
    if (wt.code !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) throw new Error(`git couldn't record the project's files: ${said(wt)}`);
    return tree;
  } finally {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    await fsp.rm(`${tmp}.lock`, { force: true }).catch(() => {});
  }
}

export async function headCommit(folder: string): Promise<string | null> {
  const r = await git(folder, ["rev-parse", "--verify", "-q", "HEAD"]);
  return r.code === 0 ? one(r.out) : null;
}

/** The branch work is measured against: origin's default, else main / master when they exist. */
async function defaultBranch(folder: string): Promise<string | null> {
  const o = await git(folder, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]);
  if (o.code === 0 && one(o.out)) return one(o.out);
  for (const b of ["origin/main", "origin/master", "main", "master"]) {
    const r = await git(folder, ["rev-parse", "--verify", "-q", b]);
    if (r.code === 0) return b;
  }
  return null;
}

/** "owner/repository" for a github.com remote, else the host and path without any sign-in. */
function tidyRemote(url: string): string {
  const u = url.trim();
  const gh = u.match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/i);
  if (gh) return gh[1];
  return u.replace(/^(https?:\/\/)[^@/]+@/, "$1").slice(0, 200);
}

// ─── status ───

export interface CodeFile {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed";
  from?: string;
  added?: number;
  removed?: number;
  binary?: boolean;
}
export interface Checkpoint {
  id: string;
  at: number;
  label: string;
}
export interface CodeStatus {
  folder: string;
  git: boolean;
  /** git is not installed on this machine */
  noGit?: boolean;
  branch?: string;
  detached?: boolean;
  hasCommits?: boolean;
  /** the branch work is compared with ("origin/main") and whether this IS that branch */
  base?: string;
  onBase?: boolean;
  upstream?: string;
  ahead?: number;
  behind?: number;
  /** commits on this branch that the base lacks */
  aheadOfBase?: number;
  remote?: string;
  last?: { hash: string; subject: string; at: number };
  files: CodeFile[];
  checkpoints: Checkpoint[];
}

function parseNameStatus(z: string): CodeFile[] {
  const parts = z.split("\0");
  const files: CodeFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i];
    if (!code) continue;
    if (code[0] === "R" || code[0] === "C") {
      const from = parts[++i];
      const to = parts[++i];
      if (to) files.push({ path: to, from, status: "renamed" });
    } else {
      const p = parts[++i];
      if (p) files.push({ path: p, status: code[0] === "A" ? "added" : code[0] === "D" ? "deleted" : "modified" });
    }
  }
  return files;
}

async function changedFiles(folder: string, base: string, tree: string, only?: string): Promise<CodeFile[]> {
  const tail = only ? ["--", only] : [];
  const ns = await git(folder, ["diff", "--name-status", "-M", "-z", base, tree, ...tail]);
  const files = parseNameStatus(ns.out);
  const num = await git(folder, ["diff", "--numstat", "-M", "-z", base, tree, ...tail]);
  // numstat -z: "added\tremoved\tpath\0", or for a rename "added\tremoved\t\0from\0to\0"
  const parts = num.out.split("\0");
  const by = new Map(files.map((f) => [f.path, f]));
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^(-|\d+)\t(-|\d+)\t(.*)$/);
    if (!m) continue;
    let p = m[3];
    if (!p) {
      i += 2;
      p = parts[i];
    }
    const f = by.get(p);
    if (!f) continue;
    if (m[1] === "-") f.binary = true;
    else {
      f.added = Number(m[1]);
      f.removed = Number(m[2]);
    }
  }
  return files;
}

async function listCheckpoints(folder: string): Promise<Checkpoint[]> {
  const CP_PREFIX = await cpPrefix(folder);
  const r = await git(folder, ["for-each-ref", "--sort=-creatordate", `--format=%(refname)%09%(creatordate:unix)%09%(subject)`, CP_PREFIX]);
  if (r.code !== 0) return [];
  return r.out
    .split(/\r?\n/)
    .map((l) => l.split("\t"))
    .filter((p) => p.length >= 3 && p[0].startsWith(CP_PREFIX))
    .map((p) => ({ id: p[0].slice(CP_PREFIX.length), at: Number(p[1]) * 1000, label: p.slice(2).join("\t").slice(0, 160) }))
    .filter((c) => CP_ID_RE.test(c.id));
}

export async function codeStatus(folderIn: unknown): Promise<CodeStatus> {
  const folder = await resolveFolder(folderIn);
  const probe = await git(folder, ["rev-parse", "--is-inside-work-tree"], { timeoutMs: 15_000 });
  if (probe.missing) return { folder, git: false, noGit: true, files: [], checkpoints: [] };
  if (probe.code !== 0 || one(probe.out) !== "true") return { folder, git: false, files: [], checkpoints: [] };
  const head = await headCommit(folder);
  const br = await git(folder, ["symbolic-ref", "-q", "--short", "HEAD"]);
  const branch = br.code === 0 ? one(br.out) : undefined;
  const st: CodeStatus = { folder, git: true, branch, detached: !branch, hasCommits: Boolean(head), files: [], checkpoints: [] };
  const [tree, base, remote, checkpoints] = await Promise.all([snapshotTree(folder), defaultBranch(folder), git(folder, ["remote", "get-url", "origin"]), listCheckpoints(folder)]);
  st.files = await changedFiles(folder, head ?? EMPTY_TREE, tree);
  st.checkpoints = checkpoints;
  if (remote.code === 0 && one(remote.out)) st.remote = tidyRemote(one(remote.out));
  if (base) {
    st.base = base;
    st.onBase = Boolean(branch) && (base === branch || base === `origin/${branch}`);
    if (head && !st.onBase) {
      const c = await git(folder, ["rev-list", "--count", `${base}..HEAD`]);
      if (c.code === 0) st.aheadOfBase = Number(one(c.out)) || 0;
    }
  }
  if (head) {
    const l = await git(folder, ["log", "-1", "--format=%h%x09%ct%x09%s"]);
    const p = one(l.out).split("\t");
    if (p.length >= 3) st.last = { hash: p[0], at: Number(p[1]) * 1000, subject: p.slice(2).join("\t").slice(0, 200) };
    if (branch) {
      const up = await git(folder, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
      if (up.code === 0 && one(up.out)) {
        st.upstream = one(up.out);
        const ab = await git(folder, ["rev-list", "--left-right", "--count", "@{u}...HEAD"]);
        const m = one(ab.out).match(/^(\d+)\s+(\d+)$/);
        if (m) [st.behind, st.ahead] = [Number(m[1]), Number(m[2])];
      }
    }
  }
  return st;
}

// ─── the diff ───

export interface DiffLine {
  /** " " context, "+" added, "-" removed */
  t: " " | "+" | "-";
  /** line number before / after */
  a?: number;
  b?: number;
  text: string;
}
export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}
export interface DiffFile extends CodeFile {
  hunks: DiffHunk[];
  /** the file's diff was cut at Daedalus's own limit */
  truncated?: boolean;
}
export interface CodeDiff {
  /** what it is compared with, in words */
  against: string;
  files: DiffFile[];
  /** the whole diff was cut at Daedalus's own limit: later files have no lines */
  truncated?: boolean;
}

/** Split `git diff` output into one section per file, in order, and parse each section's hunks. */
function parsePatch(patch: string, files: CodeFile[]): DiffFile[] {
  const sections = patch.split(/^diff --git .*$/m).slice(1);
  return files.map((f, i) => {
    const body = sections[i];
    const out: DiffFile = { ...f, hunks: [] };
    if (body === undefined) return { ...out, truncated: !f.binary };
    if (/^Binary files .* differ$/m.test(body) || /^GIT binary patch$/m.test(body)) return { ...out, binary: true };
    const lines = body.split("\n");
    // the section ends with a newline: the empty piece after it is not a line of the file
    if (lines[lines.length - 1] === "") lines.pop();
    let hunk: DiffHunk | null = null;
    let a = 0;
    let b = 0;
    let count = 0;
    for (const raw of lines) {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
      const h = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (h) {
        a = Number(h[1]);
        b = Number(h[2]);
        hunk = { header: h[3].trim().slice(0, 160), lines: [] };
        out.hunks.push(hunk);
        continue;
      }
      if (!hunk || line.startsWith("\\")) continue;
      if (++count > MAX_LINES_PER_FILE) {
        out.truncated = true;
        break;
      }
      const text = line.slice(1).slice(0, 2000);
      if (line[0] === "+") hunk.lines.push({ t: "+", b: b++, text });
      else if (line[0] === "-") hunk.lines.push({ t: "-", a: a++, text });
      else if (line[0] === " " || line === "") hunk.lines.push({ t: " ", a: a++, b: b++, text });
    }
    return out;
  });
}

/**
 * What changed. `base`: "work" (default) = since the last commit; "branch" = everything this branch changed
 * compared with the default branch, committed or not; "cp:<id>" = since that checkpoint.
 */
export async function codeDiff(folderIn: unknown, opts: { base?: string; path?: string } = {}): Promise<CodeDiff> {
  const folder = await resolveFolder(folderIn);
  const CP_PREFIX = await cpPrefix(folder);
  if (!(await isRepo(folder))) return { against: "nothing: this folder has no git history", files: [] };
  const only = opts.path ? path.relative(folder, await insidePath(folder, opts.path)).replace(/\\/g, "/") : undefined;
  const head = await headCommit(folder);
  let from = head ?? EMPTY_TREE;
  let against = head ? "the last commit" : "an empty project (nothing is committed yet)";
  const want = opts.base ?? "work";
  if (want === "branch" && head) {
    const base = await defaultBranch(folder);
    const mb = base ? await git(folder, ["merge-base", "HEAD", base]) : null;
    if (base && mb && mb.code === 0 && one(mb.out)) {
      from = one(mb.out);
      against = `${base} (everything this branch changed)`;
    }
  } else if (want.startsWith("cp:")) {
    const id = want.slice(3);
    if (!CP_ID_RE.test(id)) throw new Error("bad checkpoint");
    const r = await git(folder, ["rev-parse", "--verify", "-q", `${CP_PREFIX}${id}^{commit}`]);
    if (r.code !== 0) throw new Error("That checkpoint isn't there any more.");
    from = one(r.out);
    against = "that checkpoint";
  }
  const tree = await snapshotTree(folder);
  const files = await changedFiles(folder, from, tree, only);
  if (!files.length) return { against, files: [] };
  const p = await git(folder, ["diff", "--no-color", "--no-ext-diff", "-M", "--unified=3", from, tree, ...(only ? ["--", only] : [])], { max: MAX_PATCH, timeoutMs: 90_000 });
  const truncated = p.out.length >= MAX_PATCH;
  return { against, files: parsePatch(p.out, files), ...(truncated ? { truncated } : {}) };
}

// ─── files ───

export interface TreeEntry {
  name: string;
  dir: boolean;
  size?: number;
}

/** One folder's entries, folders first. `.git` is left out; nothing is followed out of the project. */
export async function codeTree(folderIn: unknown, dir: unknown): Promise<{ dir: string; entries: TreeEntry[]; more?: boolean }> {
  const folder = await resolveFolder(folderIn);
  const abs = await insidePath(folder, typeof dir === "string" ? dir : "");
  const all = await fsp.readdir(abs, { withFileTypes: true }).catch(() => {
    throw new Error("That folder isn't in the project any more.");
  });
  const entries: TreeEntry[] = [];
  for (const d of all) {
    if (d.name === ".git") continue;
    if (entries.length >= 1500) break;
    if (d.isDirectory()) entries.push({ name: d.name, dir: true });
    else if (d.isFile()) entries.push({ name: d.name, dir: false, size: (await fsp.stat(path.join(abs, d.name)).catch(() => null))?.size });
  }
  entries.sort((x, y) => (x.dir === y.dir ? x.name.localeCompare(y.name) : x.dir ? -1 : 1));
  return { dir: path.relative(folder, abs).replace(/\\/g, "/"), entries, ...(all.length > 1500 ? { more: true } : {}) };
}

/** Why a file is never shown or handed out, by its name: it looks like a key store. */
function hiddenFile(base: string): string | undefined {
  if (/^\.env(\..*)?$/.test(base) && !/\.(example|sample|template)$/.test(base)) return "This looks like a file of keys and passwords, so it isn't shown here. Open it on the machine itself.";
  if (/\.(pem|key|pfx|p12|keystore|jks)$/.test(base) || /^(id_rsa|id_ed25519|credentials\.json|auth\.json)$/.test(base)) return "This looks like a key or sign-in file, so it isn't shown here.";
  return undefined;
}
/** A file of the project, found and checked. `at`: when it was last changed. */
async function fileIn(folderIn: unknown, rel: unknown, known?: string): Promise<{ abs: string; path: string; size: number; at: number; hidden?: string }> {
  const folder = known ?? (await resolveFolder(folderIn));
  const abs = await insidePath(folder, rel);
  const st = await fsp.stat(abs).catch(() => null);
  if (!st?.isFile()) throw new Error("That file isn't in the project any more.");
  // a link inside the project may carry another name than the file it leads to
  const real = await fsp.realpath(abs).catch(() => abs);
  const hidden = hiddenFile(path.basename(abs).toLowerCase()) ?? hiddenFile(path.basename(real).toLowerCase());
  return { abs, path: path.relative(folder, abs).replace(/\\/g, "/"), size: st.size, at: Math.floor(st.mtimeMs), ...(hidden ? { hidden } : {}) };
}

/**
 * One text file (the first 400 KB) or a picture (up to 4 MB). A file that looks like a key store is not shown. `at` says that this machine hands
 * the file out as it is (rule 366: /api/code/raw), `media` what a browser can do with it.
 */
export async function codeFile(folderIn: unknown, rel: unknown): Promise<{ path: string; text?: string; size: number; at?: number; media?: Media; binary?: boolean; image?: string; bigPicture?: boolean; truncated?: boolean; hidden?: string }> {
  const { abs, path: p, size, at, hidden } = await fileIn(folderIn, rel);
  if (hidden) return { path: p, size, hidden };
  const own = { path: p, size, at };
  const fh = await fsp.open(abs, "r");
  try {
    const buf = Buffer.alloc(Math.min(size, MAX_FILE));
    await fh.read(buf, 0, buf.length, 0);
    const media = mediaOf(buf);
    if (media?.kind === "picture" && size <= MAX_PICTURE) return { ...own, image: `data:${media.type};base64,${(size > MAX_FILE ? await fsp.readFile(abs) : buf).toString("base64")}` };
    if (media) return { ...own, media, binary: true, ...(media.kind === "picture" ? { bigPicture: true } : {}) };
    const text = textOf(buf);
    if (text === null) return { ...own, binary: true };
    return { ...own, text, ...(size > MAX_FILE ? { truncated: true } : {}) };
  } finally {
    await fh.close();
  }
}

/** The most that is read of a file at once for whoever plays, shows or saves it. */
export const MAX_PIECE = 256 * 1024;
export interface Piece {
  path: string;
  size: number;
  at: number;
  media: Media | null;
  from: number;
  /** base64 */
  data: string;
}
/** A clip is asked for in hundreds of pieces, and whether a folder is one of this machine's projects takes a look at every session. */
const lately = new Map<string, { folder: string; until: number }>();
async function folderLately(folderIn: unknown): Promise<string> {
  const key = String(folderIn ?? "");
  const had = lately.get(key);
  if (had && had.until > Date.now()) return had.folder;
  const folder = await resolveFolder(folderIn);
  if (lately.size > 50) lately.clear();
  lately.set(key, { folder, until: Date.now() + 60_000 });
  return folder;
}
/** Rule 366: a piece of any file of the project as it is, never of one that looks like a key store. */
export async function codePiece(folderIn: unknown, rel: unknown, fromIn: unknown, lengthIn: unknown): Promise<Piece> {
  const f = await fileIn(folderIn, rel, await folderLately(folderIn));
  if (f.hidden) throw Object.assign(new Error(f.hidden), { status: 403 });
  const from = Math.min(f.size, Math.max(0, Math.floor(Number(fromIn)) || 0));
  const length = Math.min(f.size - from, MAX_PIECE, Math.max(0, Math.floor(Number(lengthIn)) || 0));
  const fh = await fsp.open(f.abs, "r");
  try {
    const head = Buffer.alloc(Math.min(f.size, 300));
    await fh.read(head, 0, head.length, 0);
    const data = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const { bytesRead } = await fh.read(data, got, length - got, from + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    return { path: f.path, size: f.size, at: f.at, media: mediaOf(head), from, data: data.subarray(0, got).toString("base64") };
  } finally {
    await fh.close();
  }
}

// ─── checkpoints (undo) ───

export const WHO = { GIT_AUTHOR_NAME: "Daedalus", GIT_AUTHOR_EMAIL: "daedalus@localhost", GIT_COMMITTER_NAME: "Daedalus", GIT_COMMITTER_EMAIL: "daedalus@localhost" };

/**
 * Remember the project's files as they are now. Returns the checkpoint, or the newest one when nothing changed
 * since it. Null when the folder has no git (nothing to remember with). Never throws for the caller's sake.
 */
export async function codeCheckpoint(folderIn: unknown, label: string): Promise<Checkpoint | null> {
  const folder = await resolveFolder(folderIn);
  const CP_PREFIX = await cpPrefix(folder);
  if (!(await isRepo(folder))) return null;
  const tree = await snapshotTree(folder);
  const existing = await listCheckpoints(folder);
  if (existing[0]) {
    const t = await git(folder, ["rev-parse", "--verify", "-q", `${CP_PREFIX}${existing[0].id}^{tree}`]);
    if (t.code === 0 && one(t.out) === tree) return existing[0];
  }
  const head = await headCommit(folder);
  const text = (label || "checkpoint").replace(/\s+/g, " ").trim().slice(0, 160);
  const c = await git(folder, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", text], { env: WHO });
  const sha = one(c.out);
  if (c.code !== 0 || !sha) throw new Error(`Couldn't save a checkpoint: ${said(c)}`);
  const id = Date.now().toString(36);
  const u = await git(folder, ["update-ref", `${CP_PREFIX}${id}`, sha]);
  if (u.code !== 0) throw new Error(`Couldn't save a checkpoint: ${said(u)}`);
  for (const old of existing.slice(CP_KEEP - 1)) await git(folder, ["update-ref", "-d", `${CP_PREFIX}${old.id}`]);
  return { id, at: Date.now(), label: text };
}

/** Do the project's files differ from what a checkpoint holds? True when the checkpoint is gone (can't tell = assume so). */
export async function changedSince(folderIn: unknown, id: unknown): Promise<boolean> {
  const folder = await resolveFolder(folderIn);
  const CP_PREFIX = await cpPrefix(folder);
  if (typeof id !== "string" || !/^[a-z0-9]{6,14}$/.test(id) || !(await isRepo(folder))) return true;
  const t = await git(folder, ["rev-parse", "--verify", "-q", `${CP_PREFIX}${id}^{tree}`]);
  if (t.code !== 0) return true;
  return one(t.out) !== (await snapshotTree(folder));
}

/**
 * Put the project's files back as they were at a checkpoint. The current files are checkpointed first ("before
 * undo"), so this can itself be undone. Files made since the checkpoint are removed; commits are left alone.
 */
export async function codeRestore(folderIn: unknown, id: unknown): Promise<{ reply: string; undo?: Checkpoint | null }> {
  const folder = await resolveFolder(folderIn);
  const CP_PREFIX = await cpPrefix(folder);
  if (typeof id !== "string" || !CP_ID_RE.test(id)) throw new Error("bad checkpoint");
  const ref = `${CP_PREFIX}${id}`;
  const c = await git(folder, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
  if (c.code !== 0) throw new Error("That checkpoint isn't there any more.");
  const target = one(c.out);
  const undo = await codeCheckpoint(folder, "before undo");
  const now = await snapshotTree(folder);
  const added = await git(folder, ["diff", "--name-only", "--diff-filter=A", "-z", target, now]);
  const extra = added.out.split("\0").filter(Boolean);
  for (const rel of extra) {
    const abs = path.resolve(folder, rel);
    if (inside(folder, abs) && !samePath(abs, folder)) await fsp.rm(abs, { force: true }).catch(() => {});
  }
  const r = await git(folder, ["restore", `--source=${target}`, "--worktree", "--", "."], { timeoutMs: 120_000 });
  // an empty checkpoint has nothing to restore: git says the pathspec matched nothing, which is fine
  if (r.code !== 0 && !/did not match any file/i.test(r.err)) throw new Error(`Couldn't put the files back: ${said(r)}`);
  return { reply: `The files are back as they were at that checkpoint${extra.length ? ` (${extra.length} file${extra.length > 1 ? "s" : ""} made since then removed)` : ""}. Commits were left alone. To reverse this, restore "before undo".`, undo };
}

/** One file back to how it is in the last commit (a checkpoint is taken first). */
export async function codeDiscard(folderIn: unknown, rel: unknown): Promise<{ reply: string }> {
  const folder = await resolveFolder(folderIn);
  const abs = await insidePath(folder, rel);
  const p = path.relative(folder, abs).replace(/\\/g, "/");
  if (!p) throw new Error("Which file?");
  await codeCheckpoint(folder, `before discarding ${p}`);
  const tracked = await git(folder, ["cat-file", "-e", `HEAD:${p}`]);
  if (tracked.code === 0) {
    const r = await git(folder, ["restore", "--source=HEAD", "--worktree", "--", p]);
    if (r.code !== 0) throw new Error(`Couldn't put ${p} back: ${said(r)}`);
    return { reply: `${p} is back as it was in the last commit.` };
  }
  await fsp.rm(abs, { force: true });
  return { reply: `${p} was new, so it was removed.` };
}

// ─── branch, commit, push, pull request ───

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

/** Start a branch for a task from where the folder is now (uncommitted changes come along). */
export async function codeBranch(folderIn: unknown, nameIn: unknown): Promise<{ reply: string; branch: string }> {
  const folder = await resolveFolder(folderIn);
  if (!(await isRepo(folder))) throw new Error("This folder has no git history yet, so there is nothing to branch from.");
  const raw = typeof nameIn === "string" ? nameIn.trim() : "";
  const name = BRANCH_RE.test(raw) && !raw.includes("..") && !raw.endsWith("/") && !raw.endsWith(".lock") ? raw : `task/${slug(raw) || Date.now().toString(36)}`;
  const ok = await git(folder, ["check-ref-format", "--branch", name]);
  if (ok.code !== 0) throw new Error("That isn't a name git accepts for a branch.");
  const exists = await git(folder, ["rev-parse", "--verify", "-q", `refs/heads/${name}`]);
  const r = await git(folder, exists.code === 0 ? ["switch", name] : ["switch", "-c", name]);
  if (r.code !== 0) throw new Error(`Couldn't ${exists.code === 0 ? "switch to" : "start"} ${name}: ${said(r)}`);
  return { branch: name, reply: exists.code === 0 ? `Switched to the branch ${name}.` : `Started the branch ${name} from here. Work from now on stays off the main line until you merge it.` };
}

/** Commit everything that changed (or the named files) on the current branch. Hooks run; nothing is pushed. */
export async function codeCommit(folderIn: unknown, messageIn: unknown, filesIn?: unknown, author?: { name: string }): Promise<{ reply: string; hash?: string }> {
  const folder = await resolveFolder(folderIn);
  if (!(await isRepo(folder))) throw new Error("This folder has no git history. Make the project with git, or run `git init` there.");
  const message = typeof messageIn === "string" ? messageIn.trim().slice(0, 4000) : "";
  if (!message) throw new Error("Say what changed: a commit needs a message.");
  const files = Array.isArray(filesIn) ? filesIn.filter((f): f is string => typeof f === "string").slice(0, 500) : [];
  const paths: string[] = [];
  for (const f of files) paths.push(path.relative(folder, await insidePath(folder, f)).replace(/\\/g, "/"));
  const add = await git(folder, ["add", "-A", "--", ...(paths.length ? paths : ["."])], { timeoutMs: 120_000 });
  if (add.code !== 0) throw new Error(`git couldn't stage the changes: ${said(add)}`);
  const staged = await git(folder, ["diff", "--cached", "--quiet"]);
  if (staged.code === 0) return { reply: "Nothing to commit: the files match the last commit." };
  // the machine's own git identity signs the commit; who asked for it is added as a trailer when it wasn't the owner
  const who = await git(folder, ["config", "user.email"]);
  const env = who.code === 0 && one(who.out) ? undefined : WHO;
  const full = author?.name ? `${message}\n\nRequested-by: ${author.name.replace(/[<>\r\n]/g, "").slice(0, 60)}` : message;
  const c = await git(folder, ["commit", "-F", "-", ...(paths.length ? ["--", ...paths] : [])], { stdin: full, env, timeoutMs: 180_000 });
  if (c.code !== 0) throw new Error(`The commit didn't go through: ${said(c)}`);
  const h = await git(folder, ["rev-parse", "--short", "HEAD"]);
  return { hash: one(h.out), reply: `Committed as ${one(h.out)}: ${one(message)}` };
}

/** Push the current branch to origin (setting its upstream). Never forces. */
export async function codePush(folderIn: unknown, opts: { allowBase?: boolean } = {}): Promise<{ reply: string }> {
  const folder = await resolveFolder(folderIn);
  const st = await codeStatus(folder);
  if (!st.git || !st.branch) throw new Error("There is no branch to push here.");
  if (!st.remote) throw new Error("This project isn't connected to GitHub yet (it has no remote). Create the repository on GitHub and add it as origin on that machine.");
  if (st.onBase && !opts.allowBase) throw new Error(`This is ${st.branch}, the main line. Start a branch for the task first, or push the main line on purpose.`);
  const r = await git(folder, ["push", "-u", "origin", st.branch], { timeoutMs: 180_000 });
  if (r.code !== 0) throw new Error(`The push didn't go through: ${said(r)}${/rejected|non-fast-forward/i.test(r.err) ? " GitHub has commits this copy lacks: bring them in first (Pull)." : ""}`);
  return { reply: `Pushed ${st.branch} to ${st.remote}.` };
}

/** Bring in the branch's commits from origin, only when that needs no merge (fast-forward). */
export async function codePull(folderIn: unknown): Promise<{ reply: string }> {
  const folder = await resolveFolder(folderIn);
  // not `git pull`: it reads back .git/FETCH_HEAD, which any other fetch in this folder writes too (rule 30)
  const f = await git(folder, ["fetch"], { timeoutMs: 180_000 });
  if (f.code !== 0) throw new Error(`Couldn't get GitHub's commits: ${said(f)}`);
  const r = await git(folder, ["merge", "--ff-only", "@{u}"], { timeoutMs: 180_000 });
  if (r.code !== 0) throw new Error(`Couldn't bring in GitHub's commits without a merge: ${said(r)}`);
  return { reply: /Already up to date/i.test(r.out) ? "Already up to date with GitHub." : "Brought in the newer commits from GitHub." };
}

export interface PrInfo {
  url: string;
  number: number;
  title: string;
  state: string;
  draft?: boolean;
  checks?: { passing: number; failing: number; pending: number };
  review?: string;
}

/** The pull request for the current branch, when the GitHub CLI is signed in here and one exists. */
export async function codePrStatus(folderIn: unknown): Promise<{ pr: PrInfo | null; why?: string }> {
  const folder = await resolveFolder(folderIn);
  const r = await run("gh", ["pr", "view", "--json", "url,number,title,state,isDraft,statusCheckRollup,reviewDecision"], folder, { timeoutMs: 30_000 });
  if (r.missing) return { pr: null, why: "The GitHub CLI isn't installed on that machine." };
  if (r.code !== 0) return { pr: null, why: /no pull requests found/i.test(r.err) ? undefined : /auth|logged/i.test(r.err) ? "The GitHub CLI isn't signed in on that machine (`gh auth login` in a normal terminal)." : said(r) };
  try {
    const j = JSON.parse(r.out) as { url: string; number: number; title: string; state: string; isDraft?: boolean; reviewDecision?: string; statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[] };
    const checks = { passing: 0, failing: 0, pending: 0 };
    for (const c of j.statusCheckRollup ?? []) {
      const v = (c.conclusion || c.state || c.status || "").toUpperCase();
      if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(v)) checks.passing++;
      else if (["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED"].includes(v)) checks.failing++;
      else checks.pending++;
    }
    return { pr: { url: j.url, number: j.number, title: j.title, state: j.state, draft: j.isDraft, review: j.reviewDecision || undefined, ...(j.statusCheckRollup?.length ? { checks } : {}) } };
  } catch {
    return { pr: null, why: "GitHub's answer couldn't be read." };
  }
}

/** Open a pull request for the current branch (pushing it first when needed). Uses that machine's GitHub CLI sign-in. */
export async function codePr(folderIn: unknown, input: { title?: unknown; body?: unknown; draft?: unknown }): Promise<{ reply: string; url?: string }> {
  const folder = await resolveFolder(folderIn);
  const st = await codeStatus(folder);
  if (!st.git || !st.branch) throw new Error("There is no branch here to open a pull request from.");
  if (st.onBase) throw new Error(`This is ${st.branch}, the main line: a pull request needs its own branch. Start a branch for the task first.`);
  if (st.files.length) throw new Error(`${st.files.length} changed file${st.files.length > 1 ? "s aren't" : " isn't"} committed yet. Commit first, so the pull request holds the work.`);
  if (!st.upstream || (st.ahead ?? 0) > 0) await codePush(folder);
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 200) : "";
  const body = wholeText(input.body, 8000, "a pull request's text");
  const args = ["pr", "create", ...(title ? ["--title", title, "--body", body || " "] : ["--fill"]), ...(input.draft === true ? ["--draft"] : [])];
  const r = await run("gh", args, folder, { timeoutMs: 90_000 });
  if (r.missing) throw new Error("The GitHub CLI isn't installed on that machine, so it can't open a pull request.");
  const url = (r.out + r.err).match(/https:\/\/github\.com\/[^\s]+\/pull\/\d+/)?.[0];
  if (r.code !== 0 && !url) throw new Error(`The pull request wasn't opened: ${said(r)}`);
  return { url, reply: /already exists/i.test(r.err) ? `A pull request for ${st.branch} already exists: ${url}` : `Opened a pull request for ${st.branch}: ${url}` };
}
