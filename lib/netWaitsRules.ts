/**
 * Rule 382: what waits on the owner in a network they manage, as their own Inbox and Hub say it: how many things, how many of
 * them hold something up, and of which kinds. Never a title, a name or a word of what they say: that network's data stays its
 * own (rule 62). Pure, no imports; scripts/test-net-waits.mjs. The files are in lib/netWaits.ts.
 */
export interface WaitKind {
  label: string;
  n: number;
  /** how many of them hold something up (rule 380) */
  holds: number;
}
export interface Waits {
  at: number;
  waiting: number;
  holds: number;
  kinds: WaitKind[];
}
export interface NetWaits extends Waits {
  id: string;
  name: string;
  /** its Inbox, on the web front; none while this network has no web front */
  href?: string;
}

/** Asked this often by the home master. */
export const ASK_MS = 3 * 60_000;
/** Written again at the latest after this, though nothing changed: how old it is has to be known. */
export const REWRITE_MS = 10 * 60_000;
/** Older than this it isn't shown: the owner may have settled it there since. */
export const MAX_AGE_MS = 45 * 60_000;
/** Said with its age from here on. */
const AGED_MS = 20 * 60_000;
const MOST_KINDS = 12;

/** A machine's ended sign-in there is a card of the owner's own Inbox already (rules 200 and 267): not counted a second time. */
const TOLD_HERE = /^fleet:(?:signin|codex):/;

/** What a network says about itself. */
export function waitsOf(items: { id: string; state: string; kindLabel: string; holds?: boolean }[], now: number): Waits {
  const waits = items.filter((i) => i.state === "waiting" && !TOLD_HERE.test(i.id));
  const by = new Map<string, WaitKind>();
  for (const i of waits) {
    const k = by.get(i.kindLabel) ?? { label: i.kindLabel, n: 0, holds: 0 };
    k.n++;
    if (i.holds) k.holds++;
    by.set(i.kindLabel, k);
  }
  return { at: now, waiting: waits.length, holds: waits.filter((i) => i.holds).length, kinds: mostFirst([...by.values()]) };
}
const mostFirst = (kinds: WaitKind[]): WaitKind[] => kinds.sort((a, b) => b.holds - a.holds || b.n - a.n || a.label.localeCompare(b.label)).slice(0, MOST_KINDS);

const whole = (v: unknown, most = 999): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(most, Math.floor(v))) : 0);
/** What came over the web front, or out of a file: numbers and short words only. Null = no such answer (an older version). */
export function cleanWaits(j: unknown, now: number): Waits | null {
  const x = j as Partial<Waits> | null;
  if (!x || typeof x !== "object" || typeof x.waiting !== "number") return null;
  const waiting = whole(x.waiting);
  const kinds = (Array.isArray(x.kinds) ? x.kinds : []).flatMap((k: unknown) => {
    const o = k as Partial<WaitKind> | null;
    const label = typeof o?.label === "string" ? o.label.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    const n = whole(o?.n);
    return label && n ? [{ label, n, holds: Math.min(n, whole(o?.holds)) }] : [];
  });
  return { at: Math.min(now, whole(x.at, Number.MAX_SAFE_INTEGER) || now), waiting, holds: Math.min(waiting, whole(x.holds)), kinds: mostFirst(kinds) };
}

/** Is a list worth writing down again? */
export const changed = (was: Waits | null, now: Waits): boolean => !was || now.at - was.at >= REWRITE_MS || JSON.stringify([was.waiting, was.holds, was.kinds]) !== JSON.stringify([now.waiting, now.holds, now.kinds]);

/** "4 waiting, 1 holds something up", "1 waiting, and it holds something up" */
export function waitsSay(w: Pick<Waits, "waiting" | "holds">): string {
  const all = w.holds === w.waiting;
  return `${w.waiting} waiting${!w.holds ? "" : all ? (w.waiting === 1 ? ", and it holds something up" : ", and each holds something up") : `, ${w.holds} ${w.holds === 1 ? "holds" : "hold"} something up`}`;
}
/** "Needs your answer ×2 · Update", what holds something up first */
export function kindsSay(kinds: WaitKind[], most = 4): string {
  const shown = kinds.length === most + 1 ? kinds : kinds.slice(0, most);
  return [...shown.map((k) => `${k.label}${k.n > 1 ? ` ×${k.n}` : ""}`), ...(kinds.length > shown.length ? [`${kinds.length - shown.length} other kinds`] : [])].join(" · ");
}
/** "as of 25 minutes ago", or nothing while it is fresh */
export const ageSay = (at: number, now: number): string => (now - at < AGED_MS ? "" : `as of ${Math.round((now - at) / 60_000)} minutes ago`);
