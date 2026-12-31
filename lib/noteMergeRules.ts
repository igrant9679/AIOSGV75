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

/** The page ticks, removes and adds: just that is done to the list as it is now, so its order and what others added stay. */
export function mergeTicks(was: readonly Tick[], mine: readonly Tick[], now: readonly Tick[]): Tick[] {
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
        if (stays) k++;
        else if (places[i] !== undefined) out[places[i]] = null;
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
/** more than this many pairs of lines: the changed stretch counts as one change */
const MAX_PAIRS = 4_000_000;

function hunksOf(was: string[], next: string[]): Hunk[] {
  let a = 0;
  while (a < was.length && a < next.length && was[a] === next[a]) a++;
  let z = 0;
  while (z < was.length - a && z < next.length - a && was[was.length - 1 - z] === next[next.length - 1 - z]) z++;
  const [w, n] = [was.slice(a, was.length - z), next.slice(a, next.length - z)];
  if (!w.length && !n.length) return [];
  if (!w.length || !n.length || w.length * n.length > MAX_PAIRS) return [{ from: a, to: a + w.length, lines: n }];
  // how many lines are the same from here on: the longest common run of lines, the usual way
  const width = n.length + 1;
  const same = new Uint32Array((w.length + 1) * width);
  for (let i = w.length - 1; i >= 0; i--) for (let j = n.length - 1; j >= 0; j--) same[i * width + j] = w[i] === n[j] ? same[(i + 1) * width + j + 1] + 1 : Math.max(same[(i + 1) * width + j], same[i * width + j + 1]);
  const out: Hunk[] = [];
  let open: Hunk | null = null;
  let [i, j] = [0, 0];
  while (i < w.length || j < n.length) {
    if (i < w.length && j < n.length && w[i] === n[j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) out.push((open = { from: a + i, to: a + i, lines: [] }));
    if (j < n.length && (i >= w.length || same[i * width + j + 1] >= same[(i + 1) * width + j])) open.lines.push(n[j++]);
    else {
      i++;
      open.to = a + i;
    }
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
const starts = (long: string[], short: string[]): boolean => short.every((l, i) => l === long[i]);

/** `mine` was made from `was`; the note says `now` by this time. What was changed on either side, in one text. */
export function mergeText(was: string, mine: string, now: string): string {
  const [w, m, n] = [linesOf(was), linesOf(mine), linesOf(now)];
  const plain = (lines: string[]) => lines.join("\n");
  if (plain(n) === plain(w) || plain(n) === plain(m)) return mine;
  if (plain(m) === plain(w)) return now;
  // an empty page somebody else began to write on as well: what is typed here stays on top, where it is being typed
  if (blank(w)) return blank(m) ? now : blank(n) ? mine : `${plain(m).replace(/\s+$/, "")}\n\n${plain(n).replace(/^\s+/, "")}`;
  const [ours, theirs] = [hunksOf(w, m), hunksOf(w, n)];
  const out: string[] = [];
  let at = 0;
  let mineLast = false;
  const put = (lines: string[], theirOwn: boolean, before: string | undefined) => {
    if (!lines.length) return;
    // theirs began a new paragraph: it still does after a line that was typed here
    if (theirOwn && mineLast && before !== undefined && !before.trim() && lines[0].trim() && out.length && out[out.length - 1].trim()) out.push("");
    out.push(...lines);
    mineLast = !theirOwn;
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
      out.push(...w.slice(at, span.from));
      mineLast = false;
    }
    at = Math.max(at, span.to);
    const before = b.length ? beforeTheirs(b[0]) : undefined;
    if (!b.length) put(applied(w, a, span.from, span.to), false, undefined);
    else if (!a.length) put(applied(w, b, span.from, span.to), true, before);
    else {
      const [x, y] = [applied(w, a, span.from, span.to), applied(w, b, span.from, span.to)];
      // the same change twice, one that goes on from the other, or a line one side only took out: once is enough
      if (blank(x) || (y.length > x.length && starts(y, x))) put(y, true, before);
      else if (blank(y) || starts(x, y)) put(x, false, undefined);
      else {
        put(x, false, undefined);
        put(y, true, before);
      }
    }
  }
  out.push(...w.slice(at));
  return plain(out);
}

/** Where the caret belongs once the text around it was put together with what others wrote. */
export function caretIn(before: string, after: string, caret: number): number {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  if (caret <= p) return caret;
  let z = 0;
  while (z < before.length - p && z < after.length - p && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
  return before.length - caret <= z ? after.length - (before.length - caret) : Math.min(caret, after.length);
}
