/**
 * Is the job list damaged for good, not caught mid-write? Pure, tested: scripts/test-job-list.mjs.
 * `stamps` = the file's modified time after each failed read (-1 when it couldn't be read). Damaged = every read saw
 * the same time, and that time is over a minute old: a write in progress changes it, and replaceFile renames a whole
 * file into place, so a file that stays unreadable and untouched is broken (a stop without shutting down).
 */
export const BROKEN_QUIET_MS = 60_000;

export function brokenForGood(stamps: number[], now: number): boolean {
  if (stamps.length < 2 || stamps.some((t) => t < 0)) return false;
  if (!stamps.every((t) => t === stamps[0])) return false;
  return now - stamps[0] > BROKEN_QUIET_MS;
}
