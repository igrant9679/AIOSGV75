import type { PilotView } from "./autopilotViewRules";

/**
 * Rule 345: what the owner's sessions got done, in their own words, for the Hub and the brief. Every turn on Autopilot leaves one
 * plain line of what it finished (rule 279) and the turn that runs its commits (rule 292): they stood folded on each session's own
 * card. On the morning of 1 January 2027 three sessions had finished 52 things in a day, and the Hub said "Done, last day: 3".
 * The lines come from the runs, not from the Board: one that ended is no longer on it, and a night's work left with the press on Stop.
 * Pure, type imports only: scripts/test-got-done.mjs. lib/gotDone.ts asks for both.
 */

const DAY = 24 * 3600e3;
const PARTS_FROM = 4;
/** Autopilot's own turns are replies on the Board too, and end a moment after their line was written */
const SAME_TURN = 2 * 60e3;

/** What this reads of a Board item. */
export interface DoneItem {
  id: string;
  kind?: string;
  kindLabel: string;
  title: string;
  detail?: string;
  answer?: string;
  state: string;
  at?: number;
  machine?: string;
  href?: string;
  sessionKey?: string;
}
/** …and of a run on Autopilot, on whichever machine. */
export type DoneRun = Pick<PilotView, "id" | "key" | "title" | "label" | "state" | "did" | "sofar" | "quiet"> & { rests?: string };
export interface DoneLine {
  at: number;
  text: string;
  /** the parts of a long turn: its one line can't name them all (a turn of two or three parts says them itself) */
  steps?: string[];
  /** how many things it stands for, when that is more than one: a turn counts as much once it is over as it did while it ran */
  n?: number;
}
export const countOf = (lines: { n?: number }[]): number => lines.reduce((sum, l) => sum + (l.n ?? 1), 0);
export interface DoneGroup {
  id: string;
  /** the session, when it is one that can be opened */
  key?: string;
  title: string;
  machine?: string;
  /** still on Autopilot */
  on: boolean;
  /** …but not at work just now: "Autopilot rests until Sun 6:01 PM" */
  rests?: string;
  /** newest first */
  lines: DoneLine[];
}
export interface GotDone {
  groups: DoneGroup[];
  /** finished, but not by a session with words of its own: a report, a Work task */
  other: { id: string; at: number; title: string; machine?: string; href?: string }[];
  /** what matters only when it fails, in a few words each */
  upkeep: string[];
  /** all of it: what the lines of the groups stand for, and the others */
  total: number;
}

/** updates, checks and reports that come by themselves: said in one line at the end, not counted as work */
const UPKEEP = new Set(["Update", "Check", "Setup change", "Project reports"]);

/** A line as it is read: on one line, without the number of this project's rule at its end. */
export const plainLine = (s: string): string =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ \(rules? \d[\d, and+]*\)$/i, "");

/** The first sentence or two of an answer, whole sentences as far as they fit. */
export function opens(text: string, max = 220): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let out = "";
  for (const s of t.split(/(?<=[.!?]) (?=[A-Z0-9"“])/)) {
    if (out && out.length + s.length + 1 > max) break;
    out = out ? `${out} ${s}` : s;
  }
  return out.length <= max ? out : `${out.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}

/** The session an item is about: named by the item, or by the address it opens. */
export function keyOf(i: Pick<DoneItem, "sessionKey" | "href">): string | undefined {
  const k = i.sessionKey ?? /[?&](?:key|session)=([^&#]+)/.exec(i.href ?? "")?.[1];
  if (!k) return undefined;
  try {
    return decodeURIComponent(k);
  } catch {
    return undefined;
  }
}

const newest = (g: DoneGroup): number => Math.max(...g.lines.map((l) => l.at));

/** What was finished since `since`: a block for each session, the one that finished something last on top. */
export function gotDone(runs: DoneRun[], items: DoneItem[], since: number): GotDone {
  const groups = new Map<string, DoneGroup>();
  for (const p of runs) {
    const lines: DoneLine[] = [
      ...(p.sofar?.steps ?? []).map((s) => ({ at: s.at, text: plainLine(s.text) })),
      ...p.did.map((d) => {
        const n = d.made ?? (d.steps?.length || 1);
        return { at: d.at, text: plainLine(d.text), ...((d.steps?.length ?? 0) >= PARTS_FROM ? { steps: d.steps!.map(plainLine) } : {}), ...(n > 1 ? { n } : {}) };
      }),
    ].filter((l) => l.text && l.at >= since);
    if (!lines.length) continue;
    const id = p.key ?? p.id;
    const g = groups.get(id);
    const on = (p.state === "running" || p.state === "held") && !p.quiet; // while its machine says nothing it isn't known (rule 297)
    const rests = on ? p.rests : undefined;
    if (g) {
      g.lines.push(...lines);
      if (on) Object.assign(g, { on, rests });
    } else groups.set(id, { id, ...(p.key ? { key: p.key } : {}), title: p.title, machine: p.label, on, ...(rests ? { rests } : {}), lines });
  }
  const other: GotDone["other"] = [];
  const upkeep: string[] = [];
  for (const i of items) {
    // an offered next step stands with the finished work on the Board, but it isn't something that got done
    if (i.state !== "done" || i.id.startsWith("next:") || !i.at || i.at < since) continue;
    if (UPKEEP.has(i.kindLabel)) {
      upkeep.push(i.title);
      continue;
    }
    const key = keyOf(i);
    const run = key ? groups.get(key) : undefined;
    const ended = i.id.startsWith("pilot-done:");
    if (run && ended) continue; // its own lines say it
    const text = opens(i.answer ?? i.detail ?? "");
    if (run) {
      // while it is on Autopilot its turns say what got done; an answer it gave the owner after the run was over is one more thing
      if (!run.on && text && i.at > newest(run) + SAME_TURN) run.lines.push({ at: i.at, text });
      continue;
    }
    if (!key || !text || ended) {
      other.push({ id: i.id, at: i.at, title: i.title, ...(i.machine ? { machine: i.machine } : {}), ...(i.href ? { href: i.href } : {}) });
      continue;
    }
    const said = groups.get(`said:${key}`);
    if (said) said.lines.push({ at: i.at, text });
    else groups.set(`said:${key}`, { id: `said:${key}`, key, title: i.title, ...(i.machine ? { machine: i.machine } : {}), on: false, lines: [{ at: i.at, text }] });
  }
  for (const g of groups.values()) g.lines = sameOnce(g.lines.sort((a, b) => b.at - a.at));
  const list = [...groups.values()].sort((a, b) => b.lines[0].at - a.lines[0].at);
  return { groups: list, other: other.sort((a, b) => b.at - a.at), upkeep, total: countOf(list.flatMap((g) => g.lines)) + other.length };
}

/** The same words twice are one line, at the later time. */
function sameOnce(lines: DoneLine[]): DoneLine[] {
  const had = new Set<string>();
  return lines.filter((l) => !had.has(l.text) && had.add(l.text));
}

/** The day that ends now. */
export const lastDay = (runs: DoneRun[], items: DoneItem[], now: number): GotDone => gotDone(runs, items, now - DAY);

// ─── since you were last here ───

/** This browser's looks at the Hub: when it was last used there, and when the look before this one ended (0: there was none). */
export interface Looked {
  at: number;
  since: number;
}
/** so long without a touch, and the next one is a new visit */
export const VISIT_GAP_MS = 30 * 60e3;

/** Somebody is here at `now`. What is kept may be anything: it comes from the browser's own store. */
export function looked(kept: unknown, now: number): Looked {
  const k = kept as Partial<Looked> | null;
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= now;
  if (!k || typeof k !== "object" || !ok(k.at) || !k.at) return { at: now, since: 0 };
  if (now - k.at > VISIT_GAP_MS) return { at: now, since: k.at };
  return { at: now, since: ok(k.since) ? k.since : 0 };
}

/** What is newer than the last visit; 0 on a first one. */
export const newSince = (lines: { at: number; n?: number }[], since: number): number => (since ? countOf(lines.filter((l) => l.at > since)) : 0);

/** "at 9:12 PM", "yesterday at 11:40 PM", "on Tuesday at 8:05 AM", on this browser's clock. */
export function sinceSay(since: number, now: number): string {
  const d = new Date(since);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const day = (t: number) => {
    const x = new Date(t);
    return Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / DAY;
  };
  const back = day(now) - day(since);
  if (back <= 0) return `at ${time}`;
  if (back === 1) return `yesterday at ${time}`;
  return `${back < 7 ? `on ${d.toLocaleDateString("en-US", { weekday: "long" })}` : `on ${d.toLocaleDateString("en-US", { month: "long", day: "numeric" })}`} at ${time}`;
}

/** For the brief: one line a session, its newest words and how many things they stand for. Every session: the brief counts them all and shows a few. */
export interface DoneSay {
  title: string;
  machine?: string;
  key?: string;
  n: number;
  text: string;
}
export const doneSay = (d: GotDone): DoneSay[] => d.groups.map((g) => ({ title: g.title, ...(g.machine ? { machine: g.machine } : {}), ...(g.key ? { key: g.key } : {}), n: countOf(g.lines), text: g.lines[0].text }));
