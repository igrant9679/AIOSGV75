/**
 * Rule 312: the cards that float over every page while an AI asks for a yes or a no (components/hub/PermissionPrompts.tsx).
 * Four of them, one above the other, covered a phone's whole screen, whatever the owner was doing there. Which one is shown,
 * which were put aside, and when a tap counts. Pure, no imports; tested by scripts/test-prompt-cards.mjs.
 */
export interface Prompt {
  id: string;
  expiresAt: number;
  /** what was left when it was handed over, by the clock of whoever handed it over */
  leftMs?: number;
}
/**
 * When each gives up BY THIS CLOCK. `expiresAt` is a moment on the asking PC's clock, and one a minute behind had its questions
 * hidden here while they could still be answered. `at`: when the answer came.
 */
export const onThisClock = <T extends Prompt>(items: T[], at: number): T[] => items.map((p) => (typeof p.leftMs === "number" && Number.isFinite(p.leftMs) ? { ...p, expiresAt: at + p.leftMs } : p));

/** So many stand one above the other where there is room; on a phone it is one. */
export const PROMPTS_WIDE = 3;
/** A card that has just come under the finger takes no tap yet: the second half of a double tap must not say yes to it. */
export const SETTLE_MS = 700;

/** The one that runs out first in front. Whether one can still be answered is for its own machine to say: it lists only those. */
export function inTurn<T extends Prompt>(items: T[]): T[] {
  return [...items].sort((a, b) => a.expiresAt - b.expiresAt || (a.id < b.id ? -1 : 1));
}

/** The cards to show, and those put aside with "not now", until their line is pressed. */
export function standing<T extends Prompt>(items: T[], aside: readonly string[], opened: boolean): { cards: T[]; folded: T[] } {
  if (opened) return { cards: items, folded: [] };
  const away = new Set(aside);
  return { cards: items.filter((p) => !away.has(p.id)), folded: items.filter((p) => away.has(p.id)) };
}

/** "9 min" while there are minutes, then the seconds. */
export function leftSaid(expiresAt: number, now: number): string {
  const s = Math.max(0, Math.round((expiresAt - now) / 1000));
  return s >= 90 ? `${Math.round(s / 60)} min` : `${s} s`;
}

/** What the folded line says: how many, and how long the first still waits. */
export function foldedSaid(items: Prompt[], now: number): string {
  const first = inTurn(items)[0];
  if (!first) return "";
  return `${items.length === 1 ? "1 question" : `${items.length} questions`}: allow or deny? ${leftSaid(first.expiresAt, now)} left`;
}
