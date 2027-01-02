/**
 * Rule 275: an Inbox item the owner puts off until a time of their choosing. While it is snoozed it waits nowhere: not in
 * the Inbox's list, not in the number in the menu, not on the Hub or the Board, and no phone rings for it. When its time is
 * up it is back on top and rings like a new one. Pure, client-safe, no imports: scripts/test-snooze.mjs. The file is
 * lib/snooze.ts, the button components/hub/SnoozeButton.tsx.
 */
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export interface Snooze {
  until: number;
  /** when it was pressed */
  at: number;
  /** a session's question: the session, and what kind of answer it wanted */
  session?: string;
  ask?: string;
  /** what the item is about, when its id changes while it stays the same thing (`about` on the item) */
  about?: string;
  /** when what it warns of happens, as it was known then: a later estimate must not send a card away that is back */
  ends?: number;
  /** the session's own event: it is forgotten after three days, and a snooze may last longer */
  event?: unknown;
}
export type Snoozes = Record<string, Snooze>;

/** A Board item, as much of it as this needs. */
export interface SnoozeRow {
  id: string;
  kindLabel: string;
  at?: number;
  sessionKey?: string;
  wroteAt?: number;
  about?: string;
  /** it can't be answered after this moment */
  stands?: number;
  /** what it warns of happens then (a sign-in that ends) */
  ends?: number;
}

/** "Back from snooze" is said, and the phone may ring for it, this long after its time. */
export const BACK_MS = DAY;
/** …and what would have left the list by its age meanwhile stays this long after its time. */
export const STAYS_MS = 3 * DAY;
export const LONGEST_MS = 90 * DAY;

/**
 * Is this snooze about this item? By id; or it is the same thing under a new id: a session that asks for the same kind of
 * answer again by itself (its owner hasn't written to it since, rule 251), or a draft that was written again.
 */
export function isAbout(i: SnoozeRow, id: string, s: Snooze): boolean {
  if (id === i.id) return true;
  if ((i.at ?? 0) >= s.until) return false; // it began after that one was over
  if (s.about && s.about === i.about) return true;
  return Boolean(s.session && s.session === i.sessionKey && s.ask === i.kindLabel && i.id.split(":")[0] === id.split(":")[0] && i.wroteAt !== undefined && i.wroteAt < s.at);
}

/**
 * The latest a warning may come back: what it warns of must not happen while it is put off. A day before; with less than
 * three days to go, when a third of the time is left. Undefined = nothing to be back for (it has begun already: what comes
 * of it is a card of its own).
 */
export function lastCall(ends: number | undefined, now: number): number | undefined {
  if (ends === undefined || ends <= now) return undefined;
  const at = ends - Math.min(DAY, (ends - now) / 3);
  return Math.max(now + 1, Math.floor(at / (5 * MIN)) * 5 * MIN);
}
/** When a snoozed item is really back: its time, or before what it warns of. */
export const backAt = (i: SnoozeRow, s: Snooze): number => Math.min(s.until, lastCall(s.ends ?? i.ends, s.at) ?? s.until);

/** The snooze that counts for an item: the one pressed last. */
export function snoozeOf(i: SnoozeRow, all: Snoozes): Snooze | undefined {
  let best: Snooze | undefined;
  for (const [id, s] of Object.entries(all)) if (isAbout(i, id, s) && (!best || s.at > best.at)) best = s;
  return best;
}

type Snoozable<S extends string> = SnoozeRow & { state: S | "snoozed"; snooze?: { until: number; was: S }; back?: number };

/** The item as it is without any snooze: for everybody but the owner, whose snooze it is. */
export function unsnoozed<S extends string, T extends Snoozable<S>>(i: T): T {
  if (!i.snooze && i.back === undefined) return i;
  const { snooze, back: _back, ...rest } = i;
  return { ...rest, state: snooze ? snooze.was : i.state } as T;
}

/** What the owner can put off: what waits, what didn't finish, what a finished session offers. */
const canState = (i: { id: string; state: string }) => i.state === "waiting" || i.state === "failed" || (i.state === "done" && i.id.startsWith("next:"));

/** The list with the owner's snoozes in it. Doing it twice changes nothing, so a list that was made before one can be put right. */
export function withSnoozes<S extends string, T extends Snoozable<S>>(items: T[], all: Snoozes, now: number): T[] {
  return items.map((x) => {
    const i = unsnoozed<S, T>(x);
    if (!canState(i)) return i;
    const s = snoozeOf(i, all);
    if (!s) return i;
    const until = backAt(i, s);
    if (now < until) return { ...i, state: "snoozed", snooze: { until, was: i.state as S } } as T;
    return now - until < BACK_MS ? ({ ...i, back: until } as T) : i;
  });
}

/** Does a snooze still hold this one on the list, though its age alone would have taken it off? */
export const heldBySnooze = (id: string, all: Snoozes, now: number): boolean => Boolean(all[id] && now < all[id].until + STAYS_MS);

/** Snoozes that still say something. */
export const liveSnoozes = (all: Snoozes, now: number): Snoozes => Object.fromEntries(Object.entries(all).filter(([, s]) => now < s.until + STAYS_MS));

interface Placed {
  id?: string;
  at?: number;
  /** can't be answered after this moment */
  stands?: number;
  back?: number;
  /** rule 299: it has to be answered within a day, and by when */
  soon?: boolean;
  due?: number;
}
/** An AI's permission request: when it gives up. Minutes, where everything else on the list has hours (rule 312). */
export const givesUp = (i: Placed): number | undefined => (RUNS_OUT.test(i.id ?? "") ? (i.stands ?? (i.at ?? 0) + 10 * MIN) : undefined);
const byEnd = (a: Placed, b: Placed): number => {
  const [x, y] = [givesUp(a), givesUp(b)];
  return x === undefined && y === undefined ? 0 : x === undefined ? 1 : y === undefined ? -1 : x - y;
};
/**
 * Newest first, and one that is back counts from the moment it came back. What has to be answered soon stands before all of
 * it, the nearest time first (rule 299), and before that what gives up within minutes, the one that does so first in front.
 */
export const byNewest = (a: Placed, b: Placed): number => byEnd(a, b) || (b.soon ? 1 : 0) - (a.soon ? 1 : 0) || (a.soon && b.soon ? (a.due ?? 0) - (b.due ?? 0) : 0) || (b.back ?? b.at ?? 0) - (a.back ?? a.at ?? 0);

// ─── what holds something up (rule 380) ───

/** A waiting item, as much of it as this needs. */
export interface Holding {
  kind: string;
  /** whoever makes the card knows better than its kind does */
  holds?: boolean;
  /** its agent said it already, or nothing waits for it: no phone rings */
  told?: boolean;
  soon?: boolean;
  ends?: number;
}
/** Asked by something that stands still until it is answered: a session, an AI's step, a plan, a card to confirm, a request nothing starts. */
const STANDS_STILL = new Set(["session", "permission", "approval", "card", "run", "job"]);
/**
 * Rule 380: does something stand still, or fail, until the owner has answered this; or is its time within a day? Everything
 * else on the list is there for when they get to it: a draft, an email to sort, a question a run keeps while it goes on.
 * A machine's own warnings count (tasks sent there fail), not one of something that still works for days.
 */
export function holdsUp(i: Holding, now: number): boolean {
  if (i.soon || (i.ends !== undefined && i.ends > now && i.ends - now < DAY)) return true;
  if (i.holds !== undefined) return i.holds;
  if (i.told) return false;
  if (i.kind === "fleet") return i.ends === undefined || i.ends <= now;
  return STANDS_STILL.has(i.kind);
}
/** What waits on the owner: first what holds something up (`holds`, written by the Board), and each part in the order it had. */
export const byNeed = (a: Placed & { holds?: boolean }, b: Placed & { holds?: boolean }): number => (b.holds ? 1 : 0) - (a.holds ? 1 : 0) || byNewest(a, b);
/** The Board's items as everybody gets them: what waits first, in that order. Some lists only take the first few as they come: the phone's alert, the office, the panel in the Claude app. */
export const boardOrder = <T extends Placed & { state: string; holds?: boolean }>(items: T[]): T[] => [...items.filter((i) => i.state === "waiting").sort(byNeed), ...items.filter((i) => i.state !== "waiting")];
/** "4 hold something up", or nothing when none does, or all do: it says nothing then. */
export const holdSay = (n: number, of: number): string => (n > 0 && n < of ? `${n} ${n === 1 ? "holds" : "hold"} something up` : "");
/** …where the list is right under it: "4 hold something up, and stand first". */
export const firstSay = (items: { holds?: boolean }[]): string => {
  const n = items.filter((i) => i.holds).length, say = holdSay(n, items.length);
  return say && `${say}, and ${n === 1 ? "stands" : "stand"} first`;
};

/** Rule 390: so many of an Autopilot's questions are handed over; the rest is counted. */
const ASKS_TOLD = 8;

/**
 * Rule 381: the same list for whoever answers a question in words (the Hub, Telegram, JARVIS, the Claude connector): "what is
 * waiting on me?", "what should I do first?". It stood in no answer's facts: they had the machines, Work and GitHub, and guessed.
 */
export function waitFacts(items: (Placed & { state: string; title: string; kindLabel: string; detail?: string; machine?: string; ends?: number; holds?: boolean; /** rule 390: the questions an Autopilot keeps, each by itself */ asks?: string[] })[], now: number, most = 25) {
  const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
  // a day is kept as its last minute: said as the day, not as "11:59 PM"
  const due = (t: number) => {
    const d = new Date(t), day = { weekday: "short", month: "short", day: "numeric" } as const;
    return d.toLocaleString("en-US", d.getHours() === 23 && d.getMinutes() === 59 ? day : { ...day, hour: "numeric", minute: "2-digit" });
  };
  const waits = items.filter((i) => i.state === "waiting").sort(byNeed);
  return {
    howToRead: "The owner's Inbox in Daedalus, in its own order: what holds something up first (work stands still until the owner acts, or its day is near), then the rest, newest first. Each is settled in the Inbox (/inbox).",
    count: waits.length,
    holdSomethingUp: waits.filter((i) => i.holds).length,
    putOff: items.filter((i) => i.state === "snoozed").length,
    items: waits.slice(0, most).map((i) => ({
      ...(i.holds ? { holdsSomethingUp: true } : {}),
      title: cut(i.title, 160),
      kind: i.kindLabel,
      // rule 390: cut short, six questions in one text read like two
      ...(i.asks?.length ? { questionsOpen: i.asks.length, questions: i.asks.slice(0, ASKS_TOLD).map((q) => cut(q, 170)), ...(i.asks.length > ASKS_TOLD ? { questionsNotShown: i.asks.length - ASKS_TOLD } : {}) } : {}),
      ...(i.detail && !(i.asks?.length && i.detail.startsWith(i.asks[0].slice(0, 40))) ? { detail: cut(i.detail, 240) } : {}),
      ...(i.machine ? { machine: i.machine } : {}),
      ...(i.at ? { hoursWaiting: Math.max(0, Math.round((now - i.at) / HOUR)) } : {}),
      ...(i.ends ? { dueBy: due(i.ends) } : {}),
    })),
    ...(waits.length > most ? { notShown: waits.length - most } : {}),
  };
}

// ─── until when ───

/** An AI's permission request runs out in ten minutes: putting that off is saying no. */
const RUNS_OUT = /^perm:/;
/** time left to answer it after it is back */
const MARGIN = 30 * MIN;
const fits = (at: number, stands?: number) => stands === undefined || at <= stands - MARGIN;
const inTime = (at: number, last?: number) => last === undefined || at <= last;

export interface SnoozeChoice {
  id: string;
  label: string;
  at: number;
}
const MORNING = 8;
const EVENING = 18;

/** The choices, in the time zone of the device that asks. `stands`, `ends`: later ones aren't offered. */
export function snoozeChoices(now: Date, stands?: number, ends?: number): SnoozeChoice[] {
  const t = now.getTime();
  const at = (days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();
  const out: SnoozeChoice[] = [{ id: "hour", label: "1 hour", at: t + HOUR }];
  const evening = at(0, EVENING);
  const three = t + 3 * HOUR;
  const night = now.getHours() < 5;
  if (new Date(three).getDate() === now.getDate() && new Date(three).getHours() < 22 && Math.abs(three - evening) > 45 * MIN) out.push({ id: "three", label: "3 hours", at: three });
  if (!night && evening - t > 90 * MIN) out.push({ id: "evening", label: "This evening", at: evening });
  out.push(night ? { id: "morning", label: "This morning", at: at(0, MORNING) } : { id: "tomorrow", label: "Tomorrow", at: at(1, MORNING) });
  const day = now.getDay(); // 0 = Sunday
  const toMonday = (8 - day) % 7 || 7;
  if (toMonday > 1 && !(night && day === 1)) out.push({ id: "monday", label: day === 1 ? "Next Monday" : "Monday", at: at(toMonday, MORNING) });
  const last = lastCall(ends, t);
  const fit = out.filter((c) => fits(c.at, stands) && inTime(c.at, last)).sort((a, b) => a.at - b.at);
  // instead of those that would be too late: as long as it can wait
  if (last !== undefined && fits(last, stands) && fit.length < out.length && last - (fit.at(-1)?.at ?? t) >= HOUR) fit.push({ id: "before", label: "Before it ends", at: last });
  return fit;
}

/** Is there anything to offer for this one? */
export const canSnooze = (i: SnoozeRow & { state: string }, now: number): boolean => (canState(i) || i.state === "snoozed") && !RUNS_OUT.test(i.id) && fits(now + HOUR, i.stands) && inTime(now + HOUR, lastCall(i.ends, now));

/** A time that was asked for, or why not. */
export function checkUntil(v: unknown, now: number, stands?: number, ends?: number): { at: number } | { why: string } {
  if (typeof v !== "number" || !Number.isFinite(v)) return { why: "Pick a day and a time." };
  if (v < now + MIN) return { why: "That time has passed already: pick a later one." };
  if (v > now + LONGEST_MS) return { why: "Three months is the longest." };
  if (!fits(v, stands)) return { why: "It can't be answered any more by then: pick an earlier time." };
  const last = lastCall(ends, now);
  if (last !== undefined && v > last + 10 * MIN) return { why: `It ends ${untilSay(ends!, now)}: pick a time before ${untilSay(last, now)}.` };
  return { at: v };
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const midnight = (t: number) => new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate()).getTime();

/** "4:10 PM", "tomorrow, 8:00 AM", "Monday, 8:00 AM", "Jan 12, 8:00 AM" */
export function untilSay(until: number, now: number): string {
  const days = Math.round((midnight(until) - midnight(now)) / DAY); // rounded: a day of 23 or 25 hours is one too
  if (days <= 0) return clock(until);
  if (days === 1) return `tomorrow, ${clock(until)}`;
  const d = new Date(until);
  return `${days < 7 ? d.toLocaleDateString([], { weekday: "long" }) : d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock(until)}`;
}
