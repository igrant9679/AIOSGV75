import { netNow, personNow } from "./pageNet";

/**
 * Rule 342: what somebody is writing and hasn't sent yet: a job for the Hub, a reply to a session, an answer to a question. It is kept in
 * the browser it was written in, and nowhere else, until it is sent, cleared, or two weeks old. So a page that loads again (an update, a
 * phone that put it to sleep, a tap on another page) still has it. Notes that save themselves are lib/keptNotes.ts.
 * components/ui/useWords.ts is the hook, components/ui/WriteBox.tsx the box. scripts/test-kept-words.mjs.
 */
const PREFIX = "mc-words|";
const DAY = 86_400_000;
export const WORDS_DAYS = 14;
/** the Hub's conversation stands on the same shelf (rule 385), with answers in it: a day at the most */
const daysOf = (slot: string): number => (slot.endsWith("|talk") ? 1 : WORDS_DAYS);
/** so many texts are kept in one browser; the oldest go first */
export const WORDS_MOST = 60;

export interface Left {
  text: string;
  at: number;
}
export type Shelf = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** One network's words never turn up in another network's box (rule 320), nor one person's in another's. */
export const slotOf = (what: string, net: string | null | undefined, who: string | null): string => `${PREFIX}${who ?? ""}|${net ?? ""}|${what}`;

function left(raw: string | null): Left | null {
  try {
    const l = JSON.parse(raw ?? "null") as Left | null;
    return l && typeof l.text === "string" && l.text.trim() && Number.isFinite(l.at) ? { text: l.text, at: l.at } : null;
  } catch {
    return null;
  }
}

export function leftOn(shelf: Shelf, slot: string, now: number): Left | null {
  const l = left(shelf.getItem(slot));
  return l && now - l.at < daysOf(slot) * DAY ? l : null;
}

/** Takes away what is too old, and the oldest above `most`. */
export function tidy(shelf: Shelf, now: number, most = WORDS_MOST): void {
  const mine: { slot: string; at: number }[] = [];
  for (let i = 0; i < shelf.length; i++) {
    const slot = shelf.key(i);
    if (slot?.startsWith(PREFIX)) mine.push({ slot, at: left(shelf.getItem(slot))?.at ?? 0 });
  }
  mine.sort((a, b) => b.at - a.at);
  for (const [i, m] of mine.entries()) if (i >= most || now - m.at >= daysOf(m.slot) * DAY) shelf.removeItem(m.slot);
}

/** Nothing but spaces is nothing to keep. A full shelf gives up its oldest half once; if that isn't enough, the page alone has the words. */
export function leaveOn(shelf: Shelf, slot: string, text: string, now: number): void {
  if (!text.trim()) return shelf.removeItem(slot);
  const put = () => shelf.setItem(slot, JSON.stringify({ text, at: now } satisfies Left));
  try {
    put();
  } catch {
    tidy(shelf, now, WORDS_MOST / 2);
    try {
      put();
    } catch {
      /* as before this rule: it is there as long as the page is */
    }
  }
}

/** Beside a box's words: others somebody had left in it, which gave way to what was put there since. */
export const asideOf = (slot: string): string => `${slot}~`;

/** What a box shows once the page knows which words are its own. `has`: what is in it by then, typed early or given by a link. That stays;
 *  other words that were left there are put beside it instead of being written over. `since`: when the words that came back were left. */
export function openBox(shelf: Shelf, slot: string, has: string, now: number): { text: string; since: number | null; other: Left | null } {
  const l = leftOn(shelf, slot, now);
  const beside = () => leftOn(shelf, asideOf(slot), now);
  if (!has.trim()) return { text: l?.text ?? has, since: l?.at ?? null, other: beside() };
  if (l && l.text.trim() !== has.trim()) leaveOn(shelf, asideOf(slot), l.text, l.at);
  leaveOn(shelf, slot, has, now);
  return { text: has, since: null, other: beside() };
}

/** "just now", "5 min ago", "3 h ago", "2 days ago" */
export function leftAgo(at: number, now: number): string {
  const m = Math.max(0, Math.round((now - at) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}

/** What stays in a box once `sent` has gone: nothing, or what was written on while it was being sent (to another machine that takes seconds). */
export const afterSent = (sent: string) => (now: string): string => (now === sent ? "" : now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);

/** Does this key send? On a phone the return key only ever starts a new line (there is no Shift to hold), and while a word is being put
 *  together (Japanese, a dictation) it ends the word. Ctrl or Cmd with Enter sends everywhere. `enter`: what Enter alone does at a computer. */
export function sendsNow(k: { key: string; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; composing?: boolean }, o: { enter: "send" | "line"; touch: boolean }): boolean {
  if (k.key !== "Enter" || k.composing) return false;
  if (k.ctrlKey || k.metaKey) return true;
  return o.enter === "send" && !o.touch && !k.shiftKey;
}

/** the browser's own shelf; none when it keeps nothing (a private window of some browsers) */
function shelf(): Shelf | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
let tidied = false;

/** To be asked once the page knows its network (`pageNet()`). */
export const slotHere = (what: string): string => slotOf(what, netNow(), personNow());
export function leftHere(slot: string): Left | null {
  const s = shelf();
  return s && leftOn(s, slot, Date.now());
}
export function leaveHere(slot: string, text: string, at = Date.now()): void {
  const s = shelf();
  if (s) leaveOn(s, slot, text, at);
}
export function openHere(slot: string, has: string): ReturnType<typeof openBox> {
  const s = shelf();
  if (!s) return { text: has, since: null, other: null };
  if (!tidied) {
    tidied = true;
    tidy(s, Date.now());
  }
  return openBox(s, slot, has, Date.now());
}
/** Answered another way (by a button): what was typed for it has no use any more. */
export function forgetWords(what: string): void {
  const slot = slotHere(what);
  leaveHere(slot, "");
  leaveHere(asideOf(slot), "");
}
