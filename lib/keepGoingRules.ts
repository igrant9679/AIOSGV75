/**
 * "Yes, and keep going" (rule 250). Pure, client-safe, no imports: scripts/test-keep-going.mjs.
 *
 * Four of the owner's sessions asked 95 "Shall I …?" questions in a few weeks and practically never got a no; they
 * waited about 210 hours for those answers, most of them overnight (counted 2026-12-28). Twice the owner typed the cure:
 * "start with 1 and 2, then keep going without needing interaction from me". This is that sentence, ready to send with
 * any answer: how far the session may go by itself, and what it still stops for.
 *
 * It is always the OWNER's message, sent on their tap, in the thread for anyone to read. Daedalus answers nothing by
 * itself, and it gives no access: what the session may do is still its window's own permission mode (rule 59) or the
 * reply's access level (rule 81). The words at the start of each paragraph are how it is recognised again later.
 */

/** "pc": everything that stays on its machine. "live": it also pushes / releases, one step at a time. */
export type Going = "pc" | "live";
/** "ask" = as it always was: it asks before each next step. */
export type GoingPick = Going | "ask";
/** What the owner told a session, and when. */
export interface GoingTold {
  level: Going;
  at: number;
}

const LEAD: Record<GoingPick, string> = {
  pc: "Then keep going without me, on this PC only:",
  live: "Then keep going without me, and put it live too:",
  ask: "From now on, ask me before each next step again.",
};

const STOPS =
  "Stop and ask me first when a step costs money, reaches other people (an email, a post, a message), deletes something or can't be undone, changes a sign-in, a key or a safety setting, or is a choice only I can make. Keep to this project's own rules. When the steps we agreed on are done, stop: don't make up new work. End with a few lines on what you did and what you didn't check. If you need me before you can go on, make your very last line one plain question that says what for; if not, end with \"Nothing waits for you.\" This holds until I tell you to ask first again.";

/** What is added under the owner's answer, word for word. */
export const GOING_WORDS: Record<GoingPick, string> = {
  pc: `${LEAD.pc} take the next steps of this work one after another, and don't stop to ask before each one. Build, test, fix and commit as you go, but don't push, publish or release anything.\n\n${STOPS}`,
  live: `${LEAD.live} take the next steps of this work one after another, and don't stop to ask before each one. Build, test, fix and commit as you go, and put each step live once every check has passed: one at a time, looking at the live result before the next. If the live result isn't right, put the last good version back where that is safe, and stop.\n\n${STOPS}`,
  ask: LEAD.ask,
};

/** Is this answer a no, a wait or a stop? Then nothing is added: "Not yet, and keep going" means nothing. */
export function saysNo(answer: string): boolean {
  const t = answer.trim();
  if (t.split(/\s+/).length > 4) return false; // "No, start with the second one instead": an answer to work on
  return /^(?:no|nope|not|never|don'?t|do not|stop|wait|later|leave|skip|cancel|hold|pause|keep planning|dismiss|reject|decline)\b/i.test(t);
}

/** The owner's answer with what was picked under it. `told` = what the session was told before, if anything. */
export function withGoing(answer: string, pick: GoingPick, told?: GoingTold | null): string {
  const a = answer.trim();
  if (!a || saysNo(a) || (pick === "ask" && !told)) return a;
  return `${a}\n\n${GOING_WORDS[pick]}`;
}

/** What a one-tap answer's button reads: what it sends, in short. */
export function goingLabel(label: string, pick: GoingPick, until = false): string {
  return pick === "ask" || saysNo(label) ? label : `${label.replace(/[.!]+$/, "")}, and keep going${until ? " until I stop it" : ""}`;
}

/** The last thing one message says about it, or null when it says nothing. Only at the start of a line: a quote isn't an order. */
export function goingOf(text: string | null | undefined): GoingPick | null {
  if (!text) return null;
  let found: GoingPick | null = null;
  for (const l of text.split("\n")) {
    const t = l.trim();
    for (const k of ["pc", "live", "ask"] as const) if (t.startsWith(LEAD[k])) found = k;
  }
  return found;
}

/** What stands now, from the owner's own messages (oldest first); null when it was never told, or told to ask again. */
export function goingIn(messages: { text?: string; ts?: number }[]): GoingTold | null {
  for (let k = messages.length - 1; k >= 0; k--) {
    const g = goingOf(messages[k].text);
    if (g) return g === "ask" ? null : { level: g, at: messages[k].ts ?? 0 };
  }
  return null;
}

/** From another machine's report: only what this knows. */
export function cleanGoing(v: unknown): GoingTold | undefined {
  const g = v as Partial<GoingTold> | null | undefined;
  return g && (g.level === "pc" || g.level === "live") && typeof g.at === "number" && Number.isFinite(g.at) ? { level: g.level, at: g.at } : undefined;
}

/** Rule 276: what Autopilot adds under every message it sends starts with this (lib/autopilotRules.ts FOOT; the test compares them). */
const PILOT_FOOT = "--- Autopilot (Daedalus)";
/** …that part of a message, or "". */
export function pilotFoot(text: string | null | undefined): string {
  const at = text ? text.lastIndexOf(PILOT_FOOT) : -1;
  return at === 0 || (at > 0 && text![at - 1] === "\n") ? text!.slice(at).trim() : "";
}

/** A message as a list shows it: "Yes (and keep going, live too)" instead of the whole paragraph. */
export function shortGoing(whole: string): string {
  const foot = pilotFoot(whole);
  const text = foot ? whole.slice(0, whole.lastIndexOf(PILOT_FOOT)).trim() : whole;
  const g = goingOf(text);
  if (!g) return text;
  const at = text.indexOf(LEAD[g]);
  return `${text.slice(0, at).trim()} (${g === "ask" ? "and ask me first again" : g === "live" ? "and keep going, live too" : "and keep going on its PC"})`.trim();
}

/** The added words by themselves, as this message carried them ("" when it carried none). */
export function goingWordsOf(text: string | null | undefined): string {
  const foot = pilotFoot(text);
  if (foot) return foot;
  const g = goingOf(text);
  return g && text ? text.slice(text.indexOf(LEAD[g])).trim() : "";
}

/** Under a question from a session that was told to go on: why it stopped all the same. */
export function toldLine(told: GoingTold, ago: string): string {
  return `You told it to keep going (${told.level === "live" ? "live too" : "on its PC"}) ${ago} ago. It stopped for this.`;
}

/** What is said after sending. */
export function sentLine(answer: string, pick: GoingPick, told?: GoingTold | null): string {
  if (saysNo(answer) || (pick === "ask" && !told)) return `Sent "${answer}". The session carries on with your answer.`;
  if (pick === "ask") return `Sent "${answer}". It asks you before each next step again.`;
  return `Sent "${answer}", and to keep going. It stops when the agreed steps are done, or for something that needs you.`;
}
