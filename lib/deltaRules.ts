/**
 * Rule 266: a page that looks again gets what changed since its last look. Pure, no imports; scripts/test-delta.mjs.
 *
 * GET /api/hub is a megabyte (every session of every machine). Fleet asks for it every 15 seconds while it is open, Workbench
 * every 20, Projects and Sessions every 30, Manager every 5; on 30 December 2026 not one of its 1,282 sessions had changed in
 * half a minute.
 *
 * The server gives every answer a number (`rev`, "<this start>.<n>") and remembers at which number each entry last changed. The
 * page sends the number it has (`?since=`) and gets the entries changed after it and the ids that are gone. Anything it can't
 * vouch for (another machine, a restart, a number too old) gets the whole answer, as a page that sends none always does.
 */
export interface DeltaState {
  /** this start of the server: numbers of another one mean nothing here */
  id: string;
  n: number;
  /** older numbers than this can't be answered: what was gone by then has been forgotten */
  floor: number;
  lists: Record<string, { last: Map<string, { sig: string; n: number }>; gone: Map<string, number> }>;
}
export const newDelta = (id: string): DeltaState => ({ id, n: 0, floor: 0, lists: {} });

export interface DeltaAnswer<T extends Record<string, unknown[]>> {
  rev: string;
  /** everything (`lists` is whole), or only what changed after `since` */
  full: boolean;
  lists: T;
  gone: Record<string, string[]>;
}
const MAX_GONE = 2_000;

/** One look: `lists` as they are now (ids unique within each). Moves the state on and says what this page needs. */
export function deltaStep<T extends Record<string, unknown[]>>(st: DeltaState, lists: T, idOf: (list: string, x: unknown) => string, since: string | null): DeltaAnswer<T> {
  const next = st.n + 1;
  let moved = false;
  for (const [name, all] of Object.entries(lists)) {
    const l = (st.lists[name] ??= { last: new Map(), gone: new Map() });
    const here = new Set<string>();
    for (const x of all) {
      const id = idOf(name, x);
      const sig = JSON.stringify(x);
      here.add(id);
      if (l.last.get(id)?.sig === sig) continue;
      l.last.set(id, { sig, n: next });
      l.gone.delete(id);
      moved = true;
    }
    for (const id of [...l.last.keys()]) {
      if (here.has(id)) continue;
      l.last.delete(id);
      l.gone.set(id, next);
      moved = true;
    }
    // the first ones went first: forget those, and with them the pages that haven't looked since
    for (const [id, n] of l.gone) {
      if (l.gone.size <= MAX_GONE) break;
      l.gone.delete(id);
      st.floor = Math.max(st.floor, n);
    }
  }
  if (moved) st.n = next;
  const rev = `${st.id}.${st.n}`;
  const from = numberOf(st, since);
  if (from === null) return { rev, full: true, lists, gone: {} };
  const changed = {} as Record<string, unknown[]>;
  const gone: Record<string, string[]> = {};
  for (const [name, all] of Object.entries(lists)) {
    const l = st.lists[name];
    changed[name] = all.filter((x) => (l.last.get(idOf(name, x))?.n ?? Infinity) > from);
    gone[name] = [...l.gone].filter(([, n]) => n > from).map(([id]) => id);
  }
  return { rev, full: false, lists: changed as T, gone };
}

function numberOf(st: DeltaState, since: string | null): number | null {
  const m = /^([a-z0-9]{4,40})\.(\d{1,12})$/.exec(since ?? "");
  if (!m || m[1] !== st.id) return null;
  const n = Number(m[2]);
  return n >= st.floor && n <= st.n ? n : null;
}

/**
 * The page's side: its list with the changes in it. Nothing changed = the very same array, so nothing is worked out again.
 * `order`: newest first, by this.
 */
export function mergeList<X>(have: X[], changed: X[], gone: string[], idOf: (x: X) => string, order: (x: X) => number): X[] {
  if (!changed.length && !gone.length) return have;
  const by = new Map(have.map((x) => [idOf(x), x]));
  for (const id of gone) by.delete(id);
  for (const x of changed) by.set(idOf(x), x);
  return [...by.values()].sort((a, b) => order(b) - order(a));
}

/** Can this answer be laid over what the page has? Both from the same start of the same server. */
export const sameSource = (a?: string, b?: string): boolean => Boolean(a && b && a.split(".")[0] === b.split(".")[0]);
