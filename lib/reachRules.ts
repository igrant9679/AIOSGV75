/**
 * Why another machine can't be reached, in plain words (pure; scripts/test-reach.mjs).
 *
 * "That machine can't be reached right now (Off-LAN or no LAN address known)" told the owner nothing they could
 * act on (2026-12-05: the Workbench on Area51, which was on, away from home, and had never been given the web
 * front connection because that travels over the home network only, rule 55). Three different situations hide
 * behind one network error: the machine is off; it is away and not on the web front; or the link just failed.
 */
export interface ReachFacts {
  label: string;
  /** heard from lately (vault heartbeat, LAN or the web front) */
  online: boolean;
  /** the target is connected to the web front */
  onFront: boolean;
  /** this machine is connected to the web front */
  selfOnFront: boolean;
  /** the network error as peerFetch gave it */
  reason: string;
}

const AWAY_RE = /off-lan|no lan address/i;

export function unreachableWords(f: ReachFacts): string {
  const reason = f.reason.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!f.online) return `${f.label} is switched off or not answering, so this can't be done there right now. Try again when it is on.`;
  if (AWAY_RE.test(reason)) {
    if (!f.onFront)
      return `${f.label} is on, but away from your home network and not connected to the web front, so only messages reach it (slowly, through OneDrive), not this. It gets the connection by itself the next time it is on the home network; or connect it there now: Fleet → Web front.`;
    if (!f.selfOnFront) return `${f.label} is away from your home network, and this machine isn't connected to the web front, which is the only way to reach it. Connect this machine: Fleet → Web front.`;
  }
  return `${f.label} can't be reached right now (${reason || "no answer"}). It is on, so try again in a minute.`;
}

/** How long "unknown job" from the machine that runs it is not taken as the end (rule 132). */
export const LOST_JOB_GRACE_MS = 15 * 60_000;

/**
 * The machine running a job answered "how is it going?" with an error: is that the job's end (rule 132)? A 503 is
 * "ask again" (its build is being replaced, or its job list couldn't be read that moment). A 404 "unknown job" in
 * the first minutes is a request still arriving or one that joined another; only a job unknown for 15 minutes failed.
 */
export function jobAnswerFinal(status: number | undefined, updating: boolean, ageMs: number): boolean {
  if (updating || status === 503) return false;
  if (status === 404) return ageMs > LOST_JOB_GRACE_MS;
  return true;
}
