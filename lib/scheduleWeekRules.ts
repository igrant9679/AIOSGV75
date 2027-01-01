/**
 * Rule 344: the week ahead on the Schedule page: what runs on each of the next days, and at what time of it. Everything is counted on from
 * `nextRun`, which its own machine worked out, so a reader in another time zone sees their own hours. Pure, no imports: scripts/test-schedule-week.mjs.
 */
export interface Timed {
  id: string;
  title: string;
  enabled: boolean;
  freq: "hourly" | "daily" | "weekdays" | "weekly";
  nextRun: number;
  lastRun?: number;
}
export interface WeekRun<T extends Timed = Timed> {
  s: T;
  at: number;
  /** where in its day: 0 at midnight, 1 at the next one */
  part: number;
  /** it ran already today */
  done?: boolean;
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
const later = (ts: number, days: number): number => {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes()).getTime();
};
const weekend = (ts: number): boolean => [0, 6].includes(new Date(ts).getDay());

export function weekAhead<T extends Timed>(list: T[], now: number, days = 7): WeekDay<T>[] {
  const on = list.filter((s) => s.enabled && s.nextRun > 0);
  const out = Array.from({ length: days }, (_, i): WeekDay<T> => ({ start: dayStart(now, i), runs: [], hourly: on.filter((s) => s.freq === "hourly") }));
  const end = dayStart(now, days);
  const put = (s: T, at: number, done?: boolean) => {
    const day = out.find((d, i) => at >= d.start && at < (out[i + 1]?.start ?? end));
    if (!day) return;
    const d = new Date(at);
    day.runs.push({ s, at, part: (d.getHours() * 60 + d.getMinutes()) / 1440, ...(done ? { done } : {}) });
  };
  for (const s of on) {
    if (s.freq === "hourly") continue;
    if (s.lastRun && s.lastRun >= out[0].start && s.lastRun <= now && s.lastRun < s.nextRun) put(s, s.lastRun, true);
    for (let at = s.nextRun, n = 0; at < end && n < days + 1; at = later(at, s.freq === "weekly" ? 7 : 1), n++) if (s.freq !== "weekdays" || !weekend(at)) put(s, at);
  }
  for (const d of out) d.runs.sort((a, b) => a.at - b.at || a.s.title.localeCompare(b.s.title));
  return out;
}

/** The one that runs next; none when nothing is on. */
export const nextUp = <T extends Timed>(list: T[]): T | null => list.filter((s) => s.enabled && s.nextRun > 0).sort((a, b) => a.nextRun - b.nextRun)[0] ?? null;
