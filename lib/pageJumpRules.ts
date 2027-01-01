/**
 * "On this page" (rule 260): the parts of a long page, to jump to. Fleet is sixteen screens tall and Settings nine, and the
 * only way through was scrolling. Pure and client-safe, tested by scripts/test-page-jump.mjs; drawn by components/PageJump.tsx.
 */
export interface Part {
  id: string;
  label: string;
}

/** Fewer parts than this and the page is quicker scrolled than read about. */
export const JUMP_MIN = 6;
/** …and a page of a couple of screens needs no list beside it, however many parts it has. */
export const JUMP_SCREENS = 3;

/**
 * Is this panel a part of the page, or one column in a row of them (Work's To do, In progress, Review…)? A column stands
 * beside the others: there is nothing to jump to. On a phone the same columns stand under each other and are parts.
 */
export const isPart = (width: number, pageWidth: number): boolean => pageWidth <= 0 || width * 3 >= pageWidth;

/** A part's name in the list: the title without what is counted or named after its first dot ("Versions · 6 behind"). */
export const partLabel = (title: string): string => title.replace(/\s+/g, " ").trim().split(" · ")[0].slice(0, 48);

/**
 * Which part of the page shown a pressed link leads to, if it leads to one. A link of the app to the address the page already has changes
 * nothing in the address bar, and nobody is told: pressed a second time, a part that was closed again stayed closed (rule 349).
 */
export function partOfLink(href: string, here: string): string | null {
  try {
    const to = new URL(href, here), at = new URL(here);
    return to.origin === at.origin && to.pathname === at.pathname && to.hash.length > 1 ? decodeURIComponent(to.hash.slice(1)) : null;
  } catch {
    return null;
  }
}

/** The parts to list: named, each address once (the page scrolls to the first), or none when the page is short. */
export function partsOf(found: { id: string; title: string }[]): Part[] {
  const out: Part[] = [];
  for (const f of found) {
    const label = partLabel(f.title);
    if (!f.id || !label || out.some((p) => p.id === f.id)) continue;
    out.push({ id: f.id, label });
  }
  return out.length >= JUMP_MIN ? out : [];
}

/** Is the page long enough for a list? Once there, it stays: a page that loads a little shorter must not take it away again. */
export const longEnough = (pageHeight: number, windowHeight: number, shown: boolean): boolean => shown || (windowHeight > 0 && pageHeight >= JUMP_SCREENS * windowHeight);

/** Same list as before? Then nothing is drawn again: pages change their contents every few seconds. */
export const sameParts = (a: Part[], b: Part[]): boolean => a.length === b.length && a.every((p, i) => p.id === b[i].id && p.label === b[i].label);

/**
 * The part being read: the last one whose top has passed under the bar. At the very end of the page it is the last part,
 * which may be too short to ever reach the top. `tops` are distances from the top of the window, in the list's order.
 */
export function partAt(tops: number[], line: number, atEnd: boolean): number {
  if (!tops.length) return -1;
  if (atEnd) return tops.length - 1;
  let at = 0;
  tops.forEach((t, i) => {
    if (t <= line) at = i;
  });
  return at;
}
