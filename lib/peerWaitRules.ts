/**
 * Rule 265: nobody waits for a machine that doesn't answer. Pure, no imports; scripts/test-peer-wait.mjs.
 *
 * On 30 December 2026 the Board took up to 23 s and Work 4.7 s instead of 1: one machine was switched off, and every 20 s each
 * caller waited its full time for it again; another one, reached through the web front, may take 8 s for each question.
 */

/** Didn't answer: not called again for this long… */
export const BACKOFF_MS = 20_000;
/** …and then asked "are you there?" first. A machine on the same network says so in a few hundredths of a second. */
export const THERE_WAIT_MS = 700;
/** How long that small question itself runs on behind whoever asked: a busy machine that answers late is back for the next call. */
export const THERE_TIMEOUT_MS = 2_500;

/**
 * `call`: as always. `skip`: it didn't answer a moment ago. `ask`: it may be off (it didn't answer before, or its heartbeat
 * stopped): the small question first. What the owner pressed (`force`) is always really tried.
 */
export function callPlan(o: { force: boolean; quietUntil?: number; online?: boolean; now: number }): "call" | "skip" | "ask" {
  if (o.force) return "call";
  if (o.quietUntil !== undefined) return o.quietUntil > o.now ? "skip" : "ask";
  return o.online === false ? "ask" : "call";
}

/** For `ask`: how long to wait for the answer. Off by its heartbeat too: not at all, whoever calls after it came back finds it. */
export const thereWait = (o: { quietUntil?: number; online?: boolean }): number => (o.quietUntil !== undefined && o.online === false ? 0 : THERE_WAIT_MS);

/** What to show for a machine that hasn't answered within the wait: its last answer, unless that is too old to be true. */
export const lastIsGood = (at: number | undefined, now: number, keepMs: number): boolean => at !== undefined && now - at <= keepMs && at <= now + 60_000;
