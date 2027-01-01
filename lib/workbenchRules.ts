import { counted } from "./countWords";
import { plainContainer } from "./folderRules";
import { isShort } from "./workHoursRules";

/**
 * Rule 347: what the Workbench opens on, what it offers first, and how a project stands in three words. Pure, tested by scripts/test-workbench.mjs.
 *
 * It listed every folder any session ever started in, newest first: 70 of them, most of them temp folders, the notes vault with its hundred
 * one-question runs, Daedalus's own data and once a Windows folder. And with no place remembered it opened the newest of THIS machine, which on
 * a phone is the machine behind the web front: a ten-day-old test, while two projects were being worked on next door.
 */

export interface BenchSession {
  key: string;
  host: string;
  cwd: string;
  folder?: string;
  project: string;
  projectSource?: string;
  title: string;
  firstPrompt?: string;
  userTurns: number;
  origin?: string;
  updatedAt: number;
  status: string;
  hidden?: boolean;
  indexing?: boolean;
}

export interface BenchPlace {
  host: string;
  /** that machine's label */
  label: string;
  folder: string;
  name: string;
  local: boolean;
  /** when somebody last worked there; 0: no session of anybody's */
  at: number;
  sessions: number;
  /** a session is at work there now, or waits for a yes in its window */
  working: boolean;
  /** not a project: a scratch or system folder, or one where only programs asked their one question */
  other: boolean;
  /** its machine doesn't answer */
  away: boolean;
  /** its machine answers no other one (its sharing is off): nothing there can be read from here */
  closed?: boolean;
}

export const normFolder = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const WORKING = ["running", "waiting"];

/** A home folder is not a project: the server refuses it too. */
const HOME = /^(~|[a-z]:\/users\/[^/]+|\/(home|users)\/[^/]+|\/root)$/;
/** A temp folder, a program's own folder, a tool's hidden folder in the home folder, Codex's folder per chat, Daedalus's own data. */
const NO_PROJECT = [
  /(^|\/)(temp|tmp|appdata|programdata|scratch-workspaces|node_modules)(\/|$)/,
  /^[a-z]:\/(windows|program files[^/]*)(\/|$)/,
  /^([a-z]:)?\/(users|home)\/[^/]+\/\.[^/]+(\/|$)/,
  /\/documents\/codex\/\d{4}-\d\d-\d\d(\/|$)/,
  /\/mission-control\/data(\/|$)/,
];
export const isHomeFolder = (folder: string): boolean => HOME.test(normFolder(folder));
export const notAProject = (folder: string): boolean => plainContainer(folder) || NO_PROJECT.some((re) => re.test(normFolder(folder)));

/** A copy of a project that Claude Code keeps inside it is named by the project: "my-app, copy fix-login". */
export function placeName(folder: string): string {
  const parts = folder.split(/[\\/]/).filter(Boolean);
  const i = parts.findIndex((p, n) => p.toLowerCase() === ".claude" && parts[n + 1]?.toLowerCase() === "worktrees" && parts[n + 2]);
  return i > 0 ? `${parts[i - 1]}, copy ${parts[i + 2]}` : (parts.at(-1) ?? folder);
}

/** "You are reviewing changes another…": a second opinion is a session too, but never the one somebody works in. */
export const isReview = (s: { firstPrompt?: string; title: string }): boolean => /^You are reviewing changes another coding session made/.test(s.firstPrompt ?? s.title);

/** Every folder somebody can open here: where sessions ran, and the projects and copies made from Daedalus (`made`). Last worked in first. */
export function benchPlaces(o: {
  sessions: BenchSession[];
  made: { host: string; folder: string }[];
  /** "host|folder" of folders that were deleted */
  gone: Set<string>;
  here: string;
  label: (host: string) => string;
  away: (host: string) => boolean;
  closed?: (host: string) => boolean;
}): BenchPlace[] {
  const map = new Map<string, BenchPlace>();
  const at = (host: string, folder: string): BenchPlace | null => {
    if (!folder || isHomeFolder(folder)) return null;
    const k = `${host}|${normFolder(folder)}`;
    if (o.gone.has(k)) return null;
    const had = map.get(k);
    if (had) return had;
    const p: BenchPlace = { host, label: o.label(host), folder, name: placeName(folder), local: host === o.here, at: 0, sessions: 0, working: false, other: true, away: o.away(host), ...(o.closed?.(host) ? { closed: true } : {}) };
    map.set(k, p);
    return p;
  };
  for (const s of o.sessions) {
    if (s.indexing || s.hidden) continue;
    const p = at(s.host, s.cwd);
    if (!p || isShort(s)) continue;
    p.sessions++;
    p.at = Math.max(p.at, s.updatedAt);
    p.working ||= WORKING.includes(s.status) && !p.away;
    p.other = notAProject(p.folder);
  }
  for (const m of o.made) {
    const p = at(m.host, m.folder);
    if (p) p.other = false; // the owner made it, wherever it is
  }
  return [...map.values()].sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

/**
 * Where the page opens when its address names nothing: the last place used in this browser, else the project somebody worked in last, on whichever
 * machine. Not a machine that is off or lets no other one in (its files can't be read), and a folder that is no project only when there is nothing else.
 */
export function firstPlace(places: BenchPlace[], last: { host: string; folder: string } | null): BenchPlace | null {
  const there = places.filter((p) => !p.away && !p.closed);
  const kept = last && there.find((p) => p.host === last.host && normFolder(p.folder) === normFolder(last.folder));
  return kept || there.find((p) => !p.other) || there[0] || places[0] || null;
}

/** Its name, and where two of a list are called the same what tells them apart: the folder it is in, or its machine. */
export function nameIn(list: BenchPlace[], p: BenchPlace): string {
  const twins = list.filter((x) => x !== p && x.name.toLowerCase() === p.name.toLowerCase());
  const inside = p.folder.split(/[\\/]/).filter(Boolean).at(-2);
  return [p.name, ...(inside && twins.some((x) => x.host === p.host) ? [`in ${inside}`] : []), ...(twins.some((x) => x.host !== p.host) ? [p.label] : [])].join(" · ");
}

/** The few projects somebody works in lately, one press away. */
export function latelyIn(places: BenchPlace[], n: number): (BenchPlace & { say: string })[] {
  const few = places.filter((p) => !p.other && !p.away && !p.closed && p.at > 0).slice(0, n);
  return few.map((p) => ({ ...p, say: nameIn(few, p) }));
}

/** This folder's sessions, newest first: the ones somebody works in, and the small runs of programs (rule 336). `first`: the one to open. */
export function sessionsIn<T extends BenchSession>(all: T[], place: { host: string; folder: string }): { real: T[]; short: T[]; first?: T } {
  const mine = all.filter((s) => !s.indexing && s.host === place.host && normFolder(s.cwd) === normFolder(place.folder)).sort((a, b) => b.updatedAt - a.updatedAt);
  const real = mine.filter((s) => !isShort(s));
  return { real, short: mine.filter((s) => isShort(s)), first: real.find((s) => !isReview(s)) ?? real[0] };
}

export type Tone = "wait" | "bad" | "well" | "";
export interface Stand {
  say: string;
  tone: Tone;
}

export function sessionStand(s: { status: string; updatedAt: number } | undefined, ago: (t: number) => string): Stand {
  if (!s) return { say: "start one", tone: "" };
  if (s.status === "running") return { say: "at work now", tone: "well" };
  if (s.status === "waiting") return { say: "waits for you", tone: "wait" };
  return { say: `${ago(s.updatedAt)} ago`, tone: "" };
}

export interface FolderStand {
  git: boolean;
  /** false: a project nothing was ever committed in */
  hasCommits?: boolean;
  branch?: string;
  onBase?: boolean;
  remote?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  aheadOfBase?: number;
  files: { added?: number | null; removed?: number | null }[];
}

/** `unread`: the folder couldn't be read (its machine is off): the page says why, and this doesn't go on looking. */
export function changesStand(f: FolderStand | null, unread = false): Stand {
  if (!f) return { say: unread ? "not read" : "…", tone: "" };
  if (!f.git) return { say: "no history", tone: "" };
  return { say: f.files.length ? counted(f.files.length, "file") : "none", tone: "" };
}

/** What is left to do before the work is safe and shared, the most pressing first. */
export function saveStand(f: FolderStand | null, failing: string[], unread = false): Stand {
  if (failing.length) return { say: failing.length === 1 ? "a check fails" : `${failing.length} checks fail`, tone: "bad" };
  if (!f) return { say: unread ? "not read" : "…", tone: "" };
  if (!f.git) return { say: "no history", tone: "" };
  if (f.files.length) return { say: `${f.files.length} to commit`, tone: "" };
  if (f.hasCommits === false) return { say: "nothing yet", tone: "" };
  if (f.remote && (f.ahead || (!f.upstream && !f.onBase && f.aheadOfBase))) return { say: `${f.ahead || f.aheadOfBase} to push`, tone: "" };
  if (f.remote && !f.upstream && f.onBase) return { say: "not pushed yet", tone: "" };
  if (f.remote && f.behind) return { say: `${f.behind} to pull`, tone: "" };
  return { say: f.remote ? "all pushed" : "all committed", tone: "well" };
}
