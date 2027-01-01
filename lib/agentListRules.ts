/**
 * Rule 348: the standing agents as a list on the Agents page: in which order they stand, and the first few things each waits for. Pure, client-safe
 * (scripts/test-agent-list.mjs).
 */
type Row = { on: boolean; waiting: number; setup?: string };

/** What an agent still needs before it can work. "Optional: …" and "Nothing to do: …" are hints, and stay behind "more". */
export const needsStart = (a: Row): boolean => a.on && Boolean(a.setup) && !/^(?:optional|nothing to do)\b/i.test(a.setup ?? "");

/** Those with something for the owner first, then those that can't start yet, then the rest as they were; switched off ones last. */
export function agentOrder<T extends Row>(list: T[]): T[] {
  const rank = (a: T) => (!a.on ? 3 : a.waiting > 0 ? 0 : needsStart(a) ? 1 : 2);
  return list.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map((x) => x.a);
}

/** How many of these things are the agent's (by the beginning of their id), and the first few by name. */
export function waitsFor(items: { id: string; title: string }[], prefix: string, few = 3): { waiting: number; first: { id: string; title: string }[] } {
  const its = items.filter((i) => i.id.startsWith(prefix));
  return { waiting: its.length, first: its.slice(0, few).map((i) => ({ id: i.id, title: i.title.length > 160 ? `${i.title.slice(0, 159).trimEnd()}…` : i.title })) };
}
