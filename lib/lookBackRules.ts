import { counted } from "./countWords";
import { theirWords } from "./mailRules";

/**
 * Rule 145, the pure half of "Look back 12 months" (lib/lookBack.ts): which emails look like money by their sender and subject, and what is
 * said of a look back. And what of such an email the sorter gets (rule 375). Tested by scripts/test-look-back.mjs.
 */

/** the most emails read in one look back, newest first; what is left is said, and pressing again goes on with it */
export const MOST_READ = 1500;

const MONEY =
  /\b(?:receipts?|invoices?|payments?|paid|orders?|ordered|subscriptions?|subscribed|renew\w*|charged?|charges|billing|billed|bills?|statements?|purchased?|purchases|your plan|memberships?|trial|refund\w*|auto-?pay|amount due)\b|thank you for your/i;
/** an offer, not a charge… */
const ADVERT =
  /\b\d{1,3} ?% off\b|\bsale\b|\bdeals?\b|\bcoupons?\b|\boffers?\b|\blast chance\b|\bgift\b|\bpre-?order\b|\border (?:now|today|by|online|early|in time|yours)\b|\bfree trial\b|\b(?:start|try) (?:your|our|a) (?:\w+ )?trial\b|\bsave (?:up to )?[$€£]?\d/i;
/** …unless it says itself that something was or will be paid */
const SURE = /\breceipts?\b|\binvoices?\b|\bpayments?\b|\bpaid\b|\bcharged\b|\bbilled\b|\brenew(?:s|ed|al)\b|\brefund(?:s|ed)?\b|\bauto-?pay\b|\bamount due\b|\border (?:confirm\w*|number|no\b|#)|\btrial (?:is |has )?(?:end|expir|over)\w*/i;

export function looksLikeMoney(subject: string, from: string): boolean {
  const all = `${subject} ${from}`;
  return MONEY.test(all) && (SURE.test(all) || !ADVERT.test(subject));
}

const CODE = "USD|GBP|EUR|CAD|AUD|JPY|INR|NGN|BRL|CHF|SEK|NOK|DKK|NZD|ZAR|MXN|KRW|SGD|HKD";
const AMOUNT = `(?:[$£€¥₹₦₩]|\\b(?:${CODE})) ?\\d[\\d.,]*|\\b\\d[\\d.,]* ?(?:[€£]|(?:${CODE})\\b)`;
/** Does it name a sum of money? */

/**
 * Rule 375: what the sorter reads of an email about money: how it begins, and further down the places that say a total. Outlook's own preview
 * is 255 characters, and a long order names its items first: most receipts were noted without their amount. What a person writes about money
 * keeps more of its beginning (`begin`): what they want to know stands there.
 */
export function moneyText(text: string, most = 900, begin = 450): string {
  const all = theirWords(text);
  if (all.length <= most) return all;
  const places = (words: string) => [...all.matchAll(new RegExp(`\\b(?:${words})\\b[^$£€¥₹₦₩\\d]{0,40}(?:${AMOUNT})`, "gi"))].map((m) => ({ from: Math.max(begin, m.index - 30), to: m.index + m[0].length + 30 }));
  // rule 379: what was bought stands before its number of pieces ("Creator plan Dec 30 - Jan 30 Qty 1"), or after "Item:" and the like
  const items = [
    ...[...all.matchAll(/\b(?:qty|quantity)\b/gi)].map((m) => ({ from: Math.max(begin, m.index - 70), to: m.index + 12 })),
    ...[...all.matchAll(/\b(?:items?|description|product|plan|subscription|order summary):/gi)].map((m) => ({ from: Math.max(begin, m.index), to: m.index + 90 })),
  ];
  const take: { from: number; to: number }[] = [];
  let left = most - begin;
  const totals = places("total|amount|charged|paid|you paid");
  for (const p of [...totals.slice(0, 2), ...items.slice(0, 2), ...totals.slice(2), ...places("payment|price|sum|fee|due|balance|plan")]) {
    if (p.to <= begin || take.some((x) => p.from < x.to && p.to > x.from) || p.to - p.from + 3 > left) continue;
    take.push(p);
    left -= p.to - p.from + 3;
  }
  if (!take.length) return all.slice(0, most);
  return [all.slice(0, begin), ...take.sort((a, b) => a.from - b.from).map((p) => all.slice(p.from, p.to))].join(" … ");
}

export interface LookBack {
  requestedAt?: number;
  startedAt?: number;
  finishedAt?: number;
  result?: string;
  /** emails that look like money and weren't read before, and how many of them are read by now */
  found?: number;
  read?: number;
  /** how often it had to look through the mailboxes: a restart in the middle makes it begin that part again */
  looks?: number;
}

/** What the page says while it runs. */
export const lookingWords = (lb: LookBack): string =>
  !lb.startedAt ? "Starting within a minute…" : lb.found ? `Reading what looks like money: ${lb.read ?? 0} of ${counted(lb.found, "email")} so far…` : "Looking through 12 months of mail…";

/** Receipts that still wait to be read whole, and why the last try failed. */
export const amountsWords = (w: { count: number; why?: string }): string =>
  `${counted(w.count, "receipt")} ${w.count === 1 ? "waits" : "wait"} to be read once more, for the amount and what ${w.count === 1 ? "it was" : "they were"} for${w.why ? `. The last try failed and is made again within half an hour: ${w.why.slice(0, 200)}` : ": that goes by itself, within a few minutes."}`;

/** What is said at its end. `left`: older ones not read; `trouble`: mailboxes it couldn't look through, or why it stopped. */
export function lookBackSays(o: { read: number; found: number; left: number; trouble: string[] }): string {
  const why = o.trouble.map((t) => ` ${t}${/[.!?]$/.test(t) ? "" : "."}`).join("");
  if (!o.found) return `${o.trouble.length ? "No emails about money were found." : "Nothing new: what your mail of the last 12 months says about money was read before."}${why}`;
  const some = o.read < o.found ? `Read ${o.read} of ${counted(o.found, "email")} that look like money.` : `Read ${counted(o.read, "email")} that ${o.read === 1 ? "looks" : "look"} like money from the last 12 months.`;
  return `${some}${o.left ? ` ${counted(o.left, "older one")} ${o.left === 1 ? "is" : "are"} left: press it again to go on.` : ""}${why}`;
}
