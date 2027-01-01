import { isHomeFolder, normFolder } from "./workbenchRules";

/**
 * Rule 364: a file named in a session's words opens in the Workbench, at its line. Pure, tested by scripts/test-file-links.mjs.
 *
 * Coding sessions write the files they worked on as links: "src/cart.ts:12", relative to the folder they work in, or with the whole place on their
 * machine. To a browser that is an address on Daedalus itself, so such a link led back to the page it stood on.
 */

export interface FileSpot {
  /** as it was written, without the line: "src/cart.ts", "C:/work/shop/plan b.zip" */
  file: string;
  line?: number;
  /** the last line, where several were named */
  to?: number;
}

/** Where a file opens: a project folder on a machine, the file in it, and the line. */
export interface FileAt extends FileSpot {
  host: string;
  folder: string;
}

const WEB = /^(?:https?|mailto|obsidian|data|javascript|vscode|tel|ftp|wss?|blob|about):/i;
/** "shop.example.com/prices" and "www.…": an address whose beginning was left out */
const SITE = /^(?:www\.|(?:[a-z0-9-]+\.)+(?:com|org|net|io|app|dev|gov|edu|us|uk|de)(?:[/:?#]|$))/i;
/** files that have no ending */
const BARE = /^(?:makefile|dockerfile|containerfile|procfile|gemfile|rakefile|license|readme|changelog|codeowners|\.[a-z][\w.-]*)$/i;
const LINES = /(?:#L(\d{1,7})(?:C\d+)?(?:-L?(\d{1,7})(?:C\d+)?)?|:(\d{1,7})(?::\d{1,5})?(?:-(\d{1,7})(?::\d{1,5})?)?)$/;

const decoded = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * Where a link's "#…" begins, which names a place in the file; -1 = it has none. A "#" can also belong to a name ("src/C#/a.cs", "plan #2.md"):
 * it does while no whole file name stands before it and one still follows.
 */
function partAt(s: string): number {
  for (let i = s.indexOf("#"); i >= 0; i = s.indexOf("#", i + 1)) {
    const before = s.slice(0, i).split(/[\\/]/).pop() ?? "";
    const after = s.slice(i + 1);
    if (!s.slice(0, i) || /[^.]\.[a-z0-9_]{1,12}$/i.test(before) || BARE.test(before) || !(/^[\\/]./.test(after) || /\.[a-z0-9_]{1,12}(?=$|[#:])/i.test(after))) return i;
  }
  return -1;
}

/** The file a link names, and the line. Null: it names a web page, a place on the page, or nothing that looks like a file. */
export function spotOf(href: string): FileSpot | null {
  if (href.length > 4_000) return null;
  const raw = href.trim().replace(/^<(.*)>$/, "$1");
  const at = partAt(raw);
  // the "#…" goes before "%23" becomes a "#" that belongs to the name; only a line's stays
  let s = decoded(at < 0 ? raw : raw.slice(0, at) + (LINES.exec(raw.slice(at))?.index === 0 ? raw.slice(at) : "")).replace(/^<(.*)>$/, "$1").trim();
  if (!s || s.length > 600 || /[\r\n\0]/.test(s) || WEB.test(s)) return null;
  s = s.replace(/^file:\/\/(?:localhost)?\/*(?=[a-z]:)/i, "").replace(/^file:\/\/(?=\/)/i, "");
  const m = LINES.exec(s);
  if (m) s = s.slice(0, m.index);
  s = s.replace(/\\/g, "/");
  if (SITE.test(s) || /^[a-z][a-z0-9+.-]+:/i.test(s) || /[<>"|?*{}]/.test(s)) return null;
  const last = s.split("/").filter(Boolean).pop() ?? "";
  if (!last || last === "." || last === ".." || last === "~" || /^[a-z]:$/i.test(last)) return null;
  // one word is a file only when it looks like one: "here", "url" are what a model writes when it has no address
  if (!s.includes("/") && !/[^.]\.[a-z0-9_]{1,12}$/i.test(last) && !BARE.test(last)) return null;
  const [line, to] = [Number(m?.[1] ?? m?.[3] ?? 0), Number(m?.[2] ?? m?.[4] ?? 0)];
  return { file: s, ...(line ? { line } : {}), ...(line && to > line ? { to } : {}) };
}

/** A whole place with "." and ".." taken out; null when it leaves its drive. */
function whole(p: string): string | null {
  const [, root, rest] = /^([a-z]:\/|\/{1,2})?(.*)$/i.exec(p.replace(/\\/g, "/"))!;
  if (!root) return null;
  const out: string[] = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (!out.pop()) return null;
  }
  return root + out.join("/");
}

/** The file's place inside a folder ("" = the folder itself); null when it isn't in it. */
const within = (folder: string, file: string): string | null => {
  const f = normFolder(folder);
  const x = normFolder(file);
  return x === f ? "" : x.startsWith(`${f}/`) ? file.replace(/\/+$/, "").slice(f.length + 1) : null;
};

/** The Workbench opens project folders: no home folder, no whole drive. */
const opens = (folder: string): boolean => Boolean(folder) && !isHomeFolder(folder) && /[^/:]/.test(normFolder(folder).replace(/^[a-z]:/, ""));

/**
 * Where a session's link leads. `cwd`: the folder it works in, which its links start from; `folder`: its project's, if that is another;
 * `places`: the other folders sessions of that machine work in, for a file outside its own. Null: no place the Workbench could open.
 */
export function fileAt(href: string, s: { host: string; cwd: string; folder?: string; places?: string[] }): FileAt | null {
  const spot = spotOf(href);
  if (!spot || !s.cwd) return null;
  let file = spot.file;
  const windows = /^[a-z]:/i.test(s.cwd);
  // the way Git Bash writes a drive
  if (windows) file = file.replace(/^\/([a-z])\/(?=.)/i, (_m, d: string) => `${d.toUpperCase()}:/`);
  // "/lib/cart.ts" on Windows is the project's own lib; "/inbox" is no file
  if (windows && /^\/[^/]/.test(file)) {
    if (!/\.[a-z0-9]{1,12}$/i.test(file)) return null;
    file = file.slice(1);
  }
  if (file.startsWith("~")) return null;
  // from the folder it works in; a session that stands in the home folder often means its project's
  const from = /^([a-z]:)?\//i.test(file) ? [""] : [s.cwd, ...(s.folder ? [s.folder] : [])];
  for (const base of from) {
    const abs = whole(base ? `${base}/${file}` : file);
    if (!abs) continue;
    const holds = (f: string) => opens(f) && Boolean(within(f, abs));
    const folder = [s.cwd, s.folder ?? ""].find(holds) ?? (s.places ?? []).filter(holds).sort((a, b) => normFolder(b).length - normFolder(a).length)[0];
    if (folder) return { ...spot, file: within(folder, abs)!, folder, host: s.host };
  }
  return null;
}

/** "12" or "12-20" and back. */
export const lineWords = (a: { line?: number; to?: number }): string => (a.line ? `${a.line}${a.to ? `-${a.to}` : ""}` : "");
export function linesIn(s: string | null | undefined): { line?: number; to?: number } {
  const m = /^(\d{1,7})(?:-(\d{1,7}))?$/.exec(s ?? "");
  if (!m || !Number(m[1])) return {};
  return { line: Number(m[1]), ...(Number(m[2]) > Number(m[1]) ? { to: Number(m[2]) } : {}) };
}

/** The Workbench's address for it. With the session it stands in, where that works in the same folder. */
export function fileHref(a: FileAt, session?: { key: string; cwd: string }): string {
  const q = new URLSearchParams({ folder: a.folder, host: a.host });
  if (session && normFolder(session.cwd) === normFolder(a.folder)) q.set("session", session.key);
  q.set("file", a.file);
  if (a.line) q.set("line", lineWords(a));
  return `/workbench?${q}`;
}

/** A picture a browser shows, by how the file begins and not by its name. */
export function pictureType(head: Uint8Array): string | null {
  const is = (at: number, ...bytes: number[]) => bytes.every((x, i) => head[at + i] === x);
  if (is(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (is(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (is(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  return is(0, 0x52, 0x49, 0x46, 0x46) && is(8, 0x57, 0x45, 0x42, 0x50) ? "image/webp" : null;
}

/** Every folder a file lies in, from the top: "src/shop/cart.ts" → ["", "src", "src/shop"]. */
export const foldersOf = (file: string): string[] => file.split("/").slice(0, -1).reduce((all, part) => [...all, all.at(-1) ? `${all.at(-1)}/${part}` : part], [""]);
