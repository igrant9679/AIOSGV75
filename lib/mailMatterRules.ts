import { readsAsAlert, saysOver } from "./incidentRules";
import { addressOf, sameMail, type MailMark, type MailVerdict } from "./mailRules";
import { parseAmount } from "./spendRules";

/**
 * Rule 334: one matter, one card, and what is over takes its card away. A monitoring service writes when a website goes
 * down and again when it is back, under the same subject: that was two cards that waited for the owner, both of them
 * about something that had been solved for hours. Pure (scripts/test-mail-matter.mjs). What an email says is decided by
 * the sorter (`over` in lib/mailRules.ts); here is only which earlier one it belongs to.
 */

/** Words that say how something stands, not what it is: "[DOWN] shop" and "[UP] shop" are about the same shop. */
const STANDING = new Set(
  ("up down back again online offline reachable unreachable available unavailable working works running stopped resolved solved recovered recovery restored fixed cleared closed open opened triggered started ended ok okay " +
    "failed fails failing failure error errors critical warning alert alerts problem notice urgent success successful successfully succeeded completed passed unsuccessful " +
    "went goes is was are were has have been now still not no the a an of on in at for to your our").split(" "),
);
const REPLY = /^\s*(?:re|fw|fwd|aw|wg|sv|antw|tr)\s*(?:\[\d{1,3}\])?\s*:\s*/i;
const DATE = /\b\d{1,4}[-/.]\d{1,2}[-/.]\d{2,4}\b/g;
const TIME = /\b\d{1,2}:\d{2}(?::\d{2})?(?: ?[ap]m)?\b/gi;
const NUMBERED = /\b(incident|ticket|case|alert|issue|outage|problem|event|request)\b(?: (?:no|nr|number|id)\b)?[ .:]{0,3}#?([a-z]{0,6}-?\d{3,12})\b/i;

/** The number a service gave its incident ("incident 1059"), or "". "Garden 2 is down" and "down (500)" have none. */
export function numberOf(subject: string): string {
  const n = NUMBERED.exec(bare(subject));
  return n ? `${n[1]} ${n[2]}`.toLowerCase() : "";
}
const bare = (subject: string): string => {
  let s = subject.slice(0, 300);
  for (let i = 0; i < 6 && REPLY.test(s); i++) s = s.replace(REPLY, "");
  return s.replace(DATE, " ").replace(TIME, " ").replace(/\s+/g, " ");
};

/** What an email's subject is about, without "Re:", days and times, and how it stands. "" when nothing is left. */
export function matterOf(subject: string): string {
  const no = numberOf(subject);
  if (no) return no;
  const words = (bare(subject).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) as string[];
  const what = words.filter((w) => !STANDING.has(w));
  // one word alone ("Hello") says what it is about only when the rest said how it stands ("[DOWN] shop")
  return what.length > 1 || (what.length === 1 && words.length > 1) ? what.join(" ") : "";
}

const sender = (from: string) => ((a) => (a.includes("@") ? a : ""))(addressOf(from));
/** Two emails about one thing: the same sender, and the same matter in the subject. */
export function sameMatter(a: Pick<MailMark, "from" | "subject">, b: Pick<MailMark, "from" | "subject">): boolean {
  const who = sender(a.from), what = matterOf(a.subject);
  return !!who && !!what && who === sender(b.from) && what === matterOf(b.subject);
}

const DAY = 86_400_000;
/** how far apart two emails about one matter may lie to be one line */
export const TOGETHER = 3 * DAY;

/** A line for each matter, the newest email first; `ids` are all it stands for. What `alone` names is never put away under another. */
export function byMatter<T extends MailMark & { id: string }>(list: T[], alone: (x: T) => boolean = () => false): (T & { ids: string[]; first: number })[] {
  const out: (T & { ids: string[]; first: number })[] = [];
  for (const x of [...list].sort((a, b) => b.at - a.at)) {
    const g = alone(x) ? undefined : out.find((o) => o.first - x.at <= TOGETHER && !alone(o) && sameMatter(o, x));
    if (g) {
      g.ids.push(x.id);
      g.first = x.at;
    } else out.push({ ...x, ids: [x.id], first: x.at });
  }
  return out;
}

/** An email that says something is over: it works again, or (with `amount`) a payment went through. */
export interface OverMark extends MailMark {
  id: string;
  /** what it says, one short line */
  says: string;
  /** a receipt: what was paid. It settles what said that this same amount couldn't be paid, or had to be */
  amount?: string;
  /** rule 355: no email said so, Daedalus looked itself: the heading it is told under */
  looked?: string;
  /** the all-clear: undefined while it has still to be told, 0 when nobody needed it */
  toldAt?: number;
  /** what it was about, and since when, for the all-clear */
  was?: { subject: string; from: string; at: number };
}

const MONEY = /(?:[$£€¥₹]|\b(?:USD|GBP|EUR|CAD|AUD|CHF)) ?\d[\d.,]{0,12}|\b\d[\d.,]{0,12} ?(?:[€£]|(?:USD|GBP|EUR|CAD|AUD|CHF)\b)/g;
const PAYING = /pay|paid|charge|card|invoice|bill|subscription|plan|balance/i;
const named = (from: string) => (/^\s*"?([^"<]+?)"?\s*</.exec(from.slice(0, 300))?.[1] ?? "").trim().toLowerCase();

/** Does this email settle that earlier one? */
export function settles(o: OverMark, x: MailMark & { why?: string; says?: string }): boolean {
  if (o.at < x.at || o.at - x.at > 30 * DAY || sameMail(o, x)) return false;
  if (!o.amount) return sameMatter(o, x);
  // a receipt and the notice that the payment failed come from one company, often from two addresses of it
  const same = (sender(o.from) && sender(o.from) === sender(x.from)) || (named(o.from) && named(o.from) === named(x.from));
  const paid = parseAmount(o.amount);
  const said = `${x.subject} ${x.why ?? ""} ${x.says ?? ""}`;
  if (!same || !paid?.value || !PAYING.test(said)) return false;
  return ((said.match(MONEY) ?? []) as string[]).some((m) => ((a) => a?.value === paid.value && a.currency === paid.currency)(parseAmount(m.replace(/[.,]$/, ""))));
}

export interface Watched extends MailMark {
  id: string;
  status: string;
  why: string;
  says?: string;
  toldAt?: number;
  /** the owner took it back: it stays open until they say so */
  kept?: number;
  over?: { at: number; says: string; by: string };
  /** rule 354: its own words were asked whether it is over when it came */
  heard?: boolean;
}

/**
 * Rule 354: an all-clear comes under the alarm's own subject and repeats its words, so the sorter sometimes reads it as
 * the alarm again. What the email itself says counts then. Only for a program's message: a person who writes that a
 * problem is solved may want something all the same.
 */
export function heardOver(v: MailVerdict, m: { subject: string; snippet: string }): MailVerdict {
  if (v.over || v.cold || v.junk || v.asked || v.due || v.paid || v.kind === "security" || !(v.failed || v.kind === "notice") || !saysOver(m.subject, m.snippet, !v.failed)) return v;
  return { ...v, over: true, failed: undefined, important: undefined, why: undefined };
}

/** Rule 354: news that only stands on the list because a rule of the owner's has every one of these told, and that says itself that it is over. */
export function ownAllClear<T extends Watched>(x: T, marks: OverMark[]): OverMark | undefined {
  return x.status === "open" && !x.kept && byRule(x.why) ? marks.find((o) => !o.amount && !o.looked && sameMail(o, x)) : undefined;
}
/** The same one, listed as an alarm by a version that didn't know: told by the line it was given. Never one that was heard when it came: a person's email about a solved problem is theirs. */
export const looksOver = (x: Watched) => x.status === "open" && !x.kept && !x.heard && byRule(x.why) && !!x.says && readsAsAlert(x.subject) && saysOver("", x.says);

/** The alarm an all-clear belongs to, whatever became of it since: the newest earlier email about the matter that is no all-clear itself. */
export function alarmOf<T extends Watched>(o: OverMark, list: T[], marks: OverMark[]): T | undefined {
  return list
    .filter((x) => x.at < o.at && o.at - x.at <= 30 * DAY && !sameMail(o, x) && sameMatter(o, x) && !marks.some((m) => !m.amount && !m.looked && sameMail(m, x)))
    .sort((a, b) => b.at - a.at)[0];
}
/** Was it told before that this one is over? A service that says it twice is heard once, and so is one that says what Daedalus saw itself (rule 355), even if its email was written first. */
export const saidOver = (o: OverMark, since: number, marks: OverMark[]) => marks.some((m) => m.id !== o.id && !!m.was && m.at >= since && (!!m.looked || m.at <= o.at) && sameMatter(m, o));

/** Which open ones are over, and by which email: the first that settles each. */
export function settled<T extends Watched>(open: T[], marks: OverMark[]): { x: T; by: OverMark }[] {
  const list = [...marks].sort((a, b) => a.at - b.at);
  return open.flatMap((x) => {
    const by = x.status === "open" && !x.kept ? list.find((o) => settles(o, x)) : undefined;
    return by ? [{ x, by }] : [];
  });
}

/** "12 min", "3 h", "2 days" */
export function spanWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
}

/** Told only because a rule of the owner's says so: news, not something that waits for them. */
export const byRule = (why: string) => why.startsWith("your rule: ");
/**
 * Rule 363: what the phone says first. "Important email" stood above everything a rule of the owner's has told, also above
 * a neighbour's newsletter: that one says which rule it was, and an alert about a website says which one.
 */
export function toldTitle(list: { why: string; about?: { kind: string; host: string; piece?: true } | null }[], box: string): string {
  const named = (why: string) => {
    const w = why.slice(11).trim();
    return w.length > 50 ? `${w.slice(0, 49).trimEnd()}…` : w;
  };
  const one = list[0];
  if (list.length === 1) {
    const what = one.about && !one.about.piece ? (one.about.kind === "down" ? `${one.about.host} is reported down` : `The certificate of ${one.about.host}`) : byRule(one.why) ? `Your rule “${named(one.why)}”` : "Important email";
    return what + (box ? ` · ${box}` : "");
  }
  if (!list.every((x) => byRule(x.why))) return `${list.length} important emails`;
  return list.every((x) => x.why === one.why) ? `${list.length} emails by your rule “${named(one.why)}”` : `${list.length} emails your rules tell you about`;
}
/** such news leaves the Inbox by itself after this long (the Email page keeps it) */
export const NEWS_FOR = 2 * DAY;
