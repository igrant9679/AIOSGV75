/**
 * Fleet -> "Windows popping up?": what the window recorder (scripts/window-watch.ps1 -Json) found, cleaned and
 * put into plain words. Pure and client-safe: no files, no processes; tested by scripts/test-window-watch.mjs.
 *
 * The report is made by a script on a machine and may arrive from another machine, so nothing in it is trusted:
 * every field is checked, cut to a length and counted to a cap before it is stored or shown.
 */

export interface WatchStart {
  /** the program that started, then what started it, then what started that: "llama-server.exe <- ollama.exe" */
  chain: string;
  /** its command line, cut to 110 characters by the script, key-like strings blanked */
  cmd: string;
}

export interface WatchWindow {
  /** HH:mm:ss on that machine's clock */
  at: string;
  kind: "terminal" | "box";
  title: string;
  /** "1186x618" */
  size: string;
  /** the program that owns the window (for a terminal window that is the terminal, not the cause) */
  owner: string;
  /** programs that started within 2.5 seconds before it */
  started: WatchStart[];
}

/**
 * A box: a window without a title bar that stays above the others, has no title or is a tool window (rule 252). A
 * notification, a floating panel, or an empty box nobody can place. What is in it is never read.
 */
export interface WatchPopup {
  /** when it first showed, HH:mm:ss there */
  at: string;
  owner: string;
  /** what the program says it is, from its own file: "Norton 360, Gen Digital Inc." */
  about: string;
  /** the window's class, a name its makers gave it: "GeniumToaster" */
  cls: string;
  title: string;
  size: string;
  /** "lower right", "" when unknown; `other`: not on the main screen */
  place: string;
  other: boolean;
  /** the program, and what started it */
  chain: string;
  /** how often it showed, and the longest it stayed (seconds) */
  times: number;
  longest: number;
  /** on screen already when the recording began / still there when it ended */
  here: boolean;
  still: boolean;
  /** it belongs to the app that was in front: often just its menu or panel */
  own: boolean;
}

export interface WatchReport {
  seconds: number;
  /** every new window, ordinary apps included */
  windows: number;
  programs: number;
  terminals: number;
  boxes: number;
  noted: WatchWindow[];
  /** ordinary apps' windows, by program */
  others: { name: string; count: number }[];
  /** for terminal windows: what started the programs that started then, most often first */
  blamed: { chain: string; count: number }[];
  /** launchers still waiting behind a message box (which may be hidden) */
  waiting: { since: string; chain: string; cmd: string }[];
  /** boxes that were on screen or came up; empty from a machine that doesn't tell yet */
  popups: WatchPopup[];
}

/** What is on screen at this moment: every box, message box and terminal by name, ordinary windows only counted. */
export interface WatchLook {
  /** HH:mm:ss there */
  at: string;
  boxes: (WatchPopup & { kind: "popup" | "box" | "terminal" })[];
  windows: { name: string; count: number }[];
}

export const WATCH_MIN = 30;
export const WATCH_MAX = 900;
export const WATCH_DEFAULT = 180;

/** How long to record: a whole number of seconds between half a minute and fifteen minutes. */
export function cleanSeconds(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return WATCH_DEFAULT;
  return Math.min(WATCH_MAX, Math.max(WATCH_MIN, n));
}

const text = (v: unknown, max: number) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f\u007f]+/g, " ")
        .trim()
        .slice(0, max)
    : "";
const count = (v: unknown, max = 100_000) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : 0;
};
const list = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object").slice(0, max) : []) as Record<string, unknown>[];
const sizeOf = (v: unknown) => (/^\d{1,5}x\d{1,5}$/.test(String(v)) ? String(v) : "");
const PLACE = /^(upper|middle|lower) (left|middle|right)( other)?$/;
const popup = (w: Record<string, unknown>): WatchPopup => {
  const m = PLACE.exec(text(w.place, 30));
  return {
    at: clock(w.at),
    owner: text(w.owner, 60),
    about: text(w.about, 100),
    cls: text(w.class ?? w.cls, 60),
    title: text(w.title, 80),
    size: sizeOf(w.size),
    place: m ? `${m[1]} ${m[2]}` : "",
    other: !!m?.[3],
    chain: text(w.chain, 200),
    times: count(w.times) || 1,
    longest: count(w.longest, WATCH_MAX),
    here: w.here === true,
    still: w.still === true,
    own: w.own === true,
  };
};
const clock = (v: unknown) => (typeof v === "string" && /^\d{2}:\d{2}:\d{2}$/.test(v) ? v : "");

/** The script's JSON, checked field by field. Null when it isn't a report at all. */
export function cleanReport(raw: unknown): WatchReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!("windows" in r) || !("seconds" in r)) return null;
  const starts = (v: unknown): WatchStart[] =>
    list(v, 8)
      .map((s) => ({ chain: text(s.chain, 200), cmd: text(s.cmd, 120) }))
      .filter((s) => s.chain);
  return {
    seconds: count(r.seconds, WATCH_MAX),
    windows: count(r.windows),
    programs: count(r.programs),
    terminals: count(r.terminals),
    boxes: count(r.boxes),
    noted: list(r.noted, 60).map((w) => ({ at: clock(w.at), kind: w.kind === "box" ? "box" : "terminal", title: text(w.title, 80), size: sizeOf(w.size), owner: text(w.owner, 60), started: starts(w.started) })),
    others: list(r.others, 20)
      .map((o) => ({ name: text(o.name, 60), count: count(o.count) }))
      .filter((o) => o.name && o.count),
    blamed: list(r.blamed, 12)
      .map((b) => ({ chain: text(b.chain, 200), count: count(b.count) }))
      .filter((b) => b.chain && b.count),
    waiting: list(r.waiting, 10)
      .map((w) => ({ since: clock(w.since), chain: text(w.chain, 200), cmd: text(w.cmd, 120) }))
      .filter((w) => w.chain),
    popups: list(r.popups, 24)
      .map(popup)
      .filter((p) => p.owner),
  };
}

/** The look's JSON, checked the same way. Null when it isn't one. */
export function cleanLook(raw: unknown): WatchLook | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.boxes) || !Array.isArray(r.windows)) return null;
  return {
    at: clock(r.at),
    boxes: list(r.boxes, 40)
      .map((w) => ({ ...popup(w), kind: w.kind === "box" ? ("box" as const) : w.kind === "terminal" ? ("terminal" as const) : ("popup" as const) }))
      .filter((p) => p.owner),
    windows: list(r.windows, 20)
      .map((o) => ({ name: text(o.name, 60), count: count(o.count) }))
      .filter((o) => o.name && o.count),
  };
}

/**
 * Boxes whose program's file name alone tells the owner nothing, or something wrong. Only what was seen for
 * certain: Norton's toaster drew an empty white box on a PC of the owner's (2026-12-28).
 */
const SHELL = /^(StartMenuExperienceHost|SearchHost|ShellHost|TextInputHost|LockApp)\.exe$/i;
const KNOWN: { owner: RegExp; cls?: RegExp; say: string }[] = [
  { owner: /^NortonUI\.exe$/i, cls: /toaster/i, say: "Norton's own notification window. If it is empty, Norton didn't draw it: it does no harm, and Norton's Settings → Notifications has the switches for its offers and activity alerts." },
  { owner: /^ShellExperienceHost\.exe$/i, say: "Where Windows shows notifications, from any app." },
  { owner: SHELL, say: "Part of Windows itself: the Start menu, search, quick settings or the touch keyboard." },
];
export const knownBox = (p: { owner: string; cls: string }): string => KNOWN.find((k) => k.owner.test(p.owner) && (!k.cls || k.cls.test(p.cls)))?.say ?? "";

const PLACES: Record<string, string> = { "upper middle": "top of the screen", "lower middle": "bottom of the screen", "middle middle": "middle of the screen", "middle left": "left side of the screen", "middle right": "right side of the screen" };
/** "lower right corner of the screen", "" when unknown */
export const placeWords = (p: { place: string; other: boolean }): string => (p.place ? `${PLACES[p.place] ?? `${p.place} corner`}${p.other ? ", on another screen" : ""}` : "");

/** Whose it is: "NortonUI.exe (Norton 360, Gen Digital Inc.)" */
const whose = (p: WatchPopup) => `${p.owner}${p.about ? ` (${p.about})` : ""}`;

/** One box in a sentence: "NortonUI.exe (Norton 360, Gen Digital Inc.): a box with no title, 448x310, lower right corner" */
export function boxLine(p: WatchPopup & { kind?: "popup" | "box" | "terminal" }): string {
  const what = p.kind === "terminal" ? "a terminal window" : p.kind === "box" ? "a message box" : "a box";
  return [`${whose(p)}: ${what} ${p.title ? `titled "${p.title}"` : "with no title"}`, p.size, placeWords(p)].filter(Boolean).join(", ");
}

/** How a recorded box behaved: "3 times from 14:43:50, up to 12 seconds" / "there the whole time" */
export function boxTimes(p: WatchPopup): string {
  if (p.here && p.still && p.times === 1) return "there the whole time";
  const long = p.longest ? `, ${p.times > 1 ? "up to " : "for "}${many(p.longest, "second")}` : "";
  const first = p.here ? "there when the recording began" : `${p.times > 1 ? "first " : ""}at ${p.at || "an unknown time"}`;
  return `${p.times > 1 ? `${p.times} times, ` : ""}${first}${long}${p.still ? ", still there at the end" : ""}`;
}

/** A box with no title first: it is the one nobody can place. */
const untitledFirst = (a: WatchPopup, b: WatchPopup) => Number(!!a.title) - Number(!!b.title);

/** What a look found, in a sentence, and one line per box. The owner's app in front comes last. */
export function lookSay(l: WatchLook): { headline: string; lines: { text: string; note: string }[]; windows: string } {
  const boxes = [...l.boxes].sort((a, b) => Number(a.own) - Number(b.own) || untitledFirst(a, b));
  const windows = l.windows.reduce((n, o) => n + o.count, 0);
  return {
    headline: boxes.length ? `${many(boxes.length, "box", "boxes")} on screen${l.at ? ` at ${l.at}` : ""}${windows ? `, besides ${many(windows, "ordinary window")}` : ""}.` : `No box is on screen${l.at ? ` at ${l.at}` : ""}${windows ? `, only ${many(windows, "ordinary window")}` : ""}. If it comes and goes, record instead.`,
    windows: l.windows.length ? `Ordinary windows: ${l.windows.map((o) => `${o.count} × ${o.name}`).join(", ")}` : "",
    lines: boxes.map((p) => ({ text: `${boxLine(p)}${p.own ? ". It belongs to the app in front, so it may just be its menu or panel" : ""}.`, note: knownBox(p) })),
  };
}

/** Programs that host a console's window or start with every console program: never the cause. */
const HOSTS = /^(conhost|openconsole|windowsterminal|backgroundtaskhost|runtimebroker|dllhost|svchost|wmiprvse|searchprotocolhost|taskhostw)\.exe$/i;

/** The first program of a chain, and the one that started it: "llama-server.exe <- ollama.exe <- cmd.exe" -> both. */
const head = (chain: string) => chain.split(" <- ").map((s) => s.trim());

export interface Verdict {
  /** quiet: nothing to see; found: terminal windows or message boxes appeared, or a launcher is stuck */
  level: "quiet" | "found";
  headline: string;
  /** one line per likely cause, most often first: "llama-server.exe, started by ollama.exe (4 windows)" */
  causes: string[];
  /** said above the causes when several programs started at those moments, so the list isn't read as "all of these did it" */
  lead?: string;
  /** one line per box that was on screen or came up (rule 252): whose it is, and how it behaved */
  boxes?: { text: string; note: string }[];
}

const minutes = (s: number) => (s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/**
 * The report in plain words. A terminal window belongs to the terminal, so the cause is named from the programs
 * that started at that moment, leaving out the ones that start with any console program. Boxes are named each,
 * the ones of the app that was in front last: usually its own menu, but an empty one may well be what was asked about.
 */
export function verdict(r: WatchReport): Verdict {
  const terminals = r.noted.filter((w) => w.kind === "terminal").length || r.terminals;
  const boxes = r.noted.filter((w) => w.kind === "box");
  const causes: string[] = [];
  let programs = 0;
  for (const b of r.blamed) {
    const [prog, parent] = head(b.chain);
    if (!prog || HOSTS.test(prog)) continue;
    causes.push(`${prog}${parent ? `, started by ${parent}` : ", whose starter is no longer running"} (${many(b.count, "window")})`);
    programs++;
    if (causes.length >= 5) break;
  }
  for (const b of boxes.slice(0, 5)) causes.push(`A message box${b.title ? ` titled "${b.title}"` : ""} from ${b.owner || "a program that is gone"}, at ${b.at || "an unknown time"}`);
  for (const w of r.waiting.slice(0, 5)) {
    const [, parent] = head(w.chain);
    causes.push(`A launcher has been waiting behind a message box since ${w.since || "before the recording"}${parent ? `, started by ${parent}` : ""}: ${w.cmd}`);
  }
  // the Start menu and the like open because someone pressed something: never what "came up by itself"
  const usual = (p: WatchPopup) => p.own || SHELL.test(p.owner);
  const popups = [...r.popups].sort((a, b) => Number(usual(a)) - Number(usual(b)) || untitledFirst(a, b) || b.times - a.times);
  const named = popups.length ? { boxes: popups.map((p) => ({ text: `${boxLine(p)}: ${boxTimes(p)}${p.own ? ". It belongs to the app that was in front, so it may just be its menu or panel" : ""}.`, note: knownBox(p) })) } : {};
  const loose = popups.filter((p) => !usual(p));
  const came = loose.reduce((n, p) => n + p.times - (p.here ? 1 : 0), 0);
  const there = loose.filter((p) => p.here).length;
  if (!terminals && !boxes.length && !r.waiting.length && !loose.length) {
    const apps = r.others.reduce((n, o) => n + o.count, 0);
    const own = popups.filter((p) => p.own).reduce((n, p) => n + p.times, 0);
    const normal = [apps ? `${many(apps, "ordinary app window")} did` : "", own ? `the app in front showed ${many(own, "box", "boxes")} of its own` : ""].filter(Boolean).join(", and ");
    return { level: "quiet", headline: `No terminal window or message box opened in ${minutes(r.seconds)}${normal ? ` (${normal}, which is normal)` : ""}.`, causes: [], ...named };
  }
  if (!terminals && !boxes.length && !r.waiting.length && !came) return { level: "found", headline: `Nothing new came up in ${minutes(r.seconds)}, but ${many(there, "box was", "boxes were")} on screen already.`, causes: [], ...named };
  const parts = [terminals ? many(terminals, "terminal window") : "", boxes.length ? many(boxes.length, "message box", "message boxes") : "", r.waiting.length ? many(r.waiting.length, "stuck launcher") : "", came ? `a box came up ${came === 1 ? "once" : `${came} times`}` : ""].filter(Boolean);
  const lead = programs > 1 ? "Programs that started at those moments, the one seen most often first. The first is the likely cause; the others may just have started at the same time." : undefined;
  const headline = parts.join(", ");
  return { level: "found", headline: `${headline[0].toUpperCase()}${headline.slice(1)} in ${minutes(r.seconds)}${there ? `, and ${many(there, "was", "were")} there already` : ""}.`, causes, ...(lead ? { lead } : {}), ...named };
}

export interface WatchState {
  /** when the recording started (ms) */
  startedAt?: number;
  seconds?: number;
  /** who asked: "here" or another machine's label */
  by?: string;
  finishedAt?: number;
  report?: WatchReport;
  error?: string;
}

/**
 * A recording kept on this machine, made by whichever version ran then: a list it didn't have yet is an empty one.
 * (Rule 252 added `popups`, and every recording from before it answered "popups is not iterable", 2026-12-28.)
 */
export function storedWatch(raw: unknown): WatchState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const s = raw as WatchState;
  if (!s.report || typeof s.report !== "object") return s;
  return { ...s, report: { ...s.report, noted: s.report.noted ?? [], others: s.report.others ?? [], blamed: s.report.blamed ?? [], waiting: s.report.waiting ?? [], popups: s.report.popups ?? [] } };
}

/** Still recording? A recording whose time passed a minute ago without a result did not finish (a restart ends it). */
export function watchPhase(s: WatchState, now: number): "idle" | "running" | "lost" | "done" | "failed" {
  if (!s.startedAt) return "idle";
  if (s.error) return "failed";
  if (s.finishedAt && s.report) return "done";
  return now < s.startedAt + ((s.seconds ?? WATCH_DEFAULT) + 60) * 1000 ? "running" : "lost";
}
