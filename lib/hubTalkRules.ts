/**
 * Rule 385: the Hub's conversation outlives the page. It was the page's own: whoever followed a link in an answer came back to an empty
 * box, the next question began a new talk with Hermes, and an answer that arrived meanwhile was shown to nobody. On a phone that put the
 * app to sleep, every question that took longer than a glance ended like that.
 * It is kept in the browser it was held in, for an hour after its last word, beside what is typed there (lib/keptWords.ts: one shelf for
 * each network and person). components/hub/hubTalk.ts holds it. Pure, no imports: scripts/test-hub-talk.mjs.
 */

export interface TalkJob {
  id: string;
  machine: string;
  status: string;
  key?: string;
  /** Hermes at the front door answers it: who, where, and since when */
  door?: { who: string; label: string; on: string; from: number };
}
export interface TalkTurn {
  who: "you" | "mc";
  text: string;
  via?: string;
  card?: { id: string; text: string; state?: string };
  job?: TalkJob;
  group?: { id: string; items: { jobId: string; machine: string; status: string; text?: string; key?: string }[] };
  /** its place in the Hub's history (rule 158) */
  hid?: string;
  /** the question it couldn't answer, to be asked once more */
  again?: string;
}
export interface Talk {
  turns: TalkTurn[];
  /** the session of Hermes that the next question goes on with, the machine and Bot it lives on, and when it last answered */
  hermes?: { sid: string; on: string; at: number };
  /** earlier ones that are no longer kept here */
  gone?: number;
}

const HOUR = 3600e3;
/** so long after the last word a talk is still there; one that waits for a machine's answer, a day */
export const TALK_MS = HOUR;
export const WAITS_MS = 24 * HOUR;
/** So long after its last answer Hermes goes on in the same session. Later it begins a new one and is told what was said (rule 385): in
 *  a running one a question comes bare, without the notes that bear on it, and "what should I do first?" was answered from an hour ago. */
export const HERMES_MS = 15 * 60e3;
/** kept in the browser: so many turns, and so much of one answer */
export const TURNS_MOST = 30;
export const TEXT_MOST = 20_000;
/** So often is it looked for, 4 seconds apart: longer than an old answer may take. Counted in looks and not by the clock, for that goes on
 *  while a phone sleeps, and a page that wakes has to look once more before it gives up. */
export const ANSWER_LOOKS = 90;
/** the same for Hermes: every second at first, then every three, for a quarter of an hour. Then the box is free again, and it is looked for
 *  as rarely as a long job. */
export const HERMES_LOOKS = 320;
/** so many looks in a row that got no answer, and a talk no longer waits for that machine */
export const MISSES_MOST = 60;
/** A job is looked for every few seconds for half an hour, then twice a minute, for a day. */
export const JOB_LOOKS = 400;
export const LATE_LOOKS = 2880;
export const LATE_MS = 30_000;
/** so many answers without it, and the machine that is asked doesn't know that job: another one answers the web front now, or it is too old */
export const GONE_LOOKS = 5;
export const GONE_SAYS = "What came of this can't be looked up from here any more: it was started through another machine, or it is too old. **Sessions** has the conversation itself.";
/** asked longer ago than this, a question Hermes failed at isn't put to somebody else without being asked to */
export const ASK_ON_MS = 15 * 60e3;

const ENDED = new Set(["done", "error", "expired"]);
export const ended = (status: string): boolean => ENDED.has(status);
const waits = (t: TalkTurn): boolean => (!!t.job && !ended(t.job.status)) || !!t.group?.items.some((i) => !ended(i.status));

/** Is it still the talk somebody is in? `at`: its last change. */
export function stillOn(turns: TalkTurn[], at: number, now: number): boolean {
  return turns.length > 0 && now - at < (turns.some(waits) ? WAITS_MS : TALK_MS);
}

/** What goes on the shelf; "" for none. */
export function packTalk(t: Talk): string {
  if (!t.turns.length) return "";
  const kept = t.turns.slice(-TURNS_MOST);
  const gone = (t.gone ?? 0) + t.turns.length - kept.length;
  return JSON.stringify({
    turns: kept.map((x) => (x.text.length > TEXT_MOST ? { ...x, text: `${x.text.slice(0, TEXT_MOST)}…\n\n*The rest of it is under Recent questions.*` } : x)),
    ...(t.hermes ? { hermes: t.hermes } : {}),
    ...(gone ? { gone } : {}),
  } satisfies Talk);
}

/** The session to go on with at `on`; none when it is too long ago, or lives elsewhere. */
export const goesOn = (h: Talk["hermes"], on: string, now: number): string | undefined => (h && h.on === on && now - h.at < HERMES_MS ? h.sid : undefined);

const isTurn = (x: unknown): x is TalkTurn => {
  const t = x as TalkTurn | null;
  return !!t && typeof t === "object" && (t.who === "you" || t.who === "mc") && typeof t.text === "string" && (!t.job || typeof t.job.id === "string") && (!t.group || Array.isArray(t.group.items));
};

/** What a page finds when it opens; null when there is nothing, or when it is over. */
export function openTalk(left: { text: string; at: number } | null, now: number): Talk | null {
  if (!left) return null;
  try {
    const j = JSON.parse(left.text) as Talk | null;
    const turns = Array.isArray(j?.turns) ? j.turns.filter(isTurn) : [];
    if (!stillOn(turns, left.at, now)) return null;
    const h = j?.hermes;
    return { turns, ...(typeof h?.sid === "string" && typeof h.on === "string" && typeof h.at === "number" ? { hermes: { sid: h.sid, on: h.on, at: h.at } } : {}), ...(Number(j?.gone) > 0 ? { gone: Number(j?.gone) } : {}) };
  } catch {
    return null;
  }
}

/** What a page that was loaded anew has to ask about again: what was running, and the question that had no answer yet. */
export type Loose = { kind: "job"; job: TalkJob; q: string; hid?: string } | { kind: "group"; id: string; ids: string[] } | { kind: "question"; q: string; hid?: string };
export function loose(turns: TalkTurn[]): Loose[] {
  const out: Loose[] = [];
  let q = "";
  for (const t of turns) {
    if (t.who === "you") q = t.text;
    else if (t.job && !ended(t.job.status)) out.push({ kind: "job", job: t.job, q, ...(t.hid ? { hid: t.hid } : {}) });
    else if (t.group && waits(t)) out.push({ kind: "group", id: t.group.id, ids: t.group.items.map((i) => i.jobId) });
  }
  const last = turns.at(-1);
  if (last?.who === "you") out.push({ kind: "question", q: last.text, ...(last.hid ? { hid: last.hid } : {}) });
  return out;
}

/** The question a turn answers. */
export const askedFor = (turns: TalkTurn[], i: number): string | undefined => turns.slice(0, i).findLast((t) => t.who === "you")?.text;

/** What the history is told of a turn, and what it has been told by then. While a job runs only its state, not every line of progress; and the
 *  words only when they are others than it got before: what comes back from the shelf may be cut, and isn't to replace the whole answer. */
export interface Told {
  answer?: string;
  rest: string;
}
export function patchFor(t: TalkTurn, was: Told | undefined): { body: Record<string, unknown>; told: Told } | null {
  const rest = { via: t.via, card: t.card, job: t.job, group: t.group };
  const sig = JSON.stringify(rest);
  const runs = !!t.job && !ended(t.job.status);
  const answer = t.text !== was?.answer && !(was && runs) ? t.text : undefined;
  if (was && was.rest === sig && answer === undefined) return null;
  return { body: { ...(answer === undefined ? {} : { answer }), ...rest }, told: { answer: answer ?? was?.answer, rest: sig } };
}

/** What a card says after Yes or Cancel. One that was decided somewhere else meanwhile (the Inbox, Telegram, a page that closed) says that. */
export function cardSays(r: { error?: string; status?: string }): string {
  const was = /^That card is already (\w+)/.exec(r.error ?? "")?.[1];
  if (was) return was;
  if (r.status === "done") return "done";
  return r.error || r.status === "failed" ? `failed: ${r.error ?? ""}` : (r.status ?? "cancelled");
}

/** The line broke, in the browser's own words or with a page where an answer should be: said so that it helps. */
export const brokeSays = (e: unknown): string =>
  e instanceof TypeError || e instanceof SyntaxError ? "The connection broke while this was being sent. If it went through, it shows under Running now; if not, ask again." : ((e as Error)?.message ?? String(e));

/** The answer as the Hub's history has it; null while it has none. */
export function fromHistory(e: { answer?: string; via?: string; card?: TalkTurn["card"]; job?: TalkJob; group?: TalkTurn["group"] } | null | undefined, hid: string): TalkTurn | null {
  if (!e || (!e.answer?.trim() && !e.job && !e.group && !e.card)) return null;
  return { who: "mc", text: e.answer ?? "", hid, ...(e.via ? { via: e.via } : {}), ...(e.card ? { card: e.card } : {}), ...(e.job ? { job: e.job } : {}), ...(e.group ? { group: e.group } : {}) };
}
