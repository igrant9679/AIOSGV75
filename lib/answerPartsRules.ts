/**
 * Rule 286: a page that looks again gets only the parts of its answer that changed. Pure, no imports; scripts/test-answer-parts.mjs.
 *
 * The agents' pages, Email and Work ask for everything every 4 to 30 seconds while they are open. On 30 December 2026 the updates
 * page fetched 641 KB each time and Work 376 KB, and between two looks nothing had changed but the time of a LevelUp check.
 *
 * An answer is an object; its top keys are its parts, each with a tag (a short print of what is in it). The page sends the tags it
 * has (`?have=tasks:ab12,places:cd34`; empty the first time) and gets the parts whose tag is another one, under `_parts` the tags
 * and the names that are gone. Whoever sends no `have` gets the whole answer, exactly as before: Claude, Hermes, older pages, other
 * machines. (A long list where single entries change is rule 266's: lib/deltaRules.ts.)
 */
export interface Parts {
  tags: Record<string, string>;
  gone: string[];
}
type Answer = Record<string, unknown> & { _parts?: Parts };

const TAG = /^([A-Za-z_]\w{0,40}):([\w-]{4,40})$/;
export const readHave = (have: string): Record<string, string> =>
  Object.fromEntries(have.split(",").slice(0, 60).flatMap((x) => (TAG.exec(x) ? [[TAG.exec(x)![1], TAG.exec(x)![2]]] : [])));

/** The server's side. `have` null: the caller doesn't know parts. An error is told whole. */
export function partsOf(have: string | null, body: Record<string, unknown>, tagOf: (text: string) => string): Answer {
  if (have === null || typeof body.error === "string") return body;
  const had = readHave(have);
  const out: Answer = {};
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) {
    const text = JSON.stringify(v);
    if (text === undefined) continue;
    tags[k] = tagOf(text);
    if (had[k] !== tags[k]) out[k] = v;
  }
  out._parts = { tags, gone: Object.keys(had).filter((k) => !(k in tags)) };
  return out;
}

/** The page's side: what it says it has. */
export const haveOf = (v: object | null | undefined): string =>
  Object.entries((v as Answer | null | undefined)?._parts?.tags ?? {}).map(([k, t]) => `${k}:${t}`).join(",");

export const withHave = (api: string, have: string): string => `${api}${api.includes("?") ? "&" : "?"}have=${encodeURIComponent(have)}`;

/**
 * One page's looks, also two at a time: each is put into what the page had when it asked, so a look that comes in between costs
 * nobody a second trip. The one that was asked for last counts; `newest`: this one waited for a list made anew, so it counts whenever it
 * comes. An error is given back as it is, and what the page has stays good.
 */
export function looker<V extends object>(): (ask: (have: string) => Promise<Record<string, unknown>>, newest?: boolean) => Promise<V> {
  let seen: V | null = null;
  let asked = 0;
  let shown = 0;
  return async (ask, newest = false) => {
    const base = seen;
    const n = ++asked;
    const j = await ask(haveOf(base));
    if (typeof j.error === "string") return j as V;
    if (seen && n < shown && !newest) return seen;
    shown = Math.max(shown, n);
    return (seen = mergeParts(base, j));
  };
}

/** The answer put into what the page has. Nothing changed = the very same object, so nothing is drawn or worked out again. */
export function mergeParts<V extends object>(have: V | null, answer: Record<string, unknown>): V {
  const p = (answer as Answer)._parts;
  if (!p || !have || !(have as Answer)._parts) return answer as V;
  if (!p.gone.length && Object.keys(answer).length === 1) return have;
  const next: Record<string, unknown> = { ...(have as Record<string, unknown>) };
  for (const k of p.gone) delete next[k];
  return { ...next, ...answer } as V;
}
