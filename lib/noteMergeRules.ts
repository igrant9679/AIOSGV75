/**
 * Rule 319: two hands in one note. Pure, no imports; scripts/test-note-merge.mjs.
 *
 * Goals, Journal and Shared Memory each save the WHOLE note the page has, a moment after the last key. Whatever got into the note since
 * the page was opened (an agent's journal line, a goal added from a chat, a fact, a line typed in Obsidian or on the phone) was gone with
 * that. A page therefore sends what it started from too (`was`), and only what was changed on it goes into the note as it is now.
 * Where both changed the same lines, both stay: nobody is asked, nothing is lost, and whoever sees it twice takes one out.
 */
export interface Tick {
  text: string;
  done: boolean;
}
/** the longest goal; the page's box takes no more either */
export const GOAL_MAX = 2000;

/** The save whose answer never came back, when the note has it all the same: what was changed since is measured from that. */
const from = <T>(was: T, tried: readonly T[] | undefined, saved: (sent: T) => boolean): T => tried?.find(saved) ?? was;
/** …as a request brings them */
export const triedTexts = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string").slice(0, 4) : []);
const sameTicks = (a: readonly Tick[], b: readonly Tick[]): boolean => a.length === b.length && a.every((t, i) => t.text === b[i].text && t.done === b[i].done);

/**
 * The page ticks, removes and adds: just that is done to the list as it is now, so its order and what others added stay.
 * `tried`: saves the page never got an answer to.
 */
export function mergeTicks(was: readonly Tick[], mine: readonly Tick[], now: readonly Tick[], tried?: readonly (readonly Tick[])[]): Tick[] {
  if (tried?.length) return mergeTicks(from(was, tried, (sent) => sameTicks(mergeTicks(was, sent, now), now)), mine, now);
  const of = (list: readonly Tick[], text: string) => list.filter((t) => t.text === text);
  const out: (Tick | null)[] = now.map((t) => ({ text: t.text, done: t.done }));
  const added: Tick[] = [];
  for (const text of new Set([...was, ...mine].map((t) => t.text))) {
    const [w, m, n] = [of(was, text), of(mine, text), of(now, text)];
    const places = out.flatMap((t, i) => (t?.text === text ? [i] : []));
    if (m.length < w.length) {
      // which of several equal ones: those left are found again in their order, by their tick
      let k = 0;
      w.forEach((t, i) => {
        const stays = k < m.length && (t.done === m[k].done || w.length - i <= m.length - k);
        if (places[i] !== undefined) {
          if (!stays) out[places[i]] = null;
          else if (t.done !== m[k].done) out[places[i]]!.done = m[k].done;
        }
        if (stays) k++;
      });
      continue;
    }
    w.forEach((t, i) => {
      if (t.done !== m[i].done && places[i] !== undefined) out[places[i]]!.done = m[i].done;
    });
    // somebody else added the same one meanwhile: once is enough
    added.push(...m.slice(w.length + Math.max(0, n.length - w.length)));
  }
  const kept = out.filter((t): t is Tick => t !== null);
  // in the order they stand on the page
  return [...kept, ...mine.filter((t) => added.includes(t)).map((t) => ({ text: t.text, done: t.done }))];
}

/** was[from, to) became `lines` */
interface Hunk {
  from: number;
  to: number;
  lines: string[];
}
const linesOf = (text: string): string[] => text.replace(/\r\n/g, "\n").split("\n");
const plain = (lines: string[]): string => lines.join("\n");
/** What a line is known by. The blank just typed at its end is no change of it. */
const known = (line: string): string => line.trimEnd();
/** more than this many pairs of lines: first cut into pieces, at lines that stand once in both */
const MAX_PAIRS = 4_000_000;

/** The lines of `a` that stand in `b` too, as pairs of places, in order. */
function pairsOf(a: string[], b: string[]): [number, number][] {
  const out: [number, number][] = [];
  const walk = (a0: number, a1: number, b0: number, b1: number): void => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    let z = 0;
    while (z < a1 - a0 && z < b1 - b0 && a[a1 - 1 - z] === b[b1 - 1 - z]) z++;
    const [ae, be] = [a1 - z, b1 - z];
    if (a0 < ae && b0 < be) {
      if ((ae - a0) * (be - b0) <= MAX_PAIRS) common(a0, ae, b0, be);
      else {
        const marks = once(a0, ae, b0, be);
        let [x, y] = [a0, b0];
        for (const [i, j] of marks) {
          walk(x, i, y, j);
          out.push([i, j]);
          [x, y] = [i + 1, j + 1];
        }
        if (marks.length) walk(x, ae, y, be);
      }
    }
    for (let k = 0; k < z; k++) out.push([ae + k, be + k]);
  };
  /** the longest common run of lines, the usual way */
  const common = (a0: number, a1: number, b0: number, b1: number): void => {
    const width = b1 - b0 + 1;
    const same = new Uint32Array((a1 - a0 + 1) * width);
    for (let i = a1 - a0 - 1; i >= 0; i--) for (let j = b1 - b0 - 1; j >= 0; j--) same[i * width + j] = a[a0 + i] === b[b0 + j] ? same[(i + 1) * width + j + 1] + 1 : Math.max(same[(i + 1) * width + j], same[i * width + j + 1]);
    let [i, j] = [0, 0];
    while (i < a1 - a0 && j < b1 - b0) {
      if (a[a0 + i] === b[b0 + j]) out.push([a0 + i++, b0 + j++]);
      else if (same[i * width + j + 1] >= same[(i + 1) * width + j]) j++;
      else i++;
    }
  };
  /** lines that stand once in both, as many of them as are in the same order */
  const once = (a0: number, a1: number, b0: number, b1: number): [number, number][] => {
    const places = (list: string[], from: number, to: number) => {
      const at = new Map<string, number>();
      for (let i = from; i < to; i++) at.set(list[i], at.has(list[i]) ? -1 : i);
      return at;
    };
    const [inA, inB] = [places(a, a0, a1), places(b, b0, b1)];
    const both = [...inA].flatMap(([line, i]): [number, number][] => (i >= 0 && (inB.get(line) ?? -1) >= 0 ? [[i, inB.get(line)!]] : []));
    const ends: number[] = []; // the pair a run of this length ends with, the earliest one
    const before: number[] = [];
    both.forEach(([, j], k) => {
      let [lo, hi] = [0, ends.length];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (both[ends[mid]][1] < j) lo = mid + 1;
        else hi = mid;
      }
      before[k] = lo ? ends[lo - 1] : -1;
      ends[lo] = k;
    });
    const run: [number, number][] = [];
    for (let k = ends.length ? ends[ends.length - 1] : -1; k >= 0; k = before[k]) run.unshift(both[k]);
    return run;
  };
  walk(0, a.length, 0, b.length);
  return out;
}

function hunksOf(was: string[], next: string[], pairs: [number, number][]): Hunk[] {
  const out: Hunk[] = [];
  let [i, j] = [0, 0];
  for (const [a, b] of [...pairs, [was.length, next.length]]) {
    if (a > i || b > j) out.push({ from: i, to: a, lines: next.slice(j, b) });
    [i, j] = [a + 1, b + 1];
  }
  return out;
}

/** two changes that touch the same lines; one that only puts lines in between touches those around it, not the ones before or after */
const touch = (a: Hunk, b: { from: number; to: number }): boolean => (a.from < b.to && a.to > b.from) || (a.from === a.to && b.from === b.to && a.from === b.from);
const applied = (was: string[], hunks: Hunk[], from: number, to: number): string[] => {
  const out: string[] = [];
  let at = from;
  for (const h of hunks) {
    out.push(...was.slice(at, h.from), ...h.lines);
    at = h.to;
  }
  return [...out, ...was.slice(at, to)];
};
const blank = (lines: string[]): boolean => lines.every((l) => !l.trim());
const starts = (long: string[], short: string[]): boolean => short.length <= long.length && short.every((l, i) => known(l) === known(long[i]));
/** …also in the middle of its last line: the same words, typed on */
const goesOn = (long: string[], short: string[]): boolean => {
  const last = short.length - 1;
  return last >= 0 && last < long.length && starts(long, short.slice(0, last)) && long[last].startsWith(known(short[last]));
};
/** a note's lines, and the empty ones at its end */
const ended = (lines: string[]): { body: string[]; tail: string[] } => {
  let z = lines.length;
  while (z > 0 && !lines[z - 1].trim()) z--;
  return { body: lines.slice(0, z), tail: lines.slice(z) };
};

/**
 * `mine` was made from `was`; the note says `now` by this time. What was changed on either side, in one text.
 * `tried`: texts the page sent and never got an answer to; one that is in the note already isn't put into it again.
 */
export function mergeText(was: string, mine: string, now: string, tried?: readonly string[]): string {
  if (tried?.length) return mergeText(from(was, tried, (sent) => plain(linesOf(mergeText(was, sent, now))) === plain(linesOf(now))), mine, now);
  const [whole, ofMine, ofNow] = [linesOf(was), linesOf(mine), linesOf(now)];
  if (plain(ofNow) === plain(whole) || plain(ofNow) === plain(ofMine)) return mine;
  if (plain(ofMine) === plain(whole)) return now;
  const [{ body: w, tail: wEnd }, { body: m, tail: mEnd }, { body: n, tail: nEnd }] = [ended(whole), ended(ofMine), ended(ofNow)];
  // an empty page somebody else began to write on as well: what is typed here stays on top, where it is being typed
  if (!w.length) return !m.length || starts(n, m) ? now : !n.length || goesOn(m, n) ? mine : plain([...m, ...mEnd, "", ...n.slice(n.findIndex((l) => l.trim())), ...nEnd]);
  const pairs = pairsOf(w.map(known), m.map(known));
  const [ours, theirs] = [hunksOf(w, m, pairs), hunksOf(w, n, pairsOf(w.map(known), n.map(known)))];
  // a line nobody changed stays as the page has it, with the blank that was just typed at its end
  const base = [...w];
  for (const [i, j] of pairs) base[i] = m[j];
  const out: string[] = [];
  let at = 0;
  let last = "" as "mine" | "theirs" | "";
  const put = (lines: string[], who: "mine" | "theirs", before: string | undefined, atEnd: boolean) => {
    if (!lines.length) return;
    if (who === "theirs") {
      // theirs began a new paragraph: it still does after a line that was typed here
      if (last === "mine" && before !== undefined && !before.trim() && lines[0].trim() && out.length && out[out.length - 1].trim()) out.push("");
      // the empty lines somebody made at the end to write on stay above it, with one between
      if (atEnd && mEnd.length > 1) for (let k = lines.findIndex((l) => l.trim()); k <= mEnd.length; k++) out.push("");
    }
    out.push(...lines);
    last = who;
  };
  /** the line that stands before a change in the note as it is now */
  const beforeTheirs = (h: Hunk): string | undefined => {
    let line = h.from - 1;
    for (const t of theirs) if (t !== h && t.to <= h.from) line += t.lines.length - (t.to - t.from);
    return n[line];
  };
  while (ours.length || theirs.length) {
    const first = !theirs.length || (ours.length && (ours[0].from < theirs[0].from || (ours[0].from === theirs[0].from && ours[0].to <= theirs[0].to && !(theirs[0].from === theirs[0].to && ours[0].to > ours[0].from)))) ? ours[0] : theirs[0];
    const span = { from: first.from, to: first.to };
    const a: Hunk[] = [];
    const b: Hunk[] = [];
    for (let grew = true; grew; ) {
      grew = false;
      for (const [list, into] of [[ours, a], [theirs, b]] as const)
        while (list.length && (list[0] === first || touch(list[0], span))) {
          const h = list.shift()!;
          into.push(h);
          span.from = Math.min(span.from, h.from);
          span.to = Math.max(span.to, h.to);
          grew = true;
        }
    }
    if (span.from > at) {
      out.push(...base.slice(at, span.from));
      last = "";
    }
    at = Math.max(at, span.to);
    const before = b.length ? beforeTheirs(b[0]) : undefined;
    const atEnd = b.length > 0 && b.every((h) => h.from === w.length);
    const [x, y] = [applied(base, a, span.from, span.to), applied(base, b, span.from, span.to)];
    if (!b.length) put(x, "mine", undefined, false);
    else if (!a.length) put(y, "theirs", before, atEnd);
    // the same change twice, one that goes on from the other, or a line one side only took out: once is enough
    else if (blank(x)) put(y, "theirs", before, atEnd);
    else if (blank(y) || goesOn(x, y)) put(x, "mine", undefined, false);
    else if (starts(y, x)) {
      put(x, "mine", undefined, false);
      put(y.slice(x.length), "theirs", undefined, atEnd);
    } else if (goesOn(y, x) && !blank(w.slice(span.from, span.to))) put(y, "theirs", before, atEnd);
    else {
      put(x, "mine", undefined, false);
      put(y, "theirs", before, atEnd);
    }
  }
  if (at < w.length) {
    out.push(...base.slice(at));
    last = "";
  }
  return plain([...out, ...(last === "theirs" || plain(mEnd) === plain(wEnd) ? nEnd : mEnd)]);
}

/** Where the caret belongs once the text around it was put together with what others wrote. */
export function caretIn(before: string, after: string, caret: number): number {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  // on an empty line at the very end, and theirs begins right there: the next word belongs below it, not into it
  if (caret === before.length && p === caret && (!caret || before[caret - 1] === "\n") && caret < after.length && after[caret] !== "\n") return after.length;
  if (caret <= p) return caret;
  let z = 0;
  while (z < before.length - p && z < after.length - p && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
  return before.length - caret <= z ? after.length - (before.length - caret) : Math.min(caret, after.length);
}
