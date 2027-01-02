/**
 * Rule 262: what waits on the owner, answered one at a time. Which card is next, where in the round it stands, and what
 * the end of it says. Pure, client-safe, no imports: scripts/test-one-by-one.mjs. The page's side is
 * components/hub/OneByOne.tsx; the link an alert about several things opens is `roundHref` in lib/inboxRules.ts.
 */

/** A waiting thing, as much of it as the order needs. `group`: lib/waitGroups.ts waitGroup(). */
export interface RoundRow {
  id: string;
  at?: number;
  group: string;
  /** rule 299: the moment it has to be answered by, when that is within a day */
  due?: number;
  /** rule 312: an AI waits for a yes or a no, and gives up at this moment (`givesUp` in snoozeRules.ts) */
  ends?: number;
  /** rule 301: the card it is a part of, which is what an alert names */
  of?: string;
  /** rule 380: something stands still until it is answered */
  holds?: boolean;
}

export interface Round {
  /** on screen now: it stays there until it is answered or put off, whatever the list does meanwhile */
  at: string | null;
  /** put off in this round, the last one last */
  later: string[];
  /** answered or put away in this round */
  settled: number;
  /** what the alert was about: these come first */
  first: string[];
  /** only this kind of thing (the Inbox's filter, or OFFERS); null = everything that waits */
  kind: string | null;
  touched: number;
}

/** a round over what finished sessions offer to do next, not over what waits */
export const OFFERS = "offers";
/** a round left for longer than this isn't taken up again: the list is what one wants to see then */
export const ROUND_MS = 30 * 60_000;
/** what was put off comes last in the next rounds too, for this long: else the oldest question opens every one of them */
export const PUT_OFF_MS = 3 * 24 * 3600_000;

export const startRound = (now: number, x: { first?: string[]; kind?: string | null } = {}): Round => ({ at: null, later: [], settled: 0, first: x.first ?? [], kind: x.kind ?? null, touched: now });

/** A round as the browser kept it, or null: another version's, too old, or at its end (the list is what comes after that). */
export function keptRound(raw: string | null, now: number): Round | null {
  try {
    const r = JSON.parse(raw ?? "null") as Partial<Round> | null;
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []);
    if (!r || typeof r.at !== "string" || typeof r.touched !== "number" || now - r.touched > ROUND_MS || r.touched > now + 60_000) return null;
    return { at: r.at, later: ids(r.later), settled: typeof r.settled === "number" ? r.settled : 0, first: ids(r.first), kind: typeof r.kind === "string" ? r.kind : null, touched: r.touched };
  } catch {
    return null;
  }
}

/**
 * What holds work up comes first: a permission prompt gives up after ten minutes, a session stands still until its
 * question is answered. So does whatever else holds something up (rule 380), before the kinds are looked at. A sign-in takes
 * a page of its own and a few minutes, so those come last all the same.
 */
const ORDER = ["approvals", "questions", "incidents", "drafts", "email", "other", "signins"];
const rank = (g: string) => (ORDER.includes(g) ? ORDER.indexOf(g) : ORDER.indexOf("other"));

const urgent = (r: RoundRow) => (r.holds && r.group !== "signins" ? 0 : 1);

/** The order of a round: what the alert named, then what gives up within minutes, then what has to be answered within a day, then what holds something up, then by kind, the one that waited longest first; what was put off before, last. */
export function roundOrder(rows: RoundRow[], first: string[], putOff: Record<string, number> = {}): string[] {
  // a run's card says in its id since when it stands still: answered once, it goes on, and what is left still belongs to that alert
  const place = (r: RoundRow) => Math.max(first.indexOf(r.id), r.of ? first.findIndex((f) => f === r.of || f.startsWith(`${r.of}:`)) : -1);
  const named = (r: RoundRow) => (place(r) >= 0 ? place(r) : first.length);
  const off = (r: RoundRow) => (place(r) >= 0 ? 0 : (putOff[r.id] ?? 0));
  return [...rows].sort((a, b) => named(a) - named(b) || (a.ends ?? Infinity) - (b.ends ?? Infinity) || (a.due ?? Infinity) - (b.due ?? Infinity) || off(a) - off(b) || urgent(a) - urgent(b) || rank(a.group) - rank(b.group) || (a.at ?? 0) - (b.at ?? 0) || (a.id < b.id ? -1 : 1)).map((r) => r.id);
}

/** The card to show: the one on screen, else the first that isn't put off. `after`: the one that would follow it. */
export function nextUp(rows: RoundRow[], r: Round, putOff: Record<string, number> = {}): { now: string | null; after: string | null } {
  const left = roundOrder(rows, r.first, putOff).filter((id) => id !== r.at && !r.later.includes(id));
  return r.at !== null ? { now: r.at, after: left[0] ?? null } : { now: left[0] ?? null, after: left[1] ?? null };
}

/** "3 of 9". What was answered elsewhere just makes the round shorter. */
export function placeIn(rows: RoundRow[], r: Round): { n: number; of: number } {
  const gone = r.at !== null && !rows.some((x) => x.id === r.at) ? 1 : 0;
  const of = Math.max(1, r.settled + rows.length + gone);
  return { n: Math.min(of, r.settled + r.later.filter((id) => id !== r.at && rows.some((x) => x.id === id)).length + 1), of };
}

export const settled = (r: Round, now: number): Round => ({ ...r, at: null, settled: r.settled + 1, touched: now });
export const passed = (r: Round, now: number): Round => ({ ...r, at: null, touched: now });
export const putOff = (r: Round, id: string, now: number): Round => ({ ...r, at: null, later: [...r.later.filter((x) => x !== id), id], touched: now });
/** Back to the one put off last; it is the one on screen again. */
export function goBack(r: Round, rows: RoundRow[], now: number): Round {
  const last = [...r.later].reverse().find((id) => rows.some((x) => x.id === id));
  return last ? { ...r, at: last, later: r.later.filter((x) => x !== last), touched: now } : r;
}

/** Ids put off, without the ones too old to matter. */
export const keepPutOff = (m: unknown, now: number): Record<string, number> =>
  Object.fromEntries(Object.entries(m && typeof m === "object" ? (m as Record<string, unknown>) : {}).filter((e): e is [string, number] => typeof e[1] === "number" && now - e[1] < PUT_OFF_MS && e[1] <= now + 60_000).slice(-200));

const some = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
/** What the end of a round says. `later`: put off and still waiting; `others`: of a kind this round leaves out; `offers`: next steps on offer. */
export function endSays(x: { settled: number; later: number; others: number; offers: number; kind: string | null }): { title: string; line: string } {
  const offersRound = x.kind === OFFERS;
  const title = x.settled ? `That's all: ${x.settled} settled` : x.later ? "That was the last one" : offersRound ? "No more offers" : "Nothing waits on you";
  const rest = [
    x.later ? `You left ${x.later} for later.` : "",
    x.others ? (offersRound ? `${some(x.others, "thing waits", "things wait")} on you.` : `${some(x.others, "other thing waits", "other things wait")} on you.`) : "",
    x.offers && !offersRound ? `${some(x.offers, "finished session offers", "finished sessions offer")} a next step.` : "",
  ].filter(Boolean);
  return { title, line: rest.join(" ") || "New questions show here as they come." };
}
