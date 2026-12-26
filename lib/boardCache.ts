import { buildBoard } from "./board";
import { boardPlan, BOARD_SHOW_MS } from "./boardCacheRules";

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
const g = globalThis as { __mcBoard?: { cache: { at: number; board: Board } | null; building: Promise<Board> | null } };
const m = (g.__mcBoard ??= { cache: null, building: null });

export function rebuildBoard(): Promise<Board> {
  m.building ??= buildBoard()
    .then((board) => {
      m.cache = { at: Date.now(), board };
      return board;
    })
    .finally(() => {
      m.building = null;
    });
  return m.building;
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
  if (m.building) await m.building.catch(() => {});
  return m.cache && Date.now() - m.cache.at <= 1_000 ? m.cache.board : rebuildBoard();
}

/** Something here changed what the board shows: the next look waits for a new one. */
export const dropBoard = (): void => {
  m.cache = null;
};
