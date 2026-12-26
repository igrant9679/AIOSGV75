/**
 * Rule 228: which board to show. Building it asks every machine and takes about nine seconds, so one build is shared by
 * the Board, the Inbox, the top bar and the Claude app's panel. Pure; scripts/test-health-rules.mjs.
 */
/** served as it is */
export const BOARD_FRESH_MS = 15_000;
/** the Board: older than this waits for a new one */
export const BOARD_SHOW_MS = 60_000;
/** the Inbox: a list this old is shown at once, saying its age, while a new one is made */
export const INBOX_SHOW_MS = 30 * 60_000;

export function boardPlan(ageMs: number | null, showMs: number): "fresh" | "old" | "wait" {
  if (ageMs === null || !(ageMs >= 0) || ageMs > showMs) return "wait";
  return ageMs < BOARD_FRESH_MS ? "fresh" : "old";
}
