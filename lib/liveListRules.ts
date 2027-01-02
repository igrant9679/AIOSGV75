/**
 * Rule 392: a long list on a page that stays open, in two parts: what is under way, and the rest. With rule 286 (lib/answerPartsRules.ts)
 * a look then brings what moves and not every finished entry again. On 2 January 2027 an open Missions page fetched 178 KB every 8
 * seconds (every 2 while a mission ran), Runs 134 KB every 6: 90 MB an hour for lists in which nothing had changed.
 * Pure, types only; scripts/test-live-list.mjs. Who sends no `have` gets the plain list, as before.
 */
import type { Mission } from "./missions";

export interface LiveList<T> {
  /** every id, in the list's own order */
  order: string[];
  live: T[];
  rest: T[];
}
export const splitLive = <T extends { id: string }>(list: T[], isLive: (x: T) => boolean): LiveList<T> => ({ order: list.map((x) => x.id), live: list.filter(isLive), rest: list.filter((x) => !isLive(x)) });

const joined = new WeakMap<object, unknown>();
/** The page's side: the list as it was. The same answer gives the very same list, so a look without news draws nothing again. */
export function joinLive<T extends { id: string }>(a: Partial<LiveList<T>>): T[] {
  if (joined.has(a)) return joined.get(a) as T[];
  const by = new Map([...(a.rest ?? []), ...(a.live ?? [])].map((x) => [x.id, x]));
  const list = (a.order ?? []).flatMap((id) => by.get(id) ?? []);
  joined.set(a, list);
  return list;
}

/** What GET /api/missions answers a page: in parts, or whole (one that doesn't know them). */
export type MissionsAnswer = Partial<LiveList<Mission>> & { missions?: Mission[]; error?: string };
export const missionsOf = (a: MissionsAnswer): Mission[] => (a.order ? joinLive(a) : (a.missions ?? []));
