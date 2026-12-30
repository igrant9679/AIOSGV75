/**
 * Rule 258: what an alert's tap opens. The Inbox with that ONE thing on top: the session's whole last message, its
 * question and the buttons; or, when it no longer waits, what became of it. Pure, no imports, client-safe:
 * scripts/test-asked.mjs. The link itself is `askHref` in lib/inboxRules.ts, the server side lib/asked.ts, the card
 * components/hub/WaitingCard.tsx.
 */

/** One entry of a session's thread (lib/sessionThread.ts), as much of it as is read here. */
export interface Bit {
  kind: string;
  ts: number;
  text?: string;
  name?: string;
}
export interface Words {
  text: string;
  at: number;
}

/** the Claude app's closing card and question card: they stand behind the message, and end nothing */
const CARD = /(?:^|__)(?:wrap_up|AskUserQuestion)$/;

/** The message a turn ended with, whole: every piece of it after the last tool that did something. */
export function endedWith(bits: Bit[]): Words | null {
  let i = bits.length - 1;
  while (i >= 0 && (bits[i].kind === "tool" || bits[i].kind === "note")) i--;
  if (i < 0 || bits[i].kind !== "assistant") return null;
  const at = bits[i].ts;
  const parts: string[] = [];
  for (; i >= 0; i--) {
    const b = bits[i];
    if (b.kind === "assistant") {
      if (b.text?.trim()) parts.unshift(b.text.trim());
    } else if (b.kind !== "note" && !(b.kind === "tool" && CARD.test(b.name ?? ""))) break;
  }
  return parts.length ? { text: parts.join("\n\n"), at } : null;
}

/** the report of a turn is written a moment after its last words */
const SLACK_MS = 2_000;

/**
 * A question and what followed it, from the session's own thread: that is where an answer shows whoever gave it, and
 * wherever (this app, another device, the session's own window).
 */
export function sinceAsked(bits: Bit[], askedAt: number): { said: Words | null; answer: Words | null; after: Words | null; wentOn: boolean } {
  const k = bits.findIndex((b) => b.kind === "user" && b.ts > askedAt && !!b.text?.trim());
  const before = k < 0 ? bits : bits.slice(0, k);
  const said = endedWith(before.filter((b) => !b.ts || b.ts <= askedAt + SLACK_MS));
  if (k < 0) return { said, answer: null, after: null, wentOn: bits.some((b) => b.ts > askedAt + 5_000 && (b.kind === "assistant" || b.kind === "tool")) };
  // up to the next thing written to it: that is a new matter
  const rest = bits.slice(k + 1);
  const next = rest.findIndex((b) => b.kind === "user" && !!b.text?.trim());
  return { said, answer: { text: bits[k].text!.trim(), at: bits[k].ts }, after: endedWith(next < 0 ? rest : rest.slice(0, next)), wentOn: true };
}

export interface AskEvent {
  id: string;
  kind: string;
  ts: number;
}
export type AskedState =
  /** it waits: this question, or a newer one of the same session */
  | "waiting"
  /** a finished session's offer of a next step: it never waited, and nobody took it up yet (rule 262) */
  | "offered"
  | "answered"
  /** put away with Dismiss */
  | "dismissed"
  /** its window was closed, or it went on by itself, or the question is too old */
  | "closed"
  | "wentOn"
  | "old"
  /** nothing is known of it here (any more) */
  | "unknown";

/**
 * Where a question stands. `events`: that session's own reports, any order. `lasts`: how long one like it stands
 * unanswered. `answeredAt`: when the owner wrote to the session after a moment, or null.
 */
export function standsAt(x: {
  id: string;
  events: AskEvent[];
  dismissed: (id: string) => boolean;
  lasts: (e: AskEvent) => number;
  answeredAt: (since: number) => number | null;
  wentOn: (since: number) => boolean;
  now: number;
}): { state: AskedState; event: AskEvent | null; newer: boolean; busy: boolean } {
  const es = [...x.events].sort((a, b) => a.ts - b.ts);
  const asked = es.find((e) => e.id === x.id) ?? null;
  const last = es[es.length - 1];
  if (last?.kind === "waiting" && !x.dismissed(last.id) && x.now - last.ts < x.lasts(last) && x.answeredAt(last.ts) === null && !x.wentOn(last.ts)) return { state: "waiting", event: last, newer: last.id !== x.id, busy: false };
  const e = asked ?? (last?.kind === "waiting" ? last : null);
  if (!e) return { state: "unknown", event: null, newer: false, busy: false };
  const at = x.answeredAt(e.ts);
  const over = (since: number) => es.some((o) => o.ts > since);
  if (at !== null) return { state: "answered", event: e, newer: false, busy: !over(at) && x.now - at < 12 * 3600_000 };
  if (x.dismissed(e.id)) return { state: "dismissed", event: e, newer: false, busy: false };
  const later = es.filter((o) => o.ts > e.ts);
  if (later.length && later[later.length - 1].kind === "ended") return { state: "closed", event: e, newer: false, busy: false };
  if (later.length || x.wentOn(e.ts)) return { state: "wentOn", event: e, newer: false, busy: !later.length };
  return { state: "old", event: e, newer: false, busy: false };
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** What a question that no longer waits says on its card. `ago`: "12m". */
export function settledSay(v: { state: AskedState; answer?: Words | null; after?: Words | null; busy?: boolean }, ago: (ts: number) => string): { title: string; line: string } {
  if (v.state === "answered") {
    const a = v.answer ? `The answer, ${ago(v.answer.at)} ago: “${short(v.answer.text.replace(/\s+/g, " "), 200)}”.` : "It has its answer.";
    return { title: "This one is answered", line: `${a}${v.busy ? " The session is working on it now." : v.after ? " What it said then:" : ""}` };
  }
  if (v.state === "dismissed") return { title: "You put this one away", line: "Dismiss was pressed on it. The session still stands where it asked: write to it if you want it to go on." };
  if (v.state === "closed") return { title: "Its window was closed", line: "Nobody waits for an answer there now. Write to it and it carries on." };
  if (v.state === "wentOn") return { title: "It no longer waits", line: v.busy ? "It was answered in its own window, or went on by itself. It is working now." : "It was answered in its own window, or went on by itself." };
  if (v.state === "old") return { title: "This question is an old one", line: "It was never answered, and it left the list. Write to the session if it still matters." };
  return { title: "This one is settled", line: "It no longer waits on you. Whatever still does is below." };
}

/**
 * The end of a long message: what a question is about stands just before it. Cut between paragraphs, never inside a
 * block of code; `cut` = there is more above.
 */
export function endOf(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  const parts = text.split(/\n{2,}/);
  let from = parts.length - 1;
  let n = parts[from].length;
  while (from > 0 && n + parts[from - 1].length + 2 <= max) n += parts[--from].length + 2;
  const fences = (k: number) => (parts.slice(k).join("\n\n").match(/^\s*```/gm) ?? []).length;
  while (from > 0 && fences(from) % 2 === 1) from--;
  // a numbered or bulleted point keeps the line that opens its list, so "the second one" is seen with the first
  while (from > 0 && /^\s*(?:[-*]|\d+[.)])\s/.test(parts[from])) from--;
  return from === 0 ? { text, cut: false } : { text: parts.slice(from).join("\n\n"), cut: true };
}

const flat = (s: string) => s.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
/** Does the message say more than the question already on the card? */
export const saysMore = (message: string, question: string | undefined): boolean => flat(message).length > flat(question ?? "").length + 20;
/** Its last words are the question: said once is enough. */
export const endsAsking = (message: string, question: string | undefined): boolean => Boolean(question && flat(question)) && flat(message).endsWith(flat(question!));
