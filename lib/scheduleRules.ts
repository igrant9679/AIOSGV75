/**
 * Where schedules run, and what to show on a machine that doesn't run them (rule 91). Schedules are kept per
 * machine (data/schedules.json) and only the master fires its own list, so on every other machine the local
 * list is a leftover: it shows countdowns that never fire, and a failure in it can never clear.
 * Pure and client-safe: scripts/test-schedule-home.mjs.
 */

export interface ScheduleHome {
  /** this machine is the master now: its own list is the one that runs */
  runsHere: boolean;
  /** the machine that runs schedules when it isn't this one; null = no master is known right now */
  master: { host: string; label: string } | null;
}

/** what GET /api/schedules answers with */
export interface SchedulesAnswer<T> {
  schedules?: T[];
  home?: ScheduleHome;
  /** whose clock the times of `schedules` are: "America/New_York" */
  zone?: string;
  /** the master's list, read from it; or why it couldn't be read */
  there?: { schedules?: T[]; error?: string; zone?: string };
}

export interface ShownSchedules<T> {
  /** the schedules that actually run */
  list: T[];
  /** the machine they are kept on when it isn't this one (changes are sent there); null = this machine */
  on: { host: string; label: string } | null;
  /** schedules stored on this machine that do not run while it isn't the master */
  stored: T[];
  /** one sentence for the top of the page; null when this machine runs its own */
  note: string | null;
  /** the master's list could not be read */
  error?: string;
  /** whose clock the times of `list` are, and of `stored` */
  zone?: string;
  storedZone?: string;
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** Which list a page shows, where a change goes, and what to say about it. */
export function shownSchedules<T>(a: SchedulesAnswer<T> | null | undefined): ShownSchedules<T> {
  const local = Array.isArray(a?.schedules) ? a.schedules : [];
  const home = a?.home;
  // an answer without `home` is a machine on an older version, or this machine running its own: the local list
  if (!home || home.runsHere) return { list: local, on: null, stored: [], note: null, ...(a?.zone ? { zone: a.zone } : {}) };
  const storedZone = a?.zone ? { storedZone: a.zone } : {};
  const kept = local.length ? ` This machine also keeps ${many(local.length, "schedule")} of its own, which ${local.length === 1 ? "does" : "do"} not run while it isn't the master.` : "";
  if (!home.master) {
    return { ...storedZone, list: [], on: null, stored: local, note: `No machine is the master right now, so no schedule runs anywhere until one takes over (Settings → Machine Group & Roles).${kept}` };
  }
  const there = a?.there;
  if (!there || !Array.isArray(there.schedules)) {
    const why = there?.error ? ` ${there.error}` : "";
    return { ...storedZone, list: [], on: home.master, stored: local, note: `Schedules run on ${home.master.label}, the master, and its list can't be read from here right now.${why}${kept}`, error: there?.error || "no answer" };
  }
  return { ...storedZone, ...(there.zone ? { zone: there.zone } : {}), list: there.schedules, on: home.master, stored: local, note: `Schedules run on ${home.master.label}, the master. This is its list; what you change here is changed there.${kept}` };
}

/**
 * What a page shows when it has looked again. One look that didn't reach the master emptied the page, and with it went whatever somebody
 * was writing in a schedule's form: the list that was there stays, and the note says from when it is.
 */
export function shownAgain<T>(was: ShownSchedules<T>, now: ShownSchedules<T>): ShownSchedules<T> {
  const unread = !!now.error || (!now.on && !!now.note);
  if (!unread || !was.list.length || (now.on && was.on && now.on.host !== was.on.host)) return now;
  const says = " Below is what it was when it was last read.";
  return { ...now, list: was.list, ...(was.zone ? { zone: was.zone } : {}), note: now.note && !now.note.endsWith(says) ? now.note + says : now.note };
}

export interface RunState {
  id: string;
  title: string;
  enabled: boolean;
  lastRun?: number;
  lastStatus?: string;
  nextRun?: number;
}

export const lastRunFailed = (s: Pick<RunState, "enabled" | "lastStatus">): boolean => !!s.enabled && !!s.lastStatus && /error|fail/i.test(s.lastStatus);

export interface ScheduleFailure {
  id: string;
  label: string;
  detail: string;
  ts: number;
}

/**
 * The failures worth the owner's attention on THIS machine: its own when it runs them, the master's when it
 * doesn't. Never this machine's own while it isn't the master: it can't run them again, so they would stay for ever
 * (four of them sat on Raider18 for a month after it stopped being the master).
 */
export function scheduleFailures(local: RunState[], home: ScheduleHome, there?: RunState[] | null): ScheduleFailure[] {
  const from = home.runsHere ? local : (there ?? []);
  const where = home.runsHere || !home.master ? "" : ` on ${home.master.label}`;
  return from.filter(lastRunFailed).map((s) => ({
    id: s.id,
    label: `Schedule last run failed${where} · ${String(s.title).slice(0, 50)}`,
    detail: String(s.lastStatus).slice(0, 120),
    ts: s.lastRun ?? s.nextRun ?? 0,
  }));
}

/** A run that couldn't be done at its time and still will be (rule 323): its status begins so (`waitsText`, lib/owedRunRules.ts). */
export const runWaits = (s: Pick<RunState, "enabled" | "lastStatus">): boolean => !!s.enabled && !!s.lastStatus && s.lastStatus.startsWith("waits: ");

/** longer than any run takes: the mark was left behind by a restart */
const STILL = 2 * 3_600_000;
/** "at work now, for 4 min": a run on its way (rule 359) */
export const atWorkText = (s: { running?: { at: number } }, now: number): string | null => (s.running && now - s.running.at < STILL ? `at work now, for ${Math.max(1, Math.round((now - s.running.at) / 60_000))} min` : null);

/** For Health: what waits, and for what. Null when nothing does. */
export function waitingText(list: Pick<RunState, "title" | "enabled" | "lastStatus">[]): string | null {
  const wait = list.filter(runWaits).map((s) => ({ name: String(s.title).replace(/^[^\p{L}\p{N}]+/u, ""), why: String(s.lastStatus).slice("waits: ".length) }));
  if (!wait.length) return null;
  const all = wait.length > 1 ? `${wait.length} runs aren't done yet, and will be: ${wait.map((w) => w.name).join(", ")}. ` : "";
  return `${all}${wait[0].name} waits: ${wait[0].why}`;
}

/** "delivered to Telegram · 6d ago" under a schedule; empty before its first run. One that waits says for what, whole. */
export function lastRunText(s: Pick<RunState, "lastRun" | "lastStatus"> & { enabled?: boolean }, now: number): string {
  if (runWaits({ enabled: s.enabled !== false, lastStatus: s.lastStatus })) return String(s.lastStatus);
  if (!s.lastRun) return "";
  const d = Math.max(0, now - s.lastRun);
  const ago = d < 3_600_000 ? `${Math.max(1, Math.round(d / 60_000))}m ago` : d < 86_400_000 ? `${Math.round(d / 3_600_000)}h ago` : `${Math.round(d / 86_400_000)}d ago`;
  // why it failed is worth its two lines; never cut in the middle of a word
  const max = lastRunFailed({ enabled: true, lastStatus: s.lastStatus }) ? 170 : 80;
  const said = String(s.lastStatus ?? "");
  return `${said ? `${said.length > max ? `${said.slice(0, max).replace(/\s+\S*$/, "")}…` : said} · ` : ""}${ago}`;
}

const time = (v: unknown, k: string): number | undefined => {
  const n = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
function onItsWay(raw: unknown): { running?: { at: number; slot?: number } } {
  const at = time(raw, "at");
  const slot = time(raw, "slot");
  return at === undefined ? {} : { running: { at, ...(slot === undefined ? {} : { slot }) } };
}
function putOffTo(raw: unknown): { owed?: { slot: number } } {
  const slot = time(raw, "slot");
  return slot === undefined ? {} : { owed: { slot } };
}

/** The fields of a schedule another machine may be shown or sent; anything else in an answer is dropped. */
export function cleanRemoteSchedules(raw: unknown, opts: { full?: boolean } = {}): Record<string, unknown>[] | null {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { schedules?: unknown }).schedules) ? (raw as { schedules: unknown[] }).schedules : null;
  if (!list) return null;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  // a page is shown so much; the backup's copy, which runs and is handed back, is the whole text
  const most = opts.full ? 400_000 : 40_000;
  return list
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .slice(0, 200)
    .map((s) => ({
      id: str(s.id, 60),
      title: str(s.title, 160),
      // a backup's copy (rule 95) must run exactly what the master runs
      prompt: str(s.prompt, most),
      // what was cut must not be saved over the whole (rule 359)
      ...(typeof s.prompt === "string" && s.prompt.length > most ? { cut: true } : {}),
      ...(opts.full && typeof s.synthesizerId === "string" ? { synthesizerId: s.synthesizerId.slice(0, 80) } : {}),
      ...(opts.full && num(s.createdAt) !== undefined ? { createdAt: num(s.createdAt) } : {}),
      strategy: str(s.strategy, 20),
      agentIds: Array.isArray(s.agentIds) ? s.agentIds.filter((x) => typeof x === "string").slice(0, 6).map((x) => String(x).slice(0, 80)) : [],
      freq: ["hourly", "daily", "weekdays", "weekly"].includes(String(s.freq)) ? String(s.freq) : "daily",
      time: /^\d\d:\d\d$/.test(String(s.time)) ? String(s.time) : "00:00",
      ...(num(s.weekday) !== undefined ? { weekday: Math.min(6, Math.max(0, Math.round(num(s.weekday)!))) } : {}),
      deliver: s.deliver === "telegram" ? "telegram" : "vault",
      enabled: s.enabled === true,
      nextRun: num(s.nextRun) ?? 0,
      ...(num(s.lastRun) !== undefined ? { lastRun: num(s.lastRun) } : {}),
      ...(typeof s.lastStatus === "string" ? { lastStatus: s.lastStatus.slice(0, 200) } : {}),
      // to look at only: who runs it and what it waits for are that machine's own (a backup's copy never has them)
      ...(opts.full ? {} : { ...onItsWay(s.running), ...putOffTo(s.owed) }),
    }))
    .filter((s) => s.id);
}
