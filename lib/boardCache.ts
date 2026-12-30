import { buildBoard } from "./board";
import { boardPlan, BOARD_SHOW_MS } from "./boardCacheRules";
import { snoozedBoard } from "./snooze";

/**
 * One board for everyone who looks (2026-12-09, and the Inbox since rule 228). Building it takes about 9 s (it asks
 * every machine). The Claude app panel in EVERY open session asks every 15 s (claude-mods/daedalus), so on Idris-2
 * (16 GB) the server once spent much of its time building boards, several at once; and the Inbox had a cache of its own
 * of 4 s while its page asks every 10, so each look built another one and a phone waited 12 s for its first card.
 * Now: under 15 s old it is served as it is; older, but not too old for who asks, it is served at once and rebuilt once
 * behind it; older still, or after a change here, callers wait for the one build in progress. On globalThis, because
 * each route is a bundle of its own.
 */
type Board = Awaited<ReturnType<typeof buildBoard>>;
const g = globalThis as { __mcBoard?: { cache: { at: number; from: number; board: Board } | null; building: { at: number; p: Promise<Board> } | null } };
const m = (g.__mcBoard ??= { cache: null, building: null });
/** a build that takes longer than this is no longer waited for by newcomers: the alerts share it too */
const STUCK_MS = 90_000;

export function rebuildBoard(): Promise<Board> {
  if (m.building && Date.now() - m.building.at < STUCK_MS) return m.building.p;
  const at = Date.now();
  const p = buildBoard()
    .then((board) => {
      if (!m.building || m.building.at === at) m.cache = { at: Date.now(), from: at, board }; // not over a newer one's
      return board;
    })
    .finally(() => {
      if (m.building?.at === at) m.building = null;
    });
  m.building = { at, p };
  return p;
}

/** `old`: shown while a new one is made. */
export async function currentBoard(showMs = BOARD_SHOW_MS): Promise<{ board: Board; old: boolean }> {
  const plan = boardPlan(m.cache ? Date.now() - m.cache.at : null, showMs);
  if (plan === "wait" || !m.cache) return { board: await rebuildBoard(), old: false };
  if (plan === "old") void rebuildBoard().catch(() => {});
  return { board: m.cache.board, old: plan === "old" };
}

/** Right after an action: a board whose build started after it. */
export async function freshBoard(): Promise<Board> {
  const asked = Date.now();
  // the build at work began before the action, so what it says about it may be old: another one follows it
  if (m.building && asked - m.building.at < STUCK_MS) await m.building.p.catch(() => {});
  // nor from the agents' items as they were up to a minute before it: an answered card came back until then (rule 247)
  const a = globalThis as { __mcAgentWaiting?: unknown; __mcAgentGen?: number };
  a.__mcAgentWaiting = undefined;
  a.__mcAgentGen = (a.__mcAgentGen ?? 0) + 1; // nor from an answer that is still on its way (rule 265)
  return m.cache && m.cache.from >= asked ? m.cache.board : rebuildBoard();
}

/** Rule 275: a snooze changes nothing but where an item stands, so the list at hand is put right instead of made again. */
export const snoozeCached = (): void => {
  if (m.cache) m.cache.board = snoozedBoard(m.cache.board);
};

/** Something here changed what the board shows: the next look waits for a new one. */
export const dropBoard = (): void => {
  m.cache = null;
};
