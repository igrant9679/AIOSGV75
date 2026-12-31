/**
 * Rule 312: the cards that float over every page while an AI asks for a yes or a no (components/hub/PermissionPrompts.tsx).
 * Four of them, one above the other, covered a phone's whole screen, whatever the owner was doing there. Which one is shown,
 * which were put aside, and when a tap counts. Pure, no imports; tested by scripts/test-prompt-cards.mjs.
 */
export interface Prompt {
  id: string;
  expiresAt: number;
}

/** So many stand one above the other where there is room; on a phone it is one. */
export const PROMPTS_WIDE = 3;
/** A card that has just come under the finger takes no tap yet: the second half of a double tap must not say yes to it. */
export const SETTLE_MS = 700;

/** What still can be answered, the one that runs out first in front. */
export function inTurn<T extends Prompt>(items: T[], now: number): T[] {
  return items.filter((p) => p.expiresAt > now).sort((a, b) => a.expiresAt - b.expiresAt || (a.id < b.id ? -1 : 1));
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
  const first = inTurn(items, now)[0];
  if (!first) return "";
  return `${items.length === 1 ? "1 question" : `${items.length} questions`}: allow or deny? ${leftSaid(first.expiresAt, now)} left`;
}
