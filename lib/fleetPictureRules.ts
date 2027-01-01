/**
 * Rule 329: where each machine stands in the picture of the fleet on the Hub: on a ring around Daedalus, the one in charge
 * at the top, the others evenly round, so that no two names lie over each other. Pure and client-safe, no imports:
 * scripts/test-fleet-picture.mjs.
 */
export interface Placed {
  x: number;
  y: number;
  /** where its name stands: beside it on the left or right, or under / over the one straight below or above the middle */
  side: "left" | "right" | "under" | "over";
}

export const WIDE = 560;
export const HIGH = 250;

/** `n` places on the ring, the first at the top, clockwise. */
export function places(n: number): Placed[] {
  const cx = WIDE / 2, cy = HIGH / 2;
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (Math.PI * 2 * i) / Math.max(1, n);
    const c = Math.cos(a), s = Math.sin(a);
    const x = Math.round(cx + c * 150), y = Math.round(cy + s * 88);
    return { x, y, side: Math.abs(c) < 0.15 ? (s < 0 ? "over" : "under") : c < 0 ? "left" : "right" };
  });
}

/** The one in charge first, then as they come. */
export const inOrder = <T extends { master: boolean }>(list: T[]): T[] => [...list.filter((m) => m.master), ...list.filter((m) => !m.master)];

/** A name that fits beside its place. */
export const shortName = (s: string, max = 15) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** "Good evening": by the clock of whoever looks. */
export const greeting = (hour: number) => (hour < 5 ? "Good night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");
