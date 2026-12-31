/**
 * Rule 304: what a reply that waits its turn ("when it's free", rule 38) really waits for. Pure, no imports:
 * scripts/test-wait-line.mjs; the queue is `waitReasons` and `pump` in lib/sessionActions.ts.
 *
 * On 30 December 2026 a reply "as a new branch" waited for the session's window to be closed, and all that was sent to the
 * session after it had to let it go first: an Autopilot run stood still for four hours, and no page said that it did.
 * A branch is a copy: it is in nobody's way, and an open window isn't in its way.
 */
export interface InLine {
  id: string;
  key?: string;
  /** the conversation it goes on in: a branch gets one of its own */
  resultKey?: string;
  liveKey?: string;
  status: string;
  createdAt: number;
  forkAsked?: boolean;
}

/** Is `x` at work in, or meant for, the conversation `key` itself? What makes a branch of it only reads it. */
export const inTalk = (x: InLine, key: string | undefined): boolean => Boolean(key) && (x.resultKey === key || x.liveKey === key || (x.key === key && !x.forkAsked));

/** Does `x`, which isn't settled, go before `j`? Messages to one conversation go in order; a branch lets only a turn at work end first. */
export function goesBefore(x: InLine, j: InLine): boolean {
  if (x.id === j.id || !inTalk(x, j.key)) return false;
  return x.status === "running" || (!j.forkAsked && x.createdAt < j.createdAt);
}

/**
 * Does the session itself hold it up? `status`: "ended" when no window or run has it open. `listening`: its own window takes
 * messages (rule 59).
 */
export function sessionHolds(status: string | undefined, j: { forkAsked?: boolean }, listening: boolean): boolean {
  if (!status || status === "ended") return false;
  // the copy is better with the end of the reply that is being written; for anything else it needn't wait
  if (j.forkAsked) return status === "running";
  return !listening;
}
