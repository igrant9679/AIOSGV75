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
  whenFree?: boolean;
  mode?: string;
}

/** Is `x` at work in, or meant for, the conversation `key` itself? What makes a branch of it only reads it. */
export const inTalk = (x: InLine, key: string | undefined): boolean => Boolean(key) && (x.resultKey === key || x.liveKey === key || (x.key === key && !x.forkAsked));

/** Does `x`, which isn't settled, go before `j`? Messages to one conversation go in order; a branch lets only a turn at work end first. */
export function goesBefore(x: InLine, j: InLine): boolean {
  if (x.id === j.id || !inTalk(x, j.key)) return false;
  return x.status === "running" || (!j.forkAsked && x.createdAt < j.createdAt);
}

/** What a look at the line found: whose turn was judged, and what holds up those that must wait. */
export interface Look {
  seen: Set<string>;
  why: Map<string, string>;
}

/**
 * May this queued message start now? One that waits its turn: only when the look was at IT and found nothing (one that came in while
 * the look was going on, or a look that failed, says nothing about it: it was started in the middle of a turn, 2026-12-31), and only
 * when nothing goes before it in the list as it is now. `jobs`: this machine's.
 */
export function mayStart(x: InLine, jobs: InLine[], look: Look): boolean {
  if (!x.whenFree || x.mode !== "reply") return true;
  return look.seen.has(x.id) && !look.why.has(x.id) && !jobs.some((y) => (y.status === "queued" || y.status === "running") && goesBefore(y, x));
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

/** What a message that waits for a window says; `standsStill` reads it back, also from a list made a moment ago. */
export const windowWait = (status: string): string => `the session to close (it is ${status === "idle" ? "open" : status} now)`;
const WINDOW_WAIT = /^the session to close \(it is (open|waiting) now\)$/;

/** A window nobody touched for this long isn't about to be closed by itself. */
export const STILL_MS = 10 * 60_000;
export interface Still {
  /** the moment it was clear that it stands still: this is also what its card is known by */
  since: number;
  why: string;
  /** the owner may close that window from here: nothing runs in it and nothing is asked in it */
  shut?: true;
}

/**
 * Rule 305: does an Autopilot run stand still because its message `j` waits for a window that takes none? Not while a turn runs in
 * that session, and not for a plan's limit: both end by themselves. `lastAt`: when something last happened in the session.
 */
export function standsStill(j: InLine & { waitReason?: string }, jobs: (InLine & { waitReason?: string })[], o: { label: string; lastAt?: number; now: number }): Still | undefined {
  // whoever stands at the head of the line knows what holds it up
  let head = j;
  for (let i = 0; i < 50; i++) {
    const next = jobs.find((x) => (x.status === "queued" || x.status === "running") && goesBefore(x, head));
    if (!next) break;
    if (next.status === "running") return undefined;
    head = next;
  }
  const at = head.status === "queued" ? WINDOW_WAIT.exec(head.waitReason ?? "")?.[1] : undefined;
  const since = Math.max(j.createdAt, o.lastAt ?? 0) + STILL_MS;
  if (!at || since > o.now) return undefined;
  const first = head.id === j.id ? "" : " An earlier message to this session goes first.";
  return at === "waiting"
    ? { since, why: `It can't go on: the session is open in a window on ${o.label}, and something is asked there. Answer it there, or close that window. Then it goes on by itself.${first}` }
    : { since, shut: true, why: `It can't go on: the session is open in a window on ${o.label} that takes no messages from Daedalus. Once that window is closed, it goes on by itself. The conversation is kept; words typed there and not sent are lost.${first}` };
}
