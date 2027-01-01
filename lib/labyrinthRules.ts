/**
 * Rule 329: the drawing on a page's header: a labyrinth, as Daedalus built one, a different one for every page and always
 * the same one for the same page. Pure and client-safe, no imports: scripts/test-labyrinth.mjs.
 */
export interface Labyrinth {
  /** each wall as an SVG path */
  walls: string[];
  /** the way in, from the outside to the middle, as one path */
  way: string;
}

/** A small generator that gives the same numbers for the same word. */
function numbers(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    h = Math.imul(h ^ (h >>> 13), 3266489917);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}
const n = (x: number) => Number(x.toFixed(1));
const at = (r: number, a: number) => `${n(Math.cos(a) * r)} ${n(Math.sin(a) * r)}`;
const TURN = Math.PI * 2;
const arc = (r: number, a: number, b: number) => `M${at(r, a)}A${n(r)} ${n(r)} 0 ${b - a > Math.PI ? 1 : 0} 1 ${at(r, b)}`;

/** Rings around 0,0 from `inner` outwards, `gap` apart, each with one door, and a wall beside each door so one has to go round. */
export function labyrinth(seed: string, rings = 7, inner = 16, gap = 12): Labyrinth {
  const next = numbers(seed);
  const walls: string[] = [];
  const doors: number[] = [];
  for (let i = 0; i < rings; i++) {
    const r = inner + i * gap;
    // each door stands well away from the one before it
    const door = i ? doors[i - 1] + TURN * (0.28 + next() * 0.44) : next() * TURN;
    doors.push(door);
    const half = (gap * 0.46) / r;
    walls.push(arc(r, door + half, door + TURN - half));
    if (i < rings - 1) {
      const side = next() < 0.5 ? -1 : 1;
      const a = door + side * (half + 0.16 + next() * 0.3);
      walls.push(`M${at(r, a)}L${at(r + gap, a)}`);
    }
  }
  // from outside through every door, round the passage between two rings
  let way = `M${at(inner + rings * gap, doors[rings - 1])}L${at(inner + (rings - 1.5) * gap, doors[rings - 1])}`;
  for (let i = rings - 2; i >= 0; i--) {
    const r = inner + (i + 0.5) * gap;
    const from = doors[i + 1], to = doors[i];
    way += `A${n(r)} ${n(r)} 0 ${from - to > Math.PI ? 1 : 0} 0 ${at(r, to)}L${at(i ? inner + (i - 0.5) * gap : 0, to)}`;
  }
  return { walls, way };
}
