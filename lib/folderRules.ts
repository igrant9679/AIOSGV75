/**
 * Which folder a path names, and whether that folder is a project (rule 232). Pure: no disk, safe in the browser.
 * Tested by scripts/test-folder-rules.mjs with the names that went wrong.
 *
 * A session's folder is often read out of the commands it ran (lib/projectNames.ts), and a command goes on after the
 * path: "cd C:\code\my-app; git status --short" once became a project called "my-app; git status --short", with its
 * own Word report every morning. `pathsIn` stops where the path does, `cleanFolder` mends the ones already recorded
 * (in the parse cache and in every machine's session record), and `notAProjectName` says why a name isn't a project.
 */

/** Folders that hold projects but are never a project themselves. */
export const CONTAINER_NAMES = new Set([
  "users", "home", "documents", "desktop", "downloads", "pictures", "videos", "music",
  "source", "repos", "code", "projects", "dev", "github", "git", "workspace", "workspaces",
  "sites", "work", "onedrive", "dropbox", "google drive", "icloud drive",
  "outputs", "output", "exports", "screenshots",
]);

/** Sub-folders that are part of a project, not the project. */
export const GENERIC_SUB = new Set([
  "src", "lib", "app", "components", "docs", "doc", "scripts", "data", "assets", "public",
  "test", "tests", "__tests__", "out", "dist", "build", "styles", "pages", "utils", "config",
  "bin", ".vscode", "images", "img", "static", "server", "client", "api", "hooks", "notes",
]);

export function normPath(p: string): string {
  // Git-Bash style /c/Users/x → C:\Users\x
  const msys = p.match(/^[\\/]([a-zA-Z])([\\/].*)?$/);
  const s = msys ? `${msys[1].toUpperCase()}:${msys[2] ?? ""}` : p;
  return s.replace(/\//g, "\\").replace(/\\+$/, "");
}

export function baseName(p: string): string {
  const parts = normPath(p).split("\\");
  return parts[parts.length - 1] ?? "";
}

export function parentOf(p: string): string | null {
  const n = normPath(p);
  const i = n.lastIndexOf("\\");
  return i > 0 ? n.slice(0, i) : null;
}

/**
 * A session can work in a copy of its project that Claude Code keeps inside it, "my-app\\.claude\\worktrees\\fix-login":
 * the project is my-app (rule 268). Without this the hidden folder counted as nowhere, and the session was filed under
 * whatever other folder its commands mentioned.
 */
export const outOfWorktree = (p: string): string => normPath(p).replace(/\\\.claude\\worktrees\\[^\\]+/i, "");

/** Claude Code's folder naming under ~/.claude/projects (C:\a\b-c → C--a-b-c). */
export const encodeProjectDir = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, "-");

/** Is `dir` (a folder's name under ~/.claude/projects) the one for `cwd`? A very long name is cut and ends in a hash. */
export function isProjectDirOf(dir: string, cwd: string): boolean {
  const name = encodeProjectDir(cwd).toLowerCase();
  const d = dir.toLowerCase();
  return name !== "" && (d === name || (name.length > 200 && d.startsWith(name.slice(0, 200))));
}

/**
 * The folder a Claude session works in NOW (rule 248). A session can change its folder: the Claude app then moves its
 * file to the new folder's place under ~/.claude/projects and removes the empty scratch folder it began in, while the
 * file's first lines go on naming that one. So: of the folders the file names (`seen`, in order), the one its own place
 * belongs to; else `home` when it lives there (a session brought from another PC); else the first, as before.
 */
export function livesIn(dir: string, seen: string[], home = ""): string {
  return seen.find((c) => isProjectDirOf(dir, c)) ?? (home && isProjectDirOf(dir, home) ? home : seen[0] ?? "");
}

/** A drive, a home folder, or a folder named like a place projects live (no look at the disk). */
export function plainContainer(p: string): boolean {
  const n = normPath(p);
  if (/^[A-Z]:$/i.test(n) || n === "") return true; // drive root
  if (/^[A-Z]:\\(Users|home)(\\[^\\]+)?$/i.test(n) || /^\/(Users|home)(\/[^/]+)?$/.test(p)) return true; // home folders
  const b = baseName(n).toLowerCase();
  return CONTAINER_NAMES.has(b) || /^onedrive\b/.test(b) || / - documents$/.test(b);
}

// ─── paths inside commands ───

/** Where a command goes on after a path: the next command, or a flag (" -Tail", " --short", " /s"). */
const COMMAND_GOES_ON = /;|&&|\s-{1,2}[A-Za-z?]|\s\/[A-Za-z?](?=\s|$)/;
/** A variable the command fills in later ("$name", "%NAME%"): that part of the path isn't known. */
const VARIABLE = /\$|%[A-Za-z_]\w*%/;
const FILE_LIKE = /[^\\/]\.[A-Za-z0-9]{1,6}$/;

const count = (s: string, c: string) => s.split(c).length - 1;
/** Trailing spaces and punctuation that belong to the sentence or command, not the name ("(old)" keeps its bracket). */
function trimEnd(s: string): string {
  let v = s;
  for (;;) {
    const c = v.at(-1) ?? "";
    if (/[\s.,;&]/.test(c) || (c === ")" && count(v, ")") > count(v, "(")) || (c === "]" && count(v, "]") > count(v, "[")) || (c === "}" && count(v, "}") > count(v, "{"))) v = v.slice(0, -1);
    else return v;
  }
}

/** The path alone, when a command was recorded with it: cut where the command goes on, a variable's part dropped. */
function pathOnly(p: string): string {
  const end = p.search(COMMAND_GOES_ON);
  let s = end >= 0 ? p.slice(0, end) : p;
  const v = s.search(VARIABLE);
  if (v >= 0) s = s.slice(0, Math.max(0, s.lastIndexOf("\\", v), s.lastIndexOf("/", v)));
  return s === p ? p : trimEnd(s);
}

/**
 * A recorded folder, mended: "C:\x\my-app; git status" → "C:\x\my-app", "C:\x\app\data\update.log -Pattern" →
 * "C:\x\app\data" (a file's folder), "C:\Users\me\$n" → "C:\Users\me". One that is only a folder comes back unchanged.
 */
export function cleanFolder(p: string): string {
  const s = pathOnly(p);
  if (s === p) return p;
  return FILE_LIKE.test(s) ? (parentOf(s) ?? s) : s;
}

/**
 * Absolute Windows / POSIX paths mentioned in a command or tool input. A path in quotes goes on to the closing quote;
 * one without ends at the first space, as it does for the shell, unless the words after it plainly carry the path on
 * ("C:\Users\me\LSI Media LLC\Notes" typed without quotes).
 */
export function pathsIn(text: string): string[] {
  const out: string[] = [];
  const t = text.replace(/\\\\/g, "\\");
  // Upper-case drive letter, no second colon: skips regex text like \d\d:\d\d. It stops before the next path.
  for (const m of t.matchAll(/\b[A-Z]:\\(?:(?!\b[A-Z]:\\)[^"'`<>|*?:\r\n])+/g)) {
    const at = m.index ?? 0;
    let v = pathOnly(m[0]);
    if (!/["'`]/.test(t[at - 1] ?? "")) v = toFirstSpace(v);
    v = trimEnd(v);
    if (/[A-Za-z]{2}/.test(v.slice(3)) && !/\\[dswbDSWB][\\+*?{]/.test(v)) out.push(v);
  }
  for (const m of t.matchAll(/(?:^|[\s"'=])(\/(?:Users|home)\/[^\s"'`<>|*?;&$]+)/g)) out.push(m[1]);
  return out;
}

function toFirstSpace(v: string): string {
  for (let i = v.search(/\s/); i >= 0; ) {
    const before = v.slice(0, i);
    const rest = v.slice(i);
    // a file is finished; and the path goes on only if a plain word is followed by another "\" later on
    if (FILE_LIKE.test(before) || !/^\s+(?:-\s+)?[A-Za-z0-9(][^\\]*\\/.test(rest)) return before;
    const next = v.indexOf("\\", i);
    const more = v.slice(next).search(/\s/);
    i = more < 0 ? -1 : next + more;
  }
  return v;
}

// ─── names ───

/** "mission-control" → "Mission Control"; names with spaces or capitals stay as typed. */
export function prettyProject(dir: string): string {
  const b = baseName(dir);
  if (/[A-Z ]/.test(b)) return b;
  return b
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w) => (w.length <= 3 && /^(ai|ui|os|api|sdk|cli|llm|mcp|seo|crm|daf|idm)$/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** A piece of a command, not a name: "update.log -Pattern", "app; git status", "$n". */
export const looksLikeCommand = (name: string): boolean => /[;$|<>{}`]|&&|%\w+%|\s-{1,2}[A-Za-z?]/.test(name);

/** Daedalus's own background work, under any name it has had. */
export const isJobsProject = (name: string): boolean => /^(mission control|daedalus)( - ai control center)? jobs$/i.test(name.trim());

/** A tool's own folder, named by a long number ("9c1e…" of 16 hex digits or more), says nothing to a reader (rule 268). */
export const isHashName = (name: string): boolean => /^(?=.*\d)[0-9a-f]{16,}$/i.test(name.trim());

/** Why a name is no project of the owner's, or null when it may be one. */
export function notAProjectName(name: string | undefined): string | null {
  const n = (name ?? "").trim();
  if (!n || /^(unsorted|none|home|desktop|downloads|documents|tmp|temp|scratch|sandbox)$/i.test(n)) return "no project";
  if (/^[\p{N}\p{P}\p{S}\s]+$/u.test(n) || isHashName(n)) return "no name"; // only figures and signs, in any script
  if (looksLikeCommand(n)) return "a piece of a command";
  if (isJobsProject(n)) return "Daedalus's own work";
  return null;
}

/** A folder made to try something out: never reported on by itself, still there on request. */
export const isTestProject = (name: string): boolean => /\b(self[\s_-]?test|sandbox|scratch)\b/i.test(name.replace(/[_-]+/g, " "));

/**
 * A session's record with its folder and project mended. Machines that are off, retired or not yet updated leave old
 * records behind, so every reader mends them; one with a sound folder comes back as the same object.
 */
export function tidyRow<T extends { project: string; folder?: string }>(r: T): T {
  if (!r.folder) return looksLikeCommand(r.project) ? { ...r, project: "Unsorted" } : r;
  const clean = cleanFolder(r.folder);
  if (clean === r.folder) return r;
  let f: string | null = clean;
  while (f && !plainContainer(f) && GENERIC_SUB.has(baseName(f).toLowerCase())) f = parentOf(f);
  const nowhere = !f || plainContainer(f);
  const named = looksLikeCommand(r.project) || r.project === prettyProject(r.folder); // the name came from the folder
  return { ...r, folder: (nowhere ? clean : f!) || undefined, project: !named ? r.project : nowhere ? "Unsorted" : prettyProject(f!) };
}

// ─── repositories ───

/** "owner/name" of the GitHub remote named in a git config file: origin's, else the first one. */
export function repoFromConfig(config: string): string | undefined {
  const found: [string, string][] = [];
  let remote = "";
  for (const line of config.split(/\r?\n/)) {
    const h = /^\s*\[(.+?)\]\s*$/.exec(line);
    if (h) {
      remote = /^remote "(.+)"$/.exec(h[1])?.[1] ?? "";
      continue;
    }
    const m = remote ? /^\s*url\s*=.*github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?\s*$/i.exec(line) : null;
    if (m) found.push([remote, `${m[1]}/${m[2]}`]);
  }
  return (found.find(([n]) => n === "origin") ?? found[0])?.[1];
}
