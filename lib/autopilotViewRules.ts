/**
 * Autopilot runs as the Inbox, the Board and a session's page show them (rule 276): on whichever machine they are, with
 * Stop in reach. Pure, no imports: scripts/test-autopilot-until.mjs. lib/autopilot.ts makes the views, lib/autopilotFleet.ts
 * asks every machine for them.
 */

export interface PilotView {
  id: string;
  host: string;
  label: string;
  key?: string;
  tool: string;
  folder: string;
  title: string;
  goal: string;
  /** `keep`: the percent of the plan it leaves the owner (rule 278) */
  until?: { live: boolean; keep?: number };
  state: "running" | "held" | "done" | "stopped" | "needs-you";
  turns: number;
  maxTurns: number;
  maxHours: number;
  startedAt: number;
  endedAt?: number;
  why?: string;
  rest?: { kind: string; why: string; at: number; until?: number; fine?: boolean };
  /** rule 305: its next message waits for a window that takes none; `shut`: the owner may close that window from here */
  stuck?: { since: number; why: string; shut?: true };
  /** what it is doing this moment */
  now?: string;
  last?: { at: number; text: string };
  /** what its turns got done, oldest first (rule 279), each with what it committed (rule 292) */
  did: { turn: number; at: number; text: string; steps?: string[]; /** how many there were, when that is more than the newest in `steps` */ made?: number }[];
  /** rule 292: the turn that is running: what it last wrote, and what it has committed so far, oldest first */
  sofar?: { said?: { at: number; text: string }; steps: { at: number; text: string }[] };
  /** kept for the owner */
  forMe: { id: string; text: string; at: number; say?: string[]; /** rule 302: a yes takes a second tap; "all": a no as well */ sure?: true | "all"; /** rule 306: what the session would choose, and which button that is */ advice?: string; pick?: string; sent?: Sent; /** rule 299: it has to be answered by then (read here, from its words) */ due?: number }[];
  /** rule 307: what the owner answered (`a`) or left there lately, newest first; `got`: the session has it, `became`: what came of it. Missing: an older version */
  answered?: { id: string; text: string; at: number; how: "answered" | "left"; a?: string; say?: string[]; sure?: true | "all"; got?: true; became?: string; sent?: Sent }[];
  /** rule 325: what the owner answered for every question like it, oldest first, and what it did by that. Missing: an older version, or a run with a goal of its own */
  standing?: { id: string; q: string; a: string; at: number; uses?: { at: number; text: string }[] }[];
  testsOpen: number;
  /** rule 308: what it built, to be tried: how many are open, worked, didn't, need a person; the address the tester opens (or those the session names) */
  tests?: { open: number; worked: number; failed: number; person: number; app?: { url: string; live?: true; login?: true; /** its work isn't at that address before the run stops */ after?: true }; sites?: string[]; trying?: number };
  log: { at: number; text: string }[];
  /** rule 386: on a page `did`, `log` and the steps of `sofar` are left out; so many lines they make, so much it got done, and the newest line's time */
  story?: { lines: number; done: number; at: number };
  /** rule 297: its machine doesn't answer now; all of this is what it said then */
  quiet?: number;
  /** rule 297: what the owner told the run itself (stop, go on, let it rest) and its machine hasn't got yet */
  sent?: Sent;
}

/** Rule 297: what the owner said to a run whose machine didn't answer. It is delivered when that machine is back. */
export interface Sent {
  what: "answer" | "leave" | "go" | "stop" | "rest";
  at: number;
  text?: string;
  /** rule 325: the answer holds for every question like it */
  all?: true;
  /** the turn at work is to stop too */
  now?: boolean;
  /** it was brought there and not taken, and why: the owner has it to do again */
  why?: string;
  /** kept on the machine that shows this page, so it can be taken back here */
  here?: boolean;
}
export interface SentRow extends Sent {
  host: string;
  id: string;
  item?: string;
  /** the question as the card showed it: an answer never goes to one that was put in its place */
  asked?: string;
}
/** still on its way */
const under = (s: Sent | undefined): boolean => Boolean(s && !s.why);
export const ANSWERED_SHOWN = 12;
/** as many as a run keeps (FOR_ME_MAX, STANDING_MAX in autopilotRules.ts) */
const ASKS_SHOWN = 40;
const STANDING_SHOWN = 20;
/** Rule 325: may this answer be given for every question like it? The run must know how to hold one, and the question be one of yes or no. */
export const canStand = (p: Pick<PilotView, "standing" | "until">, q: Pick<PilotView["forMe"][number], "say">): boolean => p.standing !== undefined && Boolean(p.until) && Boolean(q.say?.length) && q.say!.every((w) => /^(?:yes|no)\b/i.test(w));
/** what still wants an answer */
export const openAsks = (p: Pick<PilotView, "forMe">): PilotView["forMe"] => p.forMe.filter((x) => !under(x.sent));

/**
 * Rule 350: which of many questions stand on a card before "Show all": the one the run stands still on (`why`), those with a time to answer by, then
 * the newest; never one the owner is in the middle of answering less (`held`). One or two more than `most` aren't worth a button. In the run's own order.
 */
export function firstAsks(list: PilotView["forMe"], o: { why?: string; most: number; held?: string[] }): PilotView["forMe"] {
  if (list.length <= o.most + 1) return list;
  const rank = (x: PilotView["forMe"][number]) => (under(x.sent) ? 3 : o.why !== undefined && x.text === o.why ? 0 : x.due !== undefined ? 1 : 2);
  const first = list
    .map((x, i) => ({ x, i }))
    .sort((a, b) => rank(a.x) - rank(b.x) || (a.x.due ?? 0) - (b.x.due ?? 0) || b.x.at - a.x.at || b.i - a.i)
    .slice(0, o.most)
    .map(({ x }) => x);
  return list.filter((x) => first.includes(x) || o.held?.includes(x.id));
}

export const isOn = (p: Pick<PilotView, "state">): boolean => p.state === "running" || p.state === "held";
/** it can't go on before the owner does something */
export const isBlocked = (p: PilotView): boolean => isOn(p) && p.rest?.kind === "you" && !under(p.sent) && !p.forMe.some((x) => under(x.sent) && x.sent!.what === "answer");
/** rule 343: on a session's own page its newest words stand just above the questions it keeps: several are one line there, unless it waits for an answer */
export const asksFolded = (p: PilotView): boolean => openAsks(p).length > 1 && !isBlocked(p);
/** Rule 305: it stands still, and nothing but the owner ends that. */
export const SHUT = "Close that window";
export const isStuck = (p: PilotView): boolean => p.state === "running" && !p.rest && Boolean(p.stuck) && !under(p.sent);
const HOUR = 3_600_000;
/** It rests to leave the owner their part of the plan, for longer than a night: they may rather have it go on (rule 278). */
export const isSparing = (p: PilotView): boolean => isOn(p) && p.rest?.kind === "plan" && !p.rest.fine && !under(p.sent) && (p.rest.until ?? 0) - p.rest.at > 12 * HOUR;

/** another sentence may follow it */
const full = (s: string): string => (/[.!?…]["”)]?$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const span = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 90 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
};
const clock = (t: number, now: number): string => {
  const d = new Date(t);
  const at = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date(now).toDateString()) return at;
  return `${d.toLocaleDateString("en-US", Math.abs(t - now) > 6 * 24 * HOUR ? { month: "short", day: "numeric" } : { weekday: "short" })} ${at}`;
};

/** An update or a missed answer is over within a minute: nothing is said of it. */
const BLIP_MS = 90_000;
export const isQuiet = (p: Pick<PilotView, "quiet">, now: number): boolean => p.quiet !== undefined && now - p.quiet > BLIP_MS;
/** Rule 297: "Kitchen PC hasn't answered since 7:46 PM. What you see here is from then." */
export const quietSay = (p: Pick<PilotView, "quiet" | "label">, now: number): string => (isQuiet(p, now) ? `${p.label} hasn't answered since ${clock(p.quiet!, now)}. What you see here is from then.` : "");

const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S{0,40}$/, "").replace(/[\s,;:(–—-]+$/, "")}…` : s);
/** Rule 297: what became of the owner's word: on its way, or not taken there. */
export function sentSay(s: Sent | undefined, label: string, now: number): string {
  if (!s) return "";
  const words = s.text ? ` “${short(s.text, 160)}”` : "";
  if (s.why) return `${s.what === "answer" ? `Your answer${words}` : s.what === "leave" ? "That you leave this" : s.what === "stop" ? "Your Stop" : s.what === "rest" ? "Your “Let it rest”" : `Your “Go on”${words && `, with${words},`}`} didn't get through on ${label}: ${full(s.why)}`;
  const at = clock(s.at, now);
  if (s.what === "stop") return `You stopped it at ${at}. It stops as soon as ${label} answers again.`;
  const did = s.what === "answer" ? `You answered${words}${s.all ? ", also for every question like it," : ""}` : s.what === "leave" ? "You left this" : s.what === "rest" ? "You let it rest" : `You said go on${words && `, with${words}`}`;
  return `${did} at ${at}. ${label} gets that as soon as it answers again.`;
}

const RUN_ID = /^ap-[a-z0-9]{4,30}$/;
const ITEM_ID = /^f-[a-z0-9]{4,30}$/;
const HOST = /^[\w.-]{1,64}$/;
/** What was kept, from the file here or from another machine: only what this knows. */
export function cleanSent(raw: unknown): SentRow[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 200).flatMap((r): SentRow[] => {
    const x = r as Partial<SentRow> | null;
    if (!x || !HOST.test(String(x.host ?? "")) || !RUN_ID.test(String(x.id ?? "")) || !["answer", "leave", "go", "stop", "rest"].includes(String(x.what)) || !num(x.at)) return [];
    const item = x.what === "answer" || x.what === "leave";
    if (item !== ITEM_ID.test(String(x.item ?? "")) || (x.what === "answer" && !str(x.text, 4_000).trim())) return [];
    return [{ host: x.host!, id: x.id!, what: x.what!, at: x.at!, ...(item ? { item: x.item } : {}), ...(str(x.text, 4_000).trim() ? { text: str(x.text, 4_000).trim() } : {}), ...(item && str(x.asked, 900) ? { asked: str(x.asked, 900) } : {}), ...(x.what === "answer" && x.all === true ? { all: true as const } : {}), ...(x.now === true ? { now: true } : {}), ...(str(x.why, 300) ? { why: str(x.why, 300) } : {}) }];
  });
}
const sameSent = (a: SentRow, b: Pick<SentRow, "host" | "id" | "item">): boolean => a.host.toLowerCase() === b.host.toLowerCase() && a.id === b.id && a.item === b.item;
/** Refusals after which the question itself goes from the page: said at the top of it, or the reason would go along. */
export const GONE_SAYS = {
  stopped: "Autopilot has stopped there. Answer in the session itself.",
  off: "That is no longer on its list.",
  settled: "The session says that is settled. Nothing was sent.",
} as const;
export const isGone = (refusal: string): boolean => Object.values<string>(GONE_SAYS).includes(refusal);

/** The owner's newest word about a thing is the one that counts; a Stop takes the place of everything else for that run. */
export const addSent = (rows: SentRow[], x: SentRow): SentRow[] => [...rows.filter((r) => !(sameSent(r, x) || (x.what === "stop" && sameSent({ ...r, item: undefined }, { ...x, item: undefined })))), x];
export const dropSent = (rows: SentRow[], x: Pick<SentRow, "host" | "id" | "item">): SentRow[] => rows.filter((r) => !sameSent(r, x));
/** as long as a silent machine's cards stay; one that wasn't taken is said for a day */
export const freshSent = (rows: SentRow[], now: number): SentRow[] => rows.filter((r) => now - r.at < (r.why ? DAY : QUIET_KEEP_MS));

/** The runs with what the owner told them meanwhile. */
export function withSent(list: PilotView[], rows: (SentRow & { here?: boolean })[]): PilotView[] {
  if (!rows.length) return list;
  const of = (p: PilotView, item?: string): Sent | undefined => {
    const r = rows.filter((x) => sameSent(x, { host: p.host, id: p.id, item })).sort((a, b) => b.at - a.at)[0];
    return r && { what: r.what, at: r.at, ...(r.text ? { text: r.text } : {}), ...(r.all ? { all: true as const } : {}), ...(r.now ? { now: true } : {}), ...(r.why ? { why: r.why } : {}), ...(r.here ? { here: true } : {}) };
  };
  return list.map((p) => {
    const sent = of(p);
    return { ...p, ...(sent ? { sent } : {}), forMe: p.forMe.map((q) => ((s) => (s ? { ...q, sent: s } : q))(of(p, q.id))), ...(p.answered ? { answered: p.answered.map((q) => ((s) => (s && s.at > q.at ? { ...q, sent: s } : q))(of(p, q.id))) } : {}) };
  });
}

/** Rule 297: a silent machine's runs stay this long. */
export const QUIET_KEEP_MS = 7 * 24 * HOUR;
export interface KeptPilots {
  [host: string]: { at: number; label: string; runs: PilotView[] };
}
/**
 * Who answered is as it says; who didn't is as it last said, with when that was. `runs` missing: no answer (off, or not
 * reached). One the owner took out of the group (`gone`) is forgotten; one that is merely missing from the list isn't: a
 * heartbeat file that can't be read for a moment looks the same.
 */
export function keepPilots(kept: KeptPilots, asked: { host: string; label: string; runs?: PilotView[]; at?: number }[], gone: string[], now: number): { kept: KeptPilots; list: PilotView[] } {
  const next: KeptPilots = {};
  for (const [host, k] of Object.entries(kept)) if (now - k.at < QUIET_KEEP_MS && !gone.includes(host)) next[host] = k;
  for (const a of asked) if (a.runs) next[a.host] = { at: a.at ?? now, label: a.label, runs: a.runs };
  const heard = new Set(asked.filter((a) => a.runs).map((a) => a.host));
  const label = new Map(asked.map((a) => [a.host, a.label]));
  // a PC that was given another name answers under that one, with the same runs
  const alive = new Set(asked.flatMap((a) => (a.runs ?? []).map((p) => p.id)));
  const list = Object.entries(next).flatMap(([host, k]) => (heard.has(host) ? k.runs.map((p) => (now - k.at > BLIP_MS ? { ...p, quiet: k.at } : p)) : k.runs.filter((p) => !alive.has(p.id)).map((p) => ({ ...p, label: label.get(host) ?? k.label, quiet: k.at }))));
  return { kept: next, list };
}
/** From the file: runs as another machine's answer is read. */
export function cleanKept(raw: unknown): KeptPilots {
  const out: KeptPilots = {};
  for (const [host, k] of Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, { at?: unknown; label?: unknown; runs?: unknown } | null>) : {})) if (HOST.test(host) && k && num(k.at)) out[host] = { at: num(k.at), label: str(k.label, 80) || host, runs: cleanPilots(k.runs, host, str(k.label, 80) || host) };
  return out;
}
/** What was just done there, for what is kept of it: an answered question doesn't come back when the machine then goes quiet. */
export function settleKept(kept: KeptPilots, x: Pick<SentRow, "host" | "id" | "item" | "what">): KeptPilots {
  const k = kept[x.host];
  if (!k) return kept;
  const runs = k.runs.flatMap((p): PilotView[] => {
    if (p.id !== x.id) return [p];
    if (x.what === "stop") return [];
    if (x.item) return [{ ...p, forMe: p.forMe.filter((q) => q.id !== x.item), ...(x.what === "answer" && p.rest?.kind === "you" ? { rest: undefined } : {}) }];
    return [x.what === "rest" ? { ...p, ...(p.rest ? { rest: { ...p.rest, fine: true } } : {}) } : { ...p, rest: undefined }];
  });
  return { ...kept, [x.host]: { ...k, runs } };
}

/** How long and how far, in one line: "until you stop it, on its PC · turn 12 · on for 3 h". */
export function pilotHow(p: PilotView, now: number): string {
  const how = p.until ? `until you stop it, ${p.until.live ? "live too" : "on its PC"}${p.until.keep ? `, leaves you ${p.until.keep}% of the plan` : ""}` : `at most ${p.maxTurns} turns or ${p.maxHours} h`;
  return [how, p.turns ? `turn ${p.turns}` : "starting", isOn(p) ? `on for ${span(now - p.startedAt)}` : `ended ${span(now - (p.endedAt ?? now))} ago`].join(" · ");
}

/** What it is doing, or why it isn't. */
/** Rule 368: on, but not at work by itself just now, in a few words: it stood as "still at work" beside what it got done. (Its session may be at work all the same, on words of the owner's own: so it speaks of the Autopilot.) */
export function restsSay(p: PilotView, now: number): string | undefined {
  if (!isOn(p)) return undefined;
  if (p.rest) return isBlocked(p) ? "waits for you" : p.rest.until && p.rest.until > now ? `Autopilot rests until ${clock(p.rest.until, now)}` : "Autopilot rests";
  return p.state === "held" ? "the fleet is paused" : p.stuck ? "Autopilot stands still" : undefined;
}
export function pilotNow(p: PilotView, now: number): string {
  if (!isOn(p)) return p.why ?? "";
  if (p.rest) return p.rest.until && p.rest.until > now ? `${full(p.rest.why)} It goes on ${clock(p.rest.until, now).replace(/^(?=\d)/, "at ")}.` : p.rest.why;
  if (p.state === "held") return "Held: the fleet is paused.";
  if (p.stuck) return p.stuck.why;
  return p.now ?? (p.last ? `Last: ${p.last.text}` : "Starting.");
}

/** What the turn that is running last wrote: "It wrote 4 min ago: …". */
export function pilotSaid(p: Pick<PilotView, "state" | "sofar">, now: number): string {
  const s = isOn(p) ? p.sofar?.said : undefined;
  return s ? `It wrote ${now - s.at < 60_000 ? "just now" : `${span(now - s.at)} ago`}: ${s.text}` : "";
}

/** Rule 350: a run in two lines, for a list of several: how far it is, and what it wrote last, or why it isn't at work. */
export function pilotBrief(p: PilotView, now: number): { how: string; text: string } {
  const at = [p.turns ? `turn ${p.turns}` : "starting", isOn(p) ? `on for ${span(now - p.startedAt)}` : ""].filter(Boolean).join(" · ");
  return { how: `${p.label} · ${at}`, text: p.rest || p.stuck || p.state === "held" ? pilotNow(p, now) : pilotSaid(p, now) || pilotNow(p, now) };
}

/** How much it got done: a turn counts for what it committed, the one that runs as well as those that ended. */
export const pilotDone = (p: Pick<PilotView, "did" | "sofar" | "story">): number => p.story?.done ?? p.did.reduce((n, d) => n + (d.made ?? (d.steps?.length || 1)), p.sofar?.steps.length ?? 0);

/**
 * What it got done, newest first: the commits of the turn that runs, then one line a turn with what it committed (`steps`);
 * between them what else happened (a rest, an answer of the owner's). A run from before those lines has only its log. Not why it rests now (that stands beside it), and not that it started and nothing more.
 */
export function pilotStory(p: Pick<PilotView, "did" | "log" | "rest" | "sofar">): { at: number; text: string; done: boolean; steps?: string[]; made?: number }[] {
  const news = p.sofar?.steps ?? [];
  const log = p.log.filter((l) => (!pilotDone(p) || !/^Turn \d+:/.test(l.text)) && !(p.rest && l.at >= p.rest.at - 5_000 && l.text.endsWith(p.rest.why)));
  if (!pilotDone(p) && log.length < 2) return [];
  // a turn that made one commit said the same in its own line
  return [...news.map((x) => ({ at: x.at, text: x.text, done: true })), ...p.did.map((d) => ({ at: d.at, text: d.text, done: true, ...((d.steps?.length ?? 0) > 1 ? { steps: d.steps, ...(d.made ? { made: d.made } : {}) } : {}) })), ...log.map((l) => ({ at: l.at, text: l.text, done: false }))].sort((a, b) => b.at - a.at);
}

/**
 * Rule 386: a run as a list of a page carries it: without the lines of what it got done, which stand folded there and are most of its weight
 * (17 turns with their commits: 11 of 16 KB). Opened, they are asked for: GET /api/autopilot?story=<id>&host=.
 */
export function lightRun(p: PilotView): PilotView {
  if (p.story) return p;
  const lines = pilotStory(p);
  return { ...p, did: [], log: [], ...(p.sofar ? { sofar: { ...p.sofar, steps: [] } } : {}), story: { lines: lines.length, done: pilotDone(p), at: lines[0]?.at ?? 0 } };
}
/** Is this the run asked for, with at least what the page counts already? (The list a page shows may be a minute old.) */
export const tellsStory = (p: PilotView | undefined, id: string, host?: string | null, at = 0): boolean =>
  !!p && p.id === id && (!host || p.host === host) && (pilotStory(p)[0]?.at ?? 0) >= at;
/** Rule 386: a card of a run names it, and the run stands once in the answer. One that isn't among `pilots` stays with its card, light as well. */
export function nameRuns<T extends { pilot?: PilotView }>(items: T[], pilots: PilotView[]): T[] {
  return items.map((i) => (!i.pilot ? i : { ...i, pilot: pilots.some((p) => p.id === i.pilot!.id && p.host === i.pilot!.host) ? ({ id: i.pilot.id, host: i.pilot.host } as PilotView) : lightRun(i.pilot) }));
}
/** The page's side: each card has its run again. An older machine sends them whole. */
export function putRuns<T extends { pilot?: PilotView }>(items: T[], pilots: PilotView[] | undefined): T[] {
  return items.map((i) => {
    if (!i.pilot || i.pilot.state) return i;
    const run = pilots?.find((p) => p.id === i.pilot!.id && p.host === i.pilot!.host);
    return { ...i, pilot: run };
  });
}

const str = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** From another machine: only what this knows, under the name of the machine that was asked. */
export function cleanPilots(raw: unknown, host: string, label: string): PilotView[] {
  if (!Array.isArray(raw)) return [];
  const out: PilotView[] = [];
  for (const r of raw.slice(0, 40)) {
    const p = r as Partial<PilotView> | null;
    if (!p || !/^ap-[a-z0-9]{4,30}$/.test(String(p.id ?? "")) || !["running", "held", "done", "stopped", "needs-you"].includes(String(p.state))) continue;
    const stuck = p.stuck && typeof p.stuck === "object" && num(p.stuck.since) && str(p.stuck.why, 600) ? { since: num(p.stuck.since), why: str(p.stuck.why, 600), ...(p.stuck.shut === true ? { shut: true as const } : {}) } : undefined;
    const rest = p.rest && typeof p.rest === "object" ? { kind: str(p.rest.kind, 20), why: str(p.rest.why, 400), at: num(p.rest.at), ...(num(p.rest.until) ? { until: num(p.rest.until) } : {}), ...(p.rest.fine === true ? { fine: true } : {}) } : undefined;
    out.push({
      id: p.id!,
      host,
      label,
      ...(/^[a-z]+:[\w.:-]{6,120}$/.test(String(p.key ?? "")) ? { key: p.key } : {}),
      tool: str(p.tool, 12) || "claude",
      folder: str(p.folder, 400),
      title: str(p.title, 200) || "A session",
      goal: str(p.goal, 400),
      ...(p.until && typeof p.until === "object" ? { until: { live: p.until.live === true, ...(num(p.until.keep) ? { keep: num(p.until.keep) } : {}) } } : {}),
      state: p.state as PilotView["state"],
      turns: num(p.turns),
      maxTurns: num(p.maxTurns),
      maxHours: num(p.maxHours),
      startedAt: num(p.startedAt),
      ...(num(p.endedAt) ? { endedAt: num(p.endedAt) } : {}),
      ...(str(p.why, 400) ? { why: str(p.why, 400) } : {}),
      ...(rest ? { rest } : {}),
      ...(stuck ? { stuck } : {}),
      ...(str(p.now, 300) ? { now: str(p.now, 300) } : {}),
      ...(p.last && str(p.last.text, 400) ? { last: { at: num(p.last.at), text: str(p.last.text, 400) } } : {}),
      did: (Array.isArray(p.did) ? p.did : []).slice(-40).flatMap((d) => (d && str(d.text, 240) ? [{ turn: num(d.turn), at: num(d.at), text: str(d.text, 240), ...(Array.isArray(d.steps) && d.steps.length ? { steps: d.steps.slice(0, 12).map((x) => str(x, 160)).filter(Boolean), ...(num(d.made) > d.steps.length ? { made: Math.min(500, Math.round(num(d.made))) } : {}) } : {}) }] : [])),
      ...(p.sofar && typeof p.sofar === "object"
        ? {
            sofar: {
              ...(p.sofar.said && str(p.sofar.said.text, 400) ? { said: { at: num(p.sofar.said.at), text: str(p.sofar.said.text, 400) } } : {}),
              steps: (Array.isArray(p.sofar.steps) ? p.sofar.steps : []).slice(-20).flatMap((x) => (x && str(x.text, 160) ? [{ at: num(x.at), text: str(x.text, 160) }] : [])),
            },
          }
        : {}),
      forMe: (Array.isArray(p.forMe) ? p.forMe : [])
        .filter((x) => x && /^f-[a-z0-9]{4,30}$/.test(String(x.id ?? "")) && typeof x.text === "string")
        .slice(0, ASKS_SHOWN)
        .map((x) => ({ id: x.id, text: str(x.text, 900), at: num(x.at), ...(Array.isArray(x.say) ? { say: x.say.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 60).slice(0, 4) } : {}) })),
      ...(Array.isArray(p.answered)
        ? {
            answered: p.answered
              .filter((x) => x && ITEM_ID.test(String(x.id ?? "")) && str(x.text, 900) && (x.how === "left" || (x.how === "answered" && str(x.a, 4_000))))
              .slice(0, ANSWERED_SHOWN)
              .map((x) => ({ id: x.id, text: str(x.text, 900), at: num(x.at), how: x.how, ...(x.how === "answered" ? { a: str(x.a, 4_000) } : {}), ...(Array.isArray(x.say) ? { say: x.say.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 60).slice(0, 4) } : {}), ...(x.got === true ? { got: true as const } : {}), ...(str(x.became, 600) ? { became: str(x.became, 600) } : {}) })),
          }
        : {}),
      ...(Array.isArray(p.standing)
        ? {
            standing: p.standing
              .filter((x) => x && ITEM_ID.test(String(x.id ?? "")) && str(x.q, 600) && str(x.a, 600))
              .slice(0, STANDING_SHOWN)
              .map((x) => ({ id: x.id, q: str(x.q, 600), a: str(x.a, 600), at: num(x.at), ...(Array.isArray(x.uses) && x.uses.length ? { uses: x.uses.slice(-20).flatMap((u) => (u && str(u.text, 600) ? [{ at: num(u.at), text: str(u.text, 600) }] : [])) } : {}) })),
          }
        : {}),
      testsOpen: num(p.testsOpen),
      ...(p.tests && typeof p.tests === "object" ? { tests: cleanTests(p.tests) } : {}),
      log: (Array.isArray(p.log) ? p.log : []).slice(-12).map((l) => ({ at: num(l?.at), text: str(l?.text, 400) })),
    });
  }
  return out;
}

const SITE_RE = /^https?:\/\/[^\s"'<>]{3,300}$/;
function cleanTests(t: NonNullable<PilotView["tests"]>): NonNullable<PilotView["tests"]> {
  const url = str(t.app?.url, 300);
  const sites = (Array.isArray(t.sites) ? t.sites : []).filter((x) => typeof x === "string" && SITE_RE.test(x)).slice(0, 2);
  return {
    open: num(t.open),
    worked: num(t.worked),
    failed: num(t.failed),
    person: num(t.person),
    ...(SITE_RE.test(url) ? { app: { url, ...(t.app!.live === true ? { live: true as const } : {}), ...(t.app!.login === true ? { login: true as const } : {}), ...(t.app!.after === true ? { after: true as const } : {}) } } : {}),
    ...(Array.isArray(t.sites) ? { sites } : {}),
    ...(num(t.trying) ? { trying: num(t.trying) } : {}),
  };
}

/** Rule 308: "What to try" in few words: what is open, and what came of the rest; what only a person can do first (rule 326). */
export function trySay(t: NonNullable<PilotView["tests"]>): string {
  return [t.person ? `${t.person} ${t.person === 1 ? "needs" : "need"} a person` : "", t.failed ? `${t.failed} didn't work` : "", t.open ? `${t.open} open` : "", t.worked ? `${t.worked} worked` : ""].filter(Boolean).join(" · ");
}

const DAY = 86_400_000;
const post = (label: string, body: Record<string, unknown>, said: string, style?: "primary" | "danger") => ({ label, ...(style ? { style } : {}), method: "POST" as const, path: "/api/autopilot", body, said });

/**
 * The Board's items for them: what is on (running, with Stop), what one keeps for the owner (one card for each run, whose
 * questions are answered one by one; it rings only when the run can't go on without them), and what finished.
 */
export function pilotItems(pilots: PilotView[], now: number) {
  const out = [];
  for (const p of pilots) {
    const at = { host: p.host, id: p.id };
    const quiet = isQuiet(p, now);
    const asks = openAsks(p);
    const base = { kind: "agent" as const, title: p.title, machine: p.label, href: p.key ? `/session?key=${encodeURIComponent(p.key)}` : `/workbench?folder=${encodeURIComponent(p.folder)}&host=${encodeURIComponent(p.host)}` };
    const stop = post("Stop", { action: "stop", ...at }, "Autopilot stopped. A turn already running finishes; nothing new is sent.", "danger");
    if (isOn(p)) {
      const blocked = isBlocked(p);
      const sparing = isSparing(p);
      const stuck = isStuck(p);
      const card = blocked || sparing || stuck;
      const from = p.rest?.at ?? p.stuck?.since ?? 0;
      // whether it still runs isn't known while its machine says nothing (rule 297)
      if (!card) out.push({ ...base, id: `pilot:${p.host}:${p.id}`, kindLabel: "On Autopilot", detail: `${[quietSay(p, now), sentSay(p.sent, p.label, now), full(pilotNow(p, now))].filter(Boolean).join(" ")} ${pilotHow(p, now).replace(/^./, (c) => c.toUpperCase())}`, state: quiet ? ("pending" as const) : ("running" as const), at: p.startedAt, actions: under(p.sent) ? [] : [stop], pilot: p });
      if (card || (asks.length && !(under(p.sent) && p.sent!.what === "stop")))
        out.push({
          ...base,
          id: `pilot-ask:${p.host}:${p.id}${card ? `:${from}` : ""}`,
          about: `pilot-ask:${p.host}:${p.id}${blocked ? ":stands" : sparing ? ":spares" : stuck ? ":stuck" : ""}`,
          kindLabel: blocked ? "Autopilot waits for you" : stuck ? "Autopilot stands still" : sparing ? "Autopilot is resting" : quiet ? "Kept for you" : "Kept for you, it goes on meanwhile",
          detail: blocked ? p.rest!.why : stuck ? p.stuck!.why : sparing ? pilotNow(p, now) : short(asks.map((x) => x.text).join(" · "), 600),
          state: "waiting" as const,
          at: card ? from : Math.max(...asks.map((x) => x.at)),
          ...(card ? {} : { told: true }),
          // rule 380: one that rests to spare the plan goes on by itself
          ...(blocked || stuck ? { holds: true } : {}),
          actions: blocked ? [post("Go on", { action: "go", ...at }, "It goes on now.", "primary"), stop] : stuck ? [...(p.stuck!.shut ? [post(SHUT, { action: "shut", ...at }, "That window is closed. It goes on now.", "primary")] : []), stop] : sparing ? [post("Go on, use the rest", { action: "go", ...at }, "It goes on now and uses the rest of your plan.", "primary"), post("Let it rest", { action: "rest", ...at }, "It rests until the plan resets.")] : [],
          pilot: p,
        });
    } else if (p.state === "done" && now - (p.endedAt ?? 0) < DAY) {
      out.push({ ...base, id: `pilot-done:${p.host}:${p.id}`, kindLabel: "Autopilot finished", detail: `After ${p.turns} turn${p.turns === 1 ? "" : "s"}. ${p.last?.text ?? p.why ?? ""}`.trim(), state: "done" as const, at: p.endedAt });
    }
  }
  return out;
}

/** Rule 301: one question out of the several a run keeps: `of` its card's id (without what changes when the run goes on), `n` how many it keeps, `why` it stands still. */
export interface AskPart {
  of: string;
  n: number;
  why?: string;
}

/**
 * Rule 301: one at a time, every question a run keeps is a card of its own (15 of them stood on two cards, each counted as
 * one). They stay together, in the run's own order; what has to be answered within a day (`soonMs`) says so by itself, and
 * one whose time has passed doesn't stand before it. A
 * run that rests to spare the plan, or stands still (rule 305), keeps its own card for that. An id doesn't change when the run goes on again.
 */
export function askByAsk<T extends { id: string; at?: number; due?: number; soon?: boolean; pilot?: PilotView; part?: AskPart }>(items: T[], now: number, soonMs: number): T[] {
  return items.flatMap((i) => {
    const p = i.pilot;
    const asks = p && i.id.startsWith("pilot-ask:") ? openAsks(p) : [];
    if (!p || !asks.length) return [i];
    const first = Math.min(...asks.map((q) => q.at));
    const why = isBlocked(p) && p.rest?.why && !p.forMe.some((x) => x.text === p.rest!.why) ? p.rest.why : undefined;
    const each = asks.map((q, k): T => ({ ...i, id: `pilot-ask:${p.host}:${p.id}#${q.id}`, at: first + k, due: q.due, soon: q.due !== undefined && q.due > now && q.due - now < soonMs, pilot: { ...p, forMe: [q] }, part: { of: `pilot-ask:${p.host}:${p.id}`, n: asks.length, ...(why ? { why } : {}) } }));
    return isSparing(p) || isStuck(p) ? [{ ...i, due: undefined, soon: undefined, pilot: { ...p, forMe: [] } }, ...each] : each;
  });
}

/** Rule 307: may what waits for a silent machine still go there? Not when it was answered or left there since. */
export const stillWanted = (run: Pick<PilotView, "forMe" | "answered">, row: Pick<SentRow, "item" | "at" | "what">): boolean => run.forMe.some((q) => q.id === row.item) || (row.what === "answer" && Boolean(run.answered?.some((q) => q.id === row.item && q.at < row.at)));

/** Rule 307: where an answer of the owner's stands: what came of it, or whether the session has it. */
export const answerSay = (q: NonNullable<PilotView["answered"]>[number]): string => (q.how === "left" ? "It wasn't told anything." : q.became ? q.became : q.got ? "It has your answer." : "It hasn't read this yet.");

/** For the morning brief: what is on, and what it got done in the last day (else what it said last). */
export function pilotLines(pilots: PilotView[], now: number): string[] {
  const lately = (p: PilotView): string => {
    const did = [...p.did, ...(p.sofar?.steps ?? [])].filter((d) => d.at > now - DAY);
    if (!did.length) return p.rest || !p.last ? "" : ` It said last: ${p.last.text}`;
    return ` In the last day it got done: ${did.slice(-6).map((d) => d.text.replace(/[.\s]+$/, "")).join("; ")}${did.length > 6 ? `; and ${did.length - 6} step${did.length === 7 ? "" : "s"} before that` : ""}.`;
  };
  return pilots.filter(isOn).map((p) => {
    const asks = openAsks(p);
    const n = asks.length;
    const soon = asks.filter((x) => x.due !== undefined && x.due > now && x.due - now < 36 * HOUR); // rule 299
    return `"${p.title}" on ${p.label}: ${pilotHow(p, now)}.${isQuiet(p, now) ? ` ${quietSay(p, now)}` : ""}${p.rest || isStuck(p) ? ` ${pilotNow(p, now)}` : ""}${lately(p)}${n ? ` It keeps ${n} question${n === 1 ? "" : "s"} for the owner.${soon.map((x) => ` Needed by ${clock(x.due!, now)}: "${short(x.text.replace(/\s+/g, " "), 240)}"`).join("")}` : ""}`.trim();
  });
}
