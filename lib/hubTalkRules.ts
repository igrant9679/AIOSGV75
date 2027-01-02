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
  /** the talk with Hermes that the next question goes on with, and the machine and Bot it lives on */
  hermes?: { sid: string; on: string };
  /** earlier ones that are no longer kept here */
  gone?: number;
}

const HOUR = 3600e3;
/** so long after the last word a talk is still there; one that waits for a machine's answer, a day */
export const TALK_MS = HOUR;
export const WAITS_MS = 24 * HOUR;
/** kept in the browser: so many turns, and so much of one answer */
export const TURNS_MOST = 30;
export const TEXT_MOST = 20_000;
/** So often is it looked for, 4 seconds apart: longer than an old answer may take. Counted in looks and not by the clock, for that goes on
 *  while a phone sleeps, and a page that wakes has to look once more before it gives up. */
export const ANSWER_LOOKS = 90;
/** the same for Hermes: every second at first, then every three, for a quarter of an hour */
export const HERMES_LOOKS = 320;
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
    return { turns, ...(typeof h?.sid === "string" && typeof h.on === "string" ? { hermes: { sid: h.sid, on: h.on } } : {}), ...(Number(j?.gone) > 0 ? { gone: Number(j?.gone) } : {}) };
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

/** The answer as the Hub's history has it; null while it has none. */
export function fromHistory(e: { answer?: string; via?: string; card?: TalkTurn["card"]; job?: TalkJob; group?: TalkTurn["group"] } | null | undefined, hid: string): TalkTurn | null {
  if (!e || (!e.answer?.trim() && !e.job && !e.group && !e.card)) return null;
  return { who: "mc", text: e.answer ?? "", hid, ...(e.via ? { via: e.via } : {}), ...(e.card ? { card: e.card } : {}), ...(e.job ? { job: e.job } : {}), ...(e.group ? { group: e.group } : {}) };
}
