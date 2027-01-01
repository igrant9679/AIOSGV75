/**
 * Rule 333: Work opens with the work. On 31 Dec 2026 a phone showed two and a half screens of settings before the first
 * task, an empty "Inbox · 0" took half the width on a computer, and every card was a long paragraph. The pure part: which
 * sections there are and in what order, what is said once about the empty ones, what stands first in a section, and the
 * numbers on the filters. No I/O; safe in the browser. scripts/test-work-board.mjs.
 */
import { isLive, isOptional, ownersShare } from "./workStepRules";

export type Who = "" | "me" | "fleet" | "none";

export interface BoardTask {
  id: string;
  repo: string;
  title: string;
  status: string;
  priority: number;
  updatedAt: number;
  assignee: { kind: string };
  source: { kind: string; path?: string };
  goneFromSource?: boolean;
  kept?: boolean;
  /** a LevelUp hand-off starts when it is approved */
  origin?: { kind: string } | null;
  approval?: string;
}

export type LaneId = "review" | "doing" | "inbox" | "todo";
/** What needs a look comes first, then what is under way, what is new, and the list itself. `none`: how an empty one is named in the one line about them. */
export const LANES: { status: LaneId; label: string; none: string; hint?: string }[] = [
  { status: "review", label: "To review", none: "to review", hint: "An AI finished these: look at the result." },
  { status: "doing", label: "In progress", none: "in progress", hint: "An AI in the fleet is on it." },
  { status: "inbox", label: "New", none: "new", hint: "From your repositories, not given to anyone yet." },
  { status: "todo", label: "To do", none: "left to do" },
];

/** How many cards a section shows before "Show the other N". */
export const FIRST = 12;
/** …and when it is opened: more than this is for the filters. */
export const MOST = 150;

/** Kept out of the way in New and To do: optional ones, and ones whose document dropped them (rule 231). */
export const aside = (t: BoardTask): boolean => (t.status === "inbox" || t.status === "todo") && (isOptional(t) || !isLive(t));

/** A LevelUp hand-off that waits for the owner's approval. */
export const awaitsYes = (t: BoardTask): boolean => t.origin?.kind === "levelup" && t.approval !== "approved" && (t.status === "inbox" || t.status === "todo");

const inOrder = <T extends BoardTask>(list: T[]): T[] => [...list].sort((a, b) => Number(awaitsYes(b)) - Number(awaitsYes(a)) || a.priority - b.priority || b.updatedAt - a.updatedAt);

export interface Lane<T> {
  status: LaneId;
  label: string;
  hint?: string;
  main: T[];
  /** their own document calls these optional */
  later: T[];
  /** done or removed in their document */
  left: T[];
}

/** The sections that have something in them, in order, and the names of those that have nothing. */
export function board<T extends BoardTask>(tasks: T[]): { lanes: Lane<T>[]; empty: string[]; done: T[]; dismissed: T[] } {
  const lanes: Lane<T>[] = [];
  const empty: string[] = [];
  for (const l of LANES) {
    const all = inOrder(tasks.filter((t) => t.status === l.status));
    if (!all.length) {
      empty.push(l.none);
      continue;
    }
    lanes.push({
      status: l.status,
      label: l.label,
      hint: l.hint,
      main: all.filter((t) => !aside(t)),
      later: all.filter((t) => aside(t) && isLive(t)),
      left: all.filter((t) => aside(t) && !isLive(t)),
    });
  }
  const newest = (s: string) => tasks.filter((t) => t.status === s).sort((a, b) => b.updatedAt - a.updatedAt);
  return { lanes, empty, done: newest("done"), dismissed: newest("dismissed") };
}

/**
 * Which sections take the whole width on a computer. A section of a card or two stands beside another such one; alone it takes
 * the line, so no half of the page is empty.
 */
export function wideOnes(lanes: { main: unknown[]; later: unknown[]; left: unknown[] }[]): boolean[] {
  const small = lanes.map((l) => l.main.length <= 2 && !l.later.length && !l.left.length);
  const out = lanes.map(() => true);
  for (let i = 0; i + 1 < lanes.length; i++)
    if (small[i] && small[i + 1]) {
      out[i] = out[i + 1] = false;
      i++;
    }
  return out;
}

/** "Nothing to review, in progress or new." One line for every empty section; nothing when none is empty. */
export function emptyLine(names: string[]): string {
  if (!names.length) return "";
  const last = names[names.length - 1];
  return `Nothing ${names.length === 1 ? last : `${names.slice(0, -1).join(", ")} or ${last}`}.`;
}

const withFleet = (t: BoardTask): boolean => t.assignee.kind === "machine" || t.assignee.kind === "teammate";
export const isWho = (t: BoardTask, who: Who): boolean => (who === "" ? true : who === "me" ? t.assignee.kind === "me" : who === "fleet" ? withFleet(t) : t.assignee.kind === "none");

export interface Counts {
  open: number;
  /** what the documents call optional, whoever has it */
  optional: number;
  projects: number;
  me: number;
  fleet: number;
  none: number;
  /** what "Start all" would start: given to a machine or teammate, not started; a hand-off starts when it is approved */
  ready: number;
}

/** The numbers on the filters. They add up: open = yours + the fleet's + nobody's, and optional ones stand apart. */
export function counts(tasks: BoardTask[]): Counts {
  const live = tasks.filter(isLive);
  const open = live.filter((t) => !isOptional(t));
  return {
    open: open.length,
    optional: live.length - open.length,
    projects: new Set(open.map((t) => t.repo)).size,
    me: ownersShare(tasks).now.length,
    fleet: open.filter(withFleet).length,
    none: open.filter((t) => t.assignee.kind === "none").length,
    ready: live.filter((t) => t.status === "todo" && !t.origin && withFleet(t)).length,
  };
}

/** The first cards of a section. One more than fits is shown, not hidden behind a button; what was searched for is never hidden. */
export function firstOf<T>(list: T[], open: boolean, first = FIRST): { shown: T[]; more: number } {
  if (open || list.length <= first + 1) return { shown: list.slice(0, MOST), more: 0 };
  return { shown: list.slice(0, first), more: list.length - first };
}
