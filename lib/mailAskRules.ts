/**
 * Rule 367: what the email agent asks the owner about, and how long an answer holds. Of 26 questions that waited one
 * morning 16 were "unsubscribe?" about 13 senders (one of them three times), and six asked for a sender and a folder
 * the owner had said Yes to 6 or 22 times and never No. Pure; scripts/test-mail-asks.mjs.
 */
import { addressOf } from "./mailRules";

const DAY = 86_400_000;
/** "No" to unsubscribing from a sender holds this long */
export const NO_HOLDS = 180 * DAY;
/** a sender may go on for some days after it was told: ten working days in the law of several countries */
export const UNSUB_TAKES = 14 * DAY;
/** from this many Yeses for the same sender and folder it is done without asking */
export const YES_FROM = 3;
const YES_DAYS = 90 * DAY;
/** what stands beside an email that was filed because of earlier answers; also how those are found again */
export const SAID_BEFORE = "you said Yes to these before";

export interface Asked {
  id: string;
  at: number;
  account: string;
  from: string;
  action: { kind: string; folder?: string; why: string };
  /** how many emails of this sender ask the same (none = one) */
  times?: number;
}
/** a question the owner said No to; before rule 367 without what it was about */
export interface SaidNo {
  at: number;
  account: string;
  from: string;
  kind?: string;
}
/** what was done with an email, from "What it did" */
export interface WasDone {
  at: number;
  account: string;
  from: string;
  kind: string;
  folder?: string;
  detail?: string;
  how: string;
  undone?: number;
  trial?: boolean;
}

/** the same sender in the same mailbox; "" when the sender couldn't be read: those are never taken for one another */
const who = (x: { account: string; from: string }): string => {
  const a = addressOf(x.from);
  return a.includes("@") ? `${x.account}|${a}` : "";
};

/**
 * May it ask whether to unsubscribe from this sender? Not after a No, and not while an unsubscribe may still be under
 * way. `after`: it was done so many days ago and they still write, which the question then says. (Where only the
 * sender's own page could finish it, nobody here knows whether that happened, so nothing is claimed.)
 */
export function unsubAsk(x: { account: string; from: string }, noes: SaidNo[], did: WasDone[], now: number): { ask: boolean; after?: number } {
  const w = who(x);
  if (!w) return { ask: true };
  if (noes.some((n) => n.kind === "unsubscribe" && now - n.at < NO_HOLDS && who(n) === w)) return { ask: false };
  const left = did.filter((d) => d.kind.startsWith("unsubscribe") && who(d) === w);
  if (!left.length) return { ask: true };
  const last = left.reduce((a, b) => (b.at > a.at ? b : a));
  if (now - last.at < UNSUB_TAKES) return { ask: false };
  return last.kind === "unsubscribed" ? { ask: true, after: Math.round((now - last.at) / DAY) } : { ask: true };
}

/**
 * One question per sender: several emails that ask to unsubscribe from the same one become the newest of them (its
 * address to unsubscribe at is the one that still works), under the oldest one's id, so a card that is open stays true.
 */
export function onePerSender<A extends Asked>(list: A[], noes: SaidNo[], did: WasDone[], now: number): A[] {
  const by = new Map<string, A[]>();
  for (const x of list) {
    const w = x.action.kind === "unsubscribe" ? who(x) : "";
    if (w) by.set(w, [...(by.get(w) ?? []), x]);
  }
  const stays = new Map<A, A | null>();
  for (const l of by.values()) {
    const ask = unsubAsk(l[0], noes, did, now).ask;
    if (ask && l.length === 1) continue;
    const newest = l.reduce((a, b) => (b.at > a.at ? b : a));
    const first = l.reduce((a, b) => (b.at < a.at ? b : a));
    for (const x of l) stays.set(x, null);
    if (ask) stays.set(newest, { ...newest, id: first.id, at: first.at, times: l.reduce((n, x) => n + (x.times ?? 1), 0) });
  }
  return list.flatMap((x) => (stays.has(x) ? (stays.get(x) ?? []) : x));
}

/**
 * What came of a Yes to several questions at once: `done` of them, of which `left` senders were told and `links` only let
 * somebody leave on their own page, which nobody has done yet. The rest are emails that were filed or moved to Trash.
 */
export function yesSays(n: { done: number; left?: number; links?: number }, folder?: string): string {
  const left = n.left ?? 0, links = n.links ?? 0, mails = n.done - left - links;
  const many = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
  return [
    mails > 0 || !(left || links) ? `${many(mails, "email")} ${folder ? `moved to ${folder}` : "done"}.` : "",
    left ? `Unsubscribed from ${many(left, "sender")}.` : "",
    links ? `${left ? `${links} more` : many(links, "sender")} only let${links === 1 ? "s" : ""} you leave on ${links === 1 ? "its" : "their"} own page: open ${links === 1 ? "it" : "each"} under What it did.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Has the owner answered this often enough? Three Yeses in ninety days for this sender and this folder, and nothing
 * else: no No, nothing put back or moved back by hand, no email of theirs that went anywhere else at the owner's word.
 */
export function saidYesBefore(x: { account: string; from: string; folder?: string }, noes: SaidNo[], did: WasDone[], now: number): boolean {
  const w = who(x);
  if (!w || !x.folder) return false;
  const since = now - YES_DAYS;
  if (noes.some((n) => n.kind !== "unsubscribe" && n.at >= since && who(n) === w)) return false;
  const theirs = did.filter((d) => d.at >= since && ["filed", "trashed", "restored"].includes(d.kind) && who(d) === w);
  if (theirs.some((d) => d.undone || d.kind === "restored")) return false;
  // one that went by earlier answers counts as the answer it stands for, or the asking would begin again after ninety days
  const yes = theirs.filter((d) => (d.how === "owner" && !d.trial) || d.detail === SAID_BEFORE);
  return yes.length >= YES_FROM && yes.every((d) => d.kind === "filed" && d.folder === x.folder);
}
