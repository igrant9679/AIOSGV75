/**
 * What was done in each hour (rule 331). Until then a session was one point in time, its last activity, with all it had
 * ever been asked: one that ran for three weeks was three weeks of work on a single evening. Each session now keeps, for
 * every hour it was at work in, how many prompts it got and for how many minutes it worked. Pure and without imports
 * (types only), tested by scripts/test-work-hours.mjs; counted while a transcript is read (lib/sessions.ts), kept in the
 * session record (lib/sessionIndex.ts), shown by components/FleetWork.tsx.
 */

/** "2026-12-31" (the machine's own day) → hour, prompts, minutes, hour, prompts, minutes, … */
export type WorkDays = Record<string, number[]>;

/** A step longer than this was a wait (for an approval, a person, the night), not work: no more than this of it counts. */
export const LONGEST_STEP_MS = 10 * 60_000;
/** As many days as a session keeps, newest first. */
export const KEPT_DAYS = 200;

export interface WorkClock {
  /** the last line with a time */
  last: number;
  /** "2026-12-31 9" → prompts, milliseconds */
  hours: Map<string, [number, number]>;
}
export const freshClock = (): WorkClock => ({ last: 0, hours: new Map() });

const two = (n: number) => String(n).padStart(2, "0");
/** The local day of a moment, "2026-12-31". */
export const dayOf = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

function at(c: WorkClock, ts: number): [number, number] {
  const key = `${dayOf(ts)} ${new Date(ts).getHours()}`;
  let h = c.hours.get(key);
  if (!h) c.hours.set(key, (h = [0, 0]));
  return h;
}

/**
 * One line of a transcript. "work": something the session did, and the time since the line before it was spent on it;
 * "prompt": it was asked something (the time before it was the person's); "other": anything else with a time.
 */
export function markLine(c: WorkClock, ts: number, kind: "work" | "prompt" | "other"): void {
  if (!ts) return;
  if (kind === "prompt") at(c, ts)[0]++;
  else if (kind === "work" && c.last && ts > c.last) at(c, ts)[1] += Math.min(ts - c.last, LONGEST_STEP_MS);
  if (ts > c.last) c.last = ts;
}

/** The clock as it is kept: whole minutes, at most sixty in an hour, the newest days. */
export function workDays(c: WorkClock): WorkDays {
  const by = new Map<string, [number, number, number][]>();
  for (const [k, [p, ms]] of c.hours) {
    const min = Math.min(60, Math.round(ms / 60_000));
    if (!p && !min) continue;
    const [day, hour] = k.split(" ");
    (by.get(day) ?? by.set(day, []).get(day)!).push([Number(hour), p, min]);
  }
  const out: WorkDays = {};
  for (const day of [...by.keys()].sort().slice(-KEPT_DAYS)) out[day] = by.get(day)!.sort((a, b) => a[0] - b[0]).flat();
  return out;
}

/** The days of a record another machine wrote: only what has the right form. */
export function cleanWorkDays(v: unknown): WorkDays | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: WorkDays = {};
  for (const [day, list] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Array.isArray(list) || list.length % 3) continue;
    if (list.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)) out[day] = list as number[];
  }
  return out;
}

// ─── what the fleet did ───

/** The fields of a session's record this needs. */
export interface WorkRow {
  machine: string;
  key: string;
  tool: string;
  project: string;
  startedAt: number;
  updatedAt: number;
  userTurns: number;
  origin?: string;
  folder?: string;
  days?: WorkDays;
}

/** Started by a program, without a window: an SDK run, `codex exec`, a one-shot question. */
export const byProgram = (origin: string | undefined): boolean => /sdk|exec|headless|mcp|oneshot/i.test(origin ?? "");

/** The own folder of a helper that watches sessions (a memory plugin): what ran there was never a talk of the owner's. */
export const isHelperFolder = (p: string | undefined): boolean => /(?:^|[\\/])\.claude-mem(?:[\\/]|$)/i.test(p ?? "");

/**
 * Rule 336: a program's single question in the notes vault's own folder (a note being written, a brief, a check) says
 * nothing about a project: the vault is where such runs start, not what they are about. A talk there keeps its name.
 */
export const isVaultErrand = (s: { origin?: string; userTurns: number }, dir: string | undefined, vault: string): boolean => {
  const flat = (p: string) => p.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
  return !!dir && s.userTurns <= 1 && byProgram(s.origin) && flat(dir) === flat(vault);
};

type Shortish = Pick<WorkRow, "userTurns" | "origin" | "project"> & { cwd?: string; folder?: string; projectSource?: string; titleSource?: string; status?: string; indexing?: boolean };

/**
 * Nobody ever asked anything in it: an app's own side run, a window that was opened and closed, a chat a program only wrote its alerts into. Twenty
 * of them stood on the Timeline as "Untitled session" (rule 351). Not one that is on right now (a window just opened too), isn't read yet, or that
 * the owner gave a name. A slash command and a scheduled task of the Claude app are prompts (`cleanPromptText`, lib/sessions.ts).
 */
export const neverAsked = (r: Shortish): boolean => r.userTurns === 0 && r.titleSource !== "user" && !r.indexing && (!r.status || r.status === "ended");

/**
 * One question without a project, asked by a program: mail being sorted, a note being written, a question in the Hub.
 * Three out of four rows of a week are such runs. Their time and prompts count; as sessions they'd hide the real ones.
 * A helper's own sessions are as well, however long they ran (rule 336). What the owner named or sorted never is.
 */
export const isShort = (r: Shortish): boolean =>
  r.projectSource !== "user" && (isHelperFolder(r.cwd) || isHelperFolder(r.folder) || neverAsked(r) || (r.userTurns <= 1 && (!r.project || r.project === "Unsorted") && byProgram(r.origin)));

export interface Spot {
  day: string;
  hour: number;
  prompts: number;
  minutes: number;
}
/** Tools whose transcripts tell every step's time; of the others only the prompts are known. */
const TIMED = new Set(["claude", "codex", "glm", "gemini"]);
export const isTimed = (tool: string): boolean => TIMED.has(tool);

/** When a session worked. One that wasn't measured yet has its prompts at its last activity, and no time. */
export function spotsOf(r: Pick<WorkRow, "days" | "updatedAt" | "userTurns">): Spot[] {
  if (!r.days) return r.userTurns > 0 ? [{ day: dayOf(r.updatedAt), hour: new Date(r.updatedAt).getHours(), prompts: r.userTurns, minutes: 0 }] : [];
  const out: Spot[] = [];
  for (const [day, list] of Object.entries(r.days)) for (let i = 0; i + 2 < list.length; i += 3) out.push({ day, hour: list[i], prompts: list[i + 1], minutes: list[i + 2] });
  return out;
}

/** Prompts from a day on (and, with `to`, before another one). */
export const promptsFrom = (r: Pick<WorkRow, "days" | "updatedAt" | "userTurns">, from: string, to = "9999"): number => spotsOf(r).reduce((n, s) => (s.day >= from && s.day < to ? n + s.prompts : n), 0);

export const WORK_PERIODS = [7, 30, 90] as const;
export const cleanPeriod = (v: unknown): number => ((WORK_PERIODS as readonly number[]).includes(Number(v)) ? Number(v) : 30);

/** The local day `n` days before the one of `now` (by the calendar, so a 23-hour day is a day too). */
export function dayBack(now: number, n: number): string {
  const d = new Date(now);
  return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime());
}

export interface Both {
  minutes: number;
  prompts: number;
}
export interface FleetWork {
  days: number;
  /** each column: the day it starts on, and how many days it stands for (1, or 7 in a long period) */
  columns: { from: string; days: number }[];
  /** in a fixed order (the longest known first), so a machine keeps its colour; the ninth and later ones as one */
  machines: { name: string; minutes: number[]; prompts: number[]; sessions: number }[];
  projects: ({ name: string; sessions: number } & Both)[];
  /** weekday (0 = Sunday) × hour */
  when: { minutes: number[][]; prompts: number[][] };
  total: Both & { sessions: number; projects: number; short: number };
  /** the same number of days before these, when they were measured as well */
  before?: Both & { sessions: number };
  today: Both & { sessions: number; projects: number; machines: number; hours: { minutes: number[]; prompts: number[] }; usual?: Both };
  /** sessions of the period whose hours aren't known yet: only their prompts count */
  unmeasured: number;
}

export const NO_PROJECT = "No project";
export const MOST_MACHINES = 8;
const USUAL_DAYS = 14;
const named = (p: string) => (p && p !== "Unsorted" ? p : NO_PROJECT);
const zeros = (n: number) => Array.from({ length: n }, () => 0);

export function fleetWork(rows: WorkRow[], now: number, period: number): FleetWork {
  const today = dayOf(now);
  const hourNow = new Date(now).getHours();
  const partOfHour = new Date(now).getMinutes() / 60;
  const size = period > 45 ? 7 : 1;
  const count = Math.ceil(period / size);
  const columns = Array.from({ length: count }, (_, i) => ({ from: dayBack(now, (count - i) * size - 1), days: size }));
  const first = columns[0].from;
  const span = count * size;
  const firstBefore = dayBack(now, 2 * span - 1);
  const colOf = new Map<string, number>();
  for (let n = 0; n < span; n++) colOf.set(dayBack(now, n), count - 1 - Math.floor(n / size));
  const usualFrom = dayBack(now, USUAL_DAYS);

  const known = new Map<string, number>();
  for (const r of rows) known.set(r.machine, Math.min(known.get(r.machine) ?? Infinity, r.startedAt || r.updatedAt || Infinity));
  const order = [...known].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([m]) => m);
  const slot = new Map(order.map((m, i) => [m, order.length > MOST_MACHINES ? Math.min(i, MOST_MACHINES - 1) : i]));
  const names = order.length > MOST_MACHINES ? [...order.slice(0, MOST_MACHINES - 1), "Other machines"] : order;
  const machines = names.map((name) => ({ name, minutes: zeros(count), prompts: zeros(count), sessions: 0 }));

  const grid = () => Array.from({ length: 7 }, () => zeros(24));
  const when = { minutes: grid(), prompts: grid() };
  const weekday = new Map([...colOf.keys()].map((d) => [d, new Date(`${d}T12:00:00`).getDay()]));
  const projects = new Map<string, { name: string; sessions: number } & Both>();
  const total = { minutes: 0, prompts: 0, sessions: 0, short: 0 };
  const before = { minutes: 0, prompts: 0, sessions: 0 };
  const t = { minutes: 0, prompts: 0, sessions: 0, projects: new Set<string>(), machines: new Set<string>(), hours: { minutes: zeros(24), prompts: zeros(24) } };
  const usual = { minutes: 0, prompts: 0, days: new Set<string>() };
  let unmeasured = 0;
  let unmeasuredBefore = 0;

  for (const r of rows) {
    const m = machines[slot.get(r.machine)!];
    const p = isHelperFolder(r.folder) ? NO_PROJECT : named(r.project);
    const short = isShort(r);
    let inPeriod = false;
    let inBefore = false;
    let inToday = false;
    for (const s of spotsOf(r)) {
      const c = colOf.get(s.day);
      if (c === undefined) {
        if (s.day >= firstBefore && s.day < first) {
          inBefore = true;
          before.minutes += s.minutes;
          before.prompts += s.prompts;
        }
      } else {
        inPeriod = true;
        m.minutes[c] += s.minutes;
        m.prompts[c] += s.prompts;
        total.minutes += s.minutes;
        total.prompts += s.prompts;
        const w = weekday.get(s.day)!;
        when.minutes[w][s.hour] += s.minutes;
        when.prompts[w][s.hour] += s.prompts;
        const x = projects.get(p) ?? { name: p, sessions: 0, minutes: 0, prompts: 0 };
        x.minutes += s.minutes;
        x.prompts += s.prompts;
        projects.set(p, x);
      }
      if (s.day === today) {
        inToday = true;
        t.minutes += s.minutes;
        t.prompts += s.prompts;
        t.hours.minutes[s.hour] += s.minutes;
        t.hours.prompts[s.hour] += s.prompts;
      } else if (s.day >= usualFrom && s.day < today) {
        usual.days.add(s.day);
        const share = s.hour < hourNow ? 1 : s.hour === hourNow ? partOfHour : 0;
        usual.minutes += s.minutes * share;
        usual.prompts += s.prompts * share;
      }
    }
    if (inPeriod) {
      total[short ? "short" : "sessions"]++;
      if (!short) {
        m.sessions++;
        projects.get(p)!.sessions++;
      }
      if (!r.days && isTimed(r.tool) && !short) unmeasured++;
    }
    if (inBefore) {
      before.sessions++;
      if (!r.days && isTimed(r.tool)) unmeasuredBefore++;
    }
    if (inToday) {
      if (!short) t.sessions++;
      t.machines.add(r.machine);
      if (p !== NO_PROJECT) t.projects.add(p);
    }
  }
  const n = usual.days.size;
  return {
    days: span,
    columns,
    machines,
    projects: [...projects.values()].sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts || a.name.localeCompare(b.name)),
    when,
    total: { ...total, projects: [...projects.keys()].filter((p) => p !== NO_PROJECT).length },
    ...(before.sessions && unmeasuredBefore <= before.sessions / 10 ? { before } : {}),
    today: {
      minutes: t.minutes,
      prompts: t.prompts,
      sessions: t.sessions,
      projects: t.projects.size,
      machines: t.machines.size,
      hours: t.hours,
      // a few days say what is usual; the days without any work count as well, from the first one known on
      ...(n >= 3 ? { usual: average(usual, usual.days, now) } : {}),
    },
    unmeasured,
  };
}

function average(sum: Both, days: Set<string>, now: number): Both {
  const oldest = [...days].sort()[0];
  let n = 0;
  while (n < USUAL_DAYS && dayBack(now, n + 1) >= oldest) n++;
  return { minutes: Math.round(sum.minutes / n), prompts: Math.round(sum.prompts / n) };
}

// ─── words ───

/** "3 h 20 min", "45 min", "128 h": how long, in words short enough for a tile. */
export function timeWords(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h >= 24 || m % 60 === 0 ? `${Math.round(m / 60).toLocaleString("en-US")} h` : `${h} h ${m % 60} min`;
}

/** Today against a usual day at this hour: "about as usual", "twice the usual", "40% more than usual by now". */
export function againstUsual(now: number, usual: number): string {
  if (!usual) return "";
  const r = now / usual;
  if (r >= 0.9 && r <= 1.1) return "about as usual by now";
  if (r >= 1.9 && r <= 2.1) return "twice the usual by now";
  if (r > 2.1) return `${r >= 10 ? Math.round(r) : Math.round(r * 10) / 10} times the usual by now`;
  return `${Math.round(Math.abs(r - 1) * 100)}% ${r > 1 ? "more" : "less"} than usual by now`;
}

/** Against the period before: "12% more than", "40% less than", "as much as"; nothing when there was none. */
export function change(now: number, before: number): string {
  if (!before) return "";
  const p = Math.round((now / before - 1) * 100);
  return p >= 300 ? `${Math.round(now / before)} times` : p ? `${Math.abs(p)}% ${p > 0 ? "more" : "less"} than` : "as much as";
}

/** Clean steps of an axis of hours or prompts: 0 and up to four more, the last one at or over the largest value. */
export function axisSteps(max: number, hours: boolean): number[] {
  if (max <= 0) return [0];
  const unit = hours ? 60 : 1; // minutes, in whole hours where there are enough of them
  const raw = max / unit / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x >= raw - 1e-9) ?? raw;
  if (step < 1) step = hours ? [0.25, 0.5, 1].find((x) => x >= raw) ?? 1 : 1;
  const out = [0];
  while (out[out.length - 1] < max / unit - 1e-9) out.push(Math.round((out[out.length - 1] + step) * 100) / 100);
  return out.map((x) => x * unit);
}
