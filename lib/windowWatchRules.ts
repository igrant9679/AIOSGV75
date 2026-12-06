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
    noted: list(r.noted, 60).map((w) => ({ at: clock(w.at), kind: w.kind === "box" ? "box" : "terminal", title: text(w.title, 80), size: /^\d{1,5}x\d{1,5}$/.test(String(w.size)) ? String(w.size) : "", owner: text(w.owner, 60), started: starts(w.started) })),
    others: list(r.others, 20)
      .map((o) => ({ name: text(o.name, 60), count: count(o.count) }))
      .filter((o) => o.name && o.count),
    blamed: list(r.blamed, 12)
      .map((b) => ({ chain: text(b.chain, 200), count: count(b.count) }))
      .filter((b) => b.chain && b.count),
    waiting: list(r.waiting, 10)
      .map((w) => ({ since: clock(w.since), chain: text(w.chain, 200), cmd: text(w.cmd, 120) }))
      .filter((w) => w.chain),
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
}

const minutes = (s: number) => (s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/**
 * The report in plain words. A terminal window belongs to the terminal, so the cause is named from the programs
 * that started at that moment, leaving out the ones that start with any console program.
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
  if (!terminals && !boxes.length && !r.waiting.length) {
    const apps = r.others.reduce((n, o) => n + o.count, 0);
    return { level: "quiet", headline: `No terminal window or message box opened in ${minutes(r.seconds)}${apps ? ` (${many(apps, "ordinary app window")} did, which is normal)` : ""}.`, causes: [] };
  }
  const parts = [terminals ? many(terminals, "terminal window") : "", boxes.length ? many(boxes.length, "message box", "message boxes") : "", r.waiting.length ? many(r.waiting.length, "stuck launcher") : ""].filter(Boolean);
  const lead = programs > 1 ? "Programs that started at those moments, the one seen most often first. The first is the likely cause; the others may just have started at the same time." : undefined;
  return { level: "found", headline: `${parts.join(", ")} in ${minutes(r.seconds)}.`, causes, ...(lead ? { lead } : {}) };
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

/** Still recording? A recording whose time passed a minute ago without a result did not finish (a restart ends it). */
export function watchPhase(s: WatchState, now: number): "idle" | "running" | "lost" | "done" | "failed" {
  if (!s.startedAt) return "idle";
  if (s.error) return "failed";
  if (s.finishedAt && s.report) return "done";
  return now < s.startedAt + ((s.seconds ?? WATCH_DEFAULT) + 60) * 1000 ? "running" : "lost";
}
