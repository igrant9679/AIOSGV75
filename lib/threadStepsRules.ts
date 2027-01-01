import type { LightEntry } from "./threadPartsRules";

/**
 * Rule 343: a conversation reads as one. Claude takes ten or fifty steps between two sentences, and each had a row of its own: on
 * 1 January 2027 the newest 600 entries of a long session were 71 messages and 529 steps, so what was said stood screens apart.
 * Steps that follow each other are one row; a question asked through a tool stays where it is, since somebody has to see it.
 * Pure; scripts/test-session-page.mjs.
 */
export type StepEntry = Extract<LightEntry, { kind: "tool" }>;
export interface Step {
  e: StepEntry;
  /** its place in the whole session: what its input and result are asked for with (rule 318) */
  at: number;
}
export type ThreadRow = { kind: "one"; at: number; e: LightEntry } | { kind: "steps"; at: number; list: Step[] };

export function rowsOf(entries: readonly LightEntry[], from: number, asks: (e: StepEntry) => boolean): ThreadRow[] {
  const out: ThreadRow[] = [];
  entries.forEach((e, i) => {
    const at = from + i;
    const last = out[out.length - 1];
    if (e.kind !== "tool" || asks(e)) out.push({ kind: "one", at, e });
    else if (last?.kind === "steps") last.list.push({ e, at });
    else out.push({ kind: "steps", at, list: [{ e, at }] });
  });
  return out;
}

/** What the one row says of its steps: the newest, how many didn't work, and the pictures they came back with. */
export const stepsSay = (list: readonly Step[]): { last: string; bad: number; pictures: string[] } => ({ last: list[list.length - 1].e.summary, bad: list.filter((s) => s.e.isError).length, pictures: list.flatMap((s) => s.e.images ?? []) });

/** The same steps as at the look before? A row that didn't change isn't drawn again. */
export const sameSteps = (a: readonly Step[], b: readonly Step[]): boolean => a.length === b.length && a.every((s, i) => s.e === b[i].e && s.at === b[i].at);

/** The first of `n` rows, one under the other, that reaches below `line`; the last one when none does, -1 when there are none. */
export function rowSeen(n: number, bottom: (i: number) => number, line: number): number {
  let a = 0;
  let b = n - 1;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (bottom(mid) > line) b = mid;
    else a = mid + 1;
  }
  return b;
}
/** The row that stands for place `at`: itself, or the one it went into (the nearest before it), or the first of those that are left. */
export function rowAt(n: number, place: (i: number) => number, at: number): number {
  let a = 0;
  let b = n - 1;
  while (a < b) {
    const mid = (a + b + 1) >> 1;
    if (place(mid) <= at) a = mid;
    else b = mid - 1;
  }
  return n ? a : -1;
}
