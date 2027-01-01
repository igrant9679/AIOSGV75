import { timeText } from "./hourWords";

/**
 * Rule 359: a schedule is changed where it stands: when it runs, where its result goes, and what it does. Before, another
 * time meant deleting it and making it again. Pure: scripts/test-schedule-change.mjs.
 */
export type Freq = "hourly" | "daily" | "weekdays" | "weekly";
export interface Timing { freq: Freq; time: string; weekday?: number }
export interface ScheduleChange extends Partial<Timing> { deliver?: "vault" | "telegram"; prompt?: string }

export const FREQS: readonly { v: Freq; l: string }[] = [
  { v: "hourly", l: "Every hour" },
  { v: "daily", l: "Every day" },
  { v: "weekdays", l: "Monday to Friday" },
  { v: "weekly", l: "Once a week" },
];
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/** as much of its text as another machine is shown: a longer one is changed where it runs */
export const TEXT_MOST = 40_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What was asked for, or why not. Nothing is made to fit: a time that can't be read is refused. */
export function cleanChange(raw: unknown): { change: ScheduleChange } | { error: string } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const c: ScheduleChange = {};
  if (r.freq !== undefined) {
    const f = FREQS.find((x) => x.v === r.freq);
    if (!f) return { error: "How often must be hourly, daily, weekdays or weekly." };
    c.freq = f.v;
  }
  if (r.time !== undefined) {
    if (typeof r.time !== "string" || !TIME.test(r.time)) return { error: "The time must be given as HH:MM." };
    c.time = r.time;
  }
  if (r.weekday !== undefined) {
    if (!Number.isInteger(r.weekday) || (r.weekday as number) < 0 || (r.weekday as number) > 6) return { error: "The day must be 0 (Sunday) to 6 (Saturday)." };
    c.weekday = r.weekday as number;
  }
  if (r.deliver !== undefined) {
    if (r.deliver !== "vault" && r.deliver !== "telegram") return { error: "Its result goes to telegram or to the vault." };
    c.deliver = r.deliver;
  }
  if (r.prompt !== undefined) {
    const text = typeof r.prompt === "string" ? r.prompt.trim() : "";
    if (!text) return { error: "It needs to say what it should do." };
    if (text.length > TEXT_MOST) return { error: `That is ${text.length.toLocaleString("en-US")} characters; ${TEXT_MOST.toLocaleString("en-US")} is the most.` };
    c.prompt = text;
  }
  return Object.keys(c).length ? { change: c } : { error: "Nothing to change was given." };
}

/** Only what is different, so that a change somebody else made meanwhile isn't undone. A time nobody uses (every hour) and a day nobody uses aren't sent. */
export function changed(was: Timing & { deliver: string; prompt: string }, now: Timing & { deliver: "vault" | "telegram"; prompt: string }): ScheduleChange {
  return {
    ...(now.freq !== was.freq ? { freq: now.freq } : {}),
    ...(now.freq !== "hourly" && now.time !== was.time ? { time: now.time } : {}),
    ...(now.freq === "weekly" && now.weekday !== undefined && (now.weekday !== was.weekday || was.freq !== "weekly") ? { weekday: now.weekday } : {}),
    ...(now.deliver !== was.deliver ? { deliver: now.deliver } : {}),
    ...(now.prompt.trim() && now.prompt.trim() !== was.prompt.trim() ? { prompt: now.prompt.trim() } : {}),
  };
}

/** What would change nothing, and why: a day for one that runs every day, a time for one that runs every hour. The form never asks for it; whoever writes their own request might. */
export function pointless(was: Timing, c: ScheduleChange): string | null {
  const freq = c.freq ?? was.freq;
  if (c.weekday !== undefined && freq !== "weekly") return "Only a schedule that runs once a week has a day. Give freq weekly with it.";
  if (c.time !== undefined && freq === "hourly") return "A schedule that runs every hour has no time. Give how often with it: daily, weekdays or weekly.";
  return null;
}

/** Does this change when it runs? Then its next run is worked out again. */
export const retimes = (was: Timing, c: ScheduleChange): boolean => (c.freq ?? was.freq) !== was.freq || (c.time ?? was.time) !== was.time || (c.weekday ?? was.weekday) !== was.weekday;

/** "Every hour", "Every day at 8:00 AM", "Monday to Friday at 8:00 AM", "Every Monday at 8:30 AM" */
export function whenWords(s: Timing): string {
  if (s.freq === "hourly") return "Every hour";
  const at = ` at ${timeText(s.time)}`;
  return s.freq === "weekly" ? `Every ${DAYS[s.weekday ?? 1]}${at}` : `${s.freq === "daily" ? "Every day" : "Monday to Friday"}${at}`;
}

/** "today at 9:00 AM", "tomorrow at 9:00 AM", "on Monday at 8:30 AM": within a week, in the time of who reads it */
export function nextWords(next: number, now: number): string {
  const d = new Date(next), at = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(next) - midnight(now)) / 86_400_000);
  const day = days <= 0 ? "today" : days === 1 ? "tomorrow" : days < 7 ? `on ${DAYS[d.getDay()]}` : `on ${d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}`;
  return `${day} at ${at}`;
}

/** "Next today at 9:00 AM"; its time has been and it hasn't run yet (everything is on hold, the machine was off): "Due since Wednesday…" says more than "next today" */
export const nextSays = (next: number, now: number): string => {
  if (next > now - 60_000) return `Next ${nextWords(next, now)}`;
  const d = new Date(next);
  const day = d.toDateString() === new Date(now).toDateString() ? "" : `${d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}, `;
  return `Due since ${day}${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
};

/** "New York time", when the clock of the machine that runs them shows another time than the reader's; null when both say the same. */
export function otherClock(zone: string | undefined, now: number, mine = Intl.DateTimeFormat().resolvedOptions().timeZone): string | null {
  if (!zone || zone === mine || !now) return null;
  try {
    const at = (timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "short", timeStyle: "short" }).format(now);
    return at(zone) === at(mine) ? null : `${zone.split("/").pop()!.replace(/_/g, " ")} time`;
  } catch {
    return null; // a name this browser doesn't know
  }
}
