import { lastRunFailed, runWaits } from "./scheduleRules";

/**
 * Rule 344: the week ahead on the Schedule page: what runs on each of the next days, and at what time of it. Everything is counted on from
 * `nextRun`, which its own machine worked out, so a reader in another time zone sees their own hours. Pure: scripts/test-schedule-week.mjs.
 */
export interface Timed {
  id: string;
  title: string;
  enabled: boolean;
  freq: "hourly" | "daily" | "weekdays" | "weekly";
  /** "HH:MM" on the clock of the machine that runs it */
  time?: string;
  nextRun: number;
  lastRun?: number;
  lastStatus?: string;
  /** being run since `at`; `slot`: the time it was meant for */
  running?: { at: number; slot?: number };
  /** put off, and still to be done today (rule 323) */
  owed?: { slot: number };
}
/** what became of a run that was due already: it ran, it came to nothing, it is at it, it waits for something */
export type RunWent = "ran" | "failed" | "running" | "waits";
export interface WeekRun<T extends Timed = Timed> {
  s: T;
  at: number;
  /** where in its day: 0 at midnight, 1 at the next one */
  part: number;
  /** its time has been */
  went?: RunWent;
}
export interface WeekDay<T extends Timed = Timed> {
  start: number;
  runs: WeekRun<T>[];
  /** the ones that run every hour: a line of their own, not 24 dots */
  hourly: T[];
}

const dayStart = (ts: number, plus = 0): number => {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus).getTime();
};
/** `days` after the first one, at its hour: counted from the first each time, so the night the clock changes moves that day's run and no other */
const later = (first: number, days: number): number => {
  const d = new Date(first);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes()).getTime();
};
/** How far the machine's clock is from the reader's, in ms: 8:00 there can be Saturday here. */
function ahead(s: Timed): number {
  const [h, m] = (s.time ?? "").split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  const d = new Date(s.nextRun);
  const off = h * 60 + m - (d.getHours() * 60 + d.getMinutes());
  return (off > 720 ? off - 1440 : off <= -720 ? off + 1440 : off) * 60_000;
}

/** The run of today whose time has been, if there is one. */
function today(s: Timed, from: number, now: number): { at: number; went: RunWent } | null {
  const is = (at: number | undefined, went: RunWent) => (at && at >= from && at <= now ? { at, went } : null);
  if (s.running) return is(s.running.slot ?? s.running.at, "running");
  if (s.owed) return is(s.owed.slot, "waits");
  return s.lastRun && s.lastRun < s.nextRun ? is(s.lastRun, runWaits(s) ? "waits" : lastRunFailed(s) ? "failed" : "ran") : null;
}

export function weekAhead<T extends Timed>(list: T[], now: number, days = 7): WeekDay<T>[] {
  const on = list.filter((s) => s.enabled && s.nextRun > 0);
  const out = Array.from({ length: days }, (_, i): WeekDay<T> => ({ start: dayStart(now, i), runs: [], hourly: on.filter((s) => s.freq === "hourly") }));
  const end = dayStart(now, days);
  const put = (s: T, at: number, went?: RunWent) => {
    const day = out.find((d, i) => at >= d.start && at < (out[i + 1]?.start ?? end));
    if (!day) return;
    const d = new Date(at);
    day.runs.push({ s, at, part: (d.getHours() * 60 + d.getMinutes()) / 1440, ...(went ? { went } : {}) });
  };
  for (const s of on) {
    if (s.freq === "hourly") continue;
    const was = today(s, out[0].start, now);
    if (was) put(s, was.at, was.went);
    const there = ahead(s);
    for (let at = s.nextRun, n = 0; at < end && n < days + 1; n++, at = later(s.nextRun, n * (s.freq === "weekly" ? 7 : 1))) {
      // when it runs next its own machine has said; of the days after that, which are weekdays there
      if (n && s.freq === "weekdays" && [0, 6].includes(new Date(at + there).getDay())) continue;
      put(s, at);
    }
  }
  for (const d of out) d.runs.sort((a, b) => a.at - b.at || a.s.title.localeCompare(b.s.title));
  return out;
}

/** The one that runs next; none when nothing is on. */
export const nextUp = <T extends Timed>(list: T[]): T | null => list.filter((s) => s.enabled && s.nextRun > 0).sort((a, b) => a.nextRun - b.nextRun)[0] ?? null;
