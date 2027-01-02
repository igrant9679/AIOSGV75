/**
 * Words for a session that is at work (rule 293). Pure, no imports: scripts/test-mid-turn.mjs.
 *
 * Claude Code reads what is typed while it works between two of its steps, and writes it into the session's record as an
 * attachment ("queued_command"), not as a message of its own. Until 30 Dec 2026 Daedalus knew neither: an answer waited for the
 * end of a turn that could take hours, and what the owner had typed into a working session was in no thread, search or note
 * (389 messages on one machine).
 */

/** The first Claude Code this was tried with. 2.1.332 keeps the words until the turn is over, whatever it is told. */
export const MID_TURN_SINCE = "2.1.358";

const parts = (v: string | undefined | null): number[] | null => {
  const m = /^\s*(\d{1,4})\.(\d{1,4})\.(\d{1,6})/.exec(v ?? "");
  return m ? m.slice(1).map(Number) : null;
};
/** Can a session on this version read words while it works? */
export function takesMidTurn(version: string | undefined | null): boolean {
  const v = parts(version);
  const need = parts(MID_TURN_SINCE)!;
  if (!v) return false;
  for (let i = 0; i < 3; i++) if (v[i] !== need[i]) return v[i] > need[i];
  return true;
}

/**
 * Rule 373: do the owner's words reach this session only when its turn is over? Judged between two turns, by the marks its panel
 * leaves when it asks (ms, 0 = never): `steps` from a Claude Code that reads while it works, `listen` from an open window.
 * `turn`: when its last turn began (0: it had none yet, so nothing is known against it). `fresh`: how old a mark of now may be.
 */
export function readsLate(o: { claude: boolean; steps: number; listen: number; turn: number; now: number; fresh: number }): boolean {
  if (!o.claude) return true; // no other program takes words while it works
  if (o.now - o.steps < o.fresh) return false;
  if (o.now - o.listen < o.fresh) return true; // its window is open, with a panel or a Claude Code that can't
  return o.turn > 0 && o.steps < o.turn; // unattended: its whole last turn left no mark
}
/** What the owner hears when their words have to wait. `worked`: how long that turn has been going; `old`: a window opened anew could read them. */
export const laterSay = (what: string, worked: string, old: boolean): string =>
  `Kept. It gets ${what} when this turn is over${worked ? `; it has been at it for ${worked}` : ""}.${old ? ` Opened anew after that (Claude Code ${MID_TURN_SINCE} or newer), this session reads what you write while it works.` : ""}`;

/** Only a line with this in it can hold such words. */
export const QUEUED_MARK = '"queued_command"';

export interface QueuedLine {
  type?: string;
  timestamp?: string;
  attachment?: { type?: string; prompt?: unknown; commandMode?: string; isMeta?: boolean; origin?: { kind?: string; asUser?: boolean } };
}
/**
 * What a person said to the session while it worked, as a message's content (text, or blocks with pictures), or null: a
 * background task's notice and another session's message are not a person's words. `byHand` leaves out what Daedalus handed over.
 */
export function queuedWords(o: QueuedLine, byHand = false): string | unknown[] | null {
  const a = o.attachment;
  if (o.type !== "attachment" || a?.type !== "queued_command" || a.isMeta || (a.commandMode ?? "prompt") !== "prompt") return null;
  const from = a.origin?.kind ?? "human";
  if (from !== "human" && (byHand || from !== "plugin" || a.origin?.asUser !== true)) return null;
  return typeof a.prompt === "string" ? (a.prompt.trim() ? a.prompt : null) : Array.isArray(a.prompt) && a.prompt.length ? a.prompt : null;
}

/** A line of a session's record in which such words are a message like any other; null when it has none. */
export function asMessage(o: QueuedLine): { type: "user"; timestamp?: string; message: { content: string | unknown[] } } | null {
  const c = queuedWords(o);
  return c === null ? null : { type: "user", timestamp: o.timestamp, message: { content: c } };
}

export const ENTERED_ID = /^(?:[a-f0-9]{12}|ap-[\w-]{1,60})$/;
/** The ids a window says its session has read ("a,b"). */
export const enteredIds = (v: string | null | undefined): string[] => [...new Set((v ?? "").split(",").filter((x) => ENTERED_ID.test(x)))].slice(0, 20);

/** What the reply says of itself once it was handed over. It begins as every reply to an open session does (lib/liveReplyRules.ts). */
const SENT = "Sent into the open session, as if you had typed it there.";
export const STEP_SENT = `${SENT} It is at work and reads this at its next step; what comes of it is in this thread.`;
export const stepRead = (clock: string): string => `${SENT} It read this at ${clock}, while it worked.`;
export const STEP_LATER = `${SENT} This session can't take words while it works (that needs Claude Code ${MID_TURN_SINCE} or newer, opened since Daedalus's update of 30 December 2026), so it reads this when its turn is over.`;
