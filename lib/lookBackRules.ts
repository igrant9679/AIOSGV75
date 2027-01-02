import { counted } from "./countWords";

/**
 * Rule 145, the pure half of "Look back 12 months" (lib/lookBack.ts): which emails look like money by their sender and subject, and what is
 * said of a look back. Tested by scripts/test-look-back.mjs.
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

/** What is said at its end. `left`: older ones not read; `trouble`: mailboxes it couldn't look through, or why it stopped. */
export function lookBackSays(o: { read: number; found: number; left: number; trouble: string[] }): string {
  const why = o.trouble.map((t) => ` ${t}${/[.!?]$/.test(t) ? "" : "."}`).join("");
  if (!o.found) return `${o.trouble.length ? "No emails about money were found." : "Nothing new: what your mail of the last 12 months says about money was read before."}${why}`;
  const some = o.read < o.found ? `Read ${o.read} of ${counted(o.found, "email")} that look like money.` : `Read ${counted(o.read, "email")} that ${o.read === 1 ? "looks" : "look"} like money from the last 12 months.`;
  return `${some}${o.left ? ` ${counted(o.left, "older one")} ${o.left === 1 ? "is" : "are"} left: press it again to go on.` : ""}${why}`;
}
