/**
 * Rule 367: what the email agent asks the owner about, and how long an answer holds. Of 26 questions that waited one
 * morning 16 were "unsubscribe?" about 13 senders (one of them three times), and six asked for a sender and a folder
 * the owner had already said Yes to. Pure; scripts/test-mail-asks.mjs.
 */
import { addressOf } from "./mailRules";

const DAY = 86_400_000;
/** "No" to unsubscribing from a sender holds this long */
export const NO_HOLDS = 180 * DAY;
/** a sender may go on for some days after it was told: ten working days in the law of several countries */
export const UNSUB_TAKES = 14 * DAY;
/** from this many Yeses for the same sender and folder it is done without asking */
export const YES_FROM = 3;
/** "Yes to all" is one answer, whatever number of emails it moved: what was answered closer together than this counts once */
const ONE_ANSWER = 60_000;
const YES_DAYS = 90 * DAY;
/** what stands beside an email that was filed because of earlier answers; also how those are found again */
export const SAID_BEFORE = "you said Yes to these before";

export interface Asked {
  id: string;
  /** since when it waits */
  at: number;
  /** the email's own date (older questions don't have it) */
  date?: number;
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
  /** the folder that was asked about, where the mailbox keeps it under another name ("Inbox/News" beside the Inbox: "News") */
  wanted?: string;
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
 * way. `date`: when this email was sent; one from before that, read late, says nothing about a sender who was told.
 * `after`: they wrote so many days after it was done, which the question then says. (Where only the sender's own page
 * could finish it, nobody here knows whether that happened, so nothing is claimed.)
 */
export function unsubAsk(x: { account: string; from: string; date?: number }, noes: SaidNo[], did: WasDone[], now: number): { ask: boolean; after?: number } {
  const w = who(x);
  if (!w) return { ask: true };
  if (noes.some((n) => n.kind === "unsubscribe" && now - n.at < NO_HOLDS && who(n) === w)) return { ask: false };
  const left = did.filter((d) => d.kind.startsWith("unsubscribe") && who(d) === w);
  if (!left.length) return { ask: true };
  const last = left.reduce((a, b) => (b.at > a.at ? b : a));
  const sent = Math.min(x.date ?? now, now);
  if (sent - last.at < UNSUB_TAKES) return { ask: false };
  return last.kind === "unsubscribed" ? { ask: true, after: Math.round((sent - last.at) / DAY) } : { ask: true };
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
  const sent = (x: A) => x.date ?? x.at; // the first reading of a mailbox asks about the newest email first
  for (const l of by.values()) {
    const newest = l.reduce((a, b) => (sent(b) > sent(a) ? b : a));
    const ask = unsubAsk({ account: newest.account, from: newest.from, date: sent(newest) }, noes, did, now).ask;
    if (ask && l.length === 1) continue;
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

/** How many answers these moments are: a minute apart or less is one press for several emails, or one sitting. */
function answers(at: number[]): number {
  const l = [...at].sort((a, b) => a - b);
  return l.filter((t, i) => i === 0 || t - l[i - 1] > ONE_ANSWER).length;
}

/**
 * Has the owner answered this often enough? Yes at three different times in ninety days for this sender and this folder,
 * and nothing else: no No, nothing put back or moved back by hand, no email of theirs that went anywhere else at the owner's word.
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
  return answers(yes.map((d) => d.at)) >= YES_FROM && yes.every((d) => d.kind === "filed" && (d.folder === x.folder || d.wanted === x.folder));
}
