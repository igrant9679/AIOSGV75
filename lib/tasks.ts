import { productName } from "@/lib/netSettings";
import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";
import { inTurn, vaultInfo } from "@/lib/vault";
import { cutWords } from "@/lib/plainAlertRules";
import { readText, readToChange, replaceFile } from "@/lib/safeWrite";

/**
 * Operator task board (kanban): pending → in_progress → done.
 * Stored in the vault as "Agentic OS/Tasks.md" so it syncs across machines
 * like shared memory and goals do. The checkbox lines are app-managed;
 * lines added by hand in Obsidian ("- [ ] title" under a lane heading)
 * are adopted, and everything else in the note is preserved (rule 388): what
 * stands under a task goes with it, and a long line keeps its end.
 * Task identity/timestamps ride in a trailing <!--mc:id:created:updated-->
 * comment (invisible in Obsidian's reading view).
 */
export type BoardStatus = "pending" | "in_progress" | "done";
export const BOARD_STATUSES: BoardStatus[] = ["pending", "in_progress", "done"];

export interface BoardTask {
  id: string;
  title: string;
  status: BoardStatus;
  createdAt: number;
  updatedAt: number;
  /** the lines written by hand below it in the note, as they stand there */
  under?: string[];
}
/** lines by hand between a lane's heading and its first task */
export type LaneHeads = Partial<Record<BoardStatus, string[]>>;
export interface Board {
  tasks: BoardTask[];
  preamble: string;
  heads: LaneHeads;
  /** sections of one's own below the lanes */
  tail: string;
}

const LANE_HEADINGS: Record<BoardStatus, string> = {
  pending: "## Pending",
  in_progress: "## In Progress",
  done: "## Done",
};

const TASK_LINE_RE = /^\s*-\s*\[( |x|X)\]\s*(.*?)(?:\s*<!--mc:([a-z0-9-]+):(\d+):(\d+)-->)?\s*$/;
const LEGACY_FILE = path.join(process.cwd(), "data", "tasks.json");
/** as long as a task typed on the page may be; a longer one is refused, never cut */
export const TITLE_MAX = 2000;

function boardFile(): string {
  return path.join(vaultInfo().base, "Tasks.md");
}

/** Stable id for hand-added lines so PATCH/DELETE work before first rewrite. */
function derivedId(title: string, status: BoardStatus): string {
  return "task-" + crypto.createHash("sha1").update(`${status}|${title}`).digest("hex").slice(0, 10);
}

export function newTaskId(): string {
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** `when`: the moment the note was last written: a box ticked by hand was ticked then, whatever its line's own stamp still says */
export function parseBoard(raw: string, when = Date.now()): Board {
  const tasks: BoardTask[] = [];
  const preambleLines: string[] = [];
  const tailLines: string[] = [];
  let other = preambleLines; // where a line outside the lanes goes: above them, or below once one was seen
  const heads: LaneHeads = {};
  let lane: BoardStatus | null = null;
  let above: BoardTask | null = null; // the task of this lane that a line by hand stands under
  let gap = 0; // empty lines since the last line by hand

  for (const line of raw.split(/\r?\n/)) {
    const heading = (Object.entries(LANE_HEADINGS) as [BoardStatus, string][]).find(
      ([, h]) => line.trim().toLowerCase() === h.toLowerCase()
    );
    if (heading) {
      lane = heading[0];
      other = tailLines;
      above = null;
      gap = 0;
      continue;
    }
    if (/^##\s/.test(line.trim())) {
      lane = null; // some other user-added section — preserve it
      other.push(line);
      continue;
    }
    const m = lane ? line.match(TASK_LINE_RE) : null;
    // a box further in, which the board never wrote, is a step of the task above it
    const step = above && m && !m[3] && /^(?:\t| {2,})/.test(line);
    if (lane && m && m[2].trim() && !step) {
      const title = m[2].trim();
      // A box checked by hand in Obsidian means "done" regardless of lane.
      const status: BoardStatus = m[1].toLowerCase() === "x" ? "done" : lane;
      above = {
        id: m[3] ?? derivedId(title, lane),
        title,
        status,
        createdAt: m[4] ? Number(m[4]) : Date.now(),
        updatedAt: m[5] && (status === lane || Number(m[5]) > when) ? Number(m[5]) : when,
      };
      tasks.push(above);
      gap = 0;
    } else if (lane && line.trim()) {
      const to: string[] = above ? (above.under ??= []) : (heads[lane] ??= []);
      if (to.length && gap) to.push("");
      to.push(line.trimEnd());
      gap = 0;
    } else if (lane) {
      gap++;
    } else {
      other.push(line);
    }
  }
  const whole = (lines: string[]) => lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { tasks, preamble: whole(preambleLines), heads, tail: whole(tailLines) };
}

function renderBoard({ tasks, preamble, heads, tail }: Board): string {
  const head =
    preamble ||
    [`# Task Board`, ``, `#agentic-os/tasks · [[Agentic OS/Home|Agentic OS]]`, ``, `Synced across machines by the vault. Add lines as "- [ ] title" under a lane and ${productName()} adopts them.`].join("\n");
  const lane = (status: BoardStatus) =>
    [
      ...(heads[status]?.length ? [...heads[status], ""] : []),
      ...tasks.filter((t) => t.status === status).flatMap((t) => [`- [${status === "done" ? "x" : " "}] ${t.title.replace(/\r?\n/g, " ")} <!--mc:${t.id}:${t.createdAt}:${t.updatedAt}-->`, ...(t.under ?? [])]),
    ].join("\n");
  return [head, "", LANE_HEADINGS.pending, lane("pending"), "", LANE_HEADINGS.in_progress, lane("in_progress"), "", LANE_HEADINGS.done, lane("done"), "", ...(tail ? [tail, ""] : [])].join("\n");
}

async function migrateLegacy(): Promise<BoardTask[]> {
  const legacy = (await readToChange(LEGACY_FILE)) as BoardTask[] | undefined;
  return Array.isArray(legacy) ? legacy : [];
}

/** Throws (503, "try again in a moment") when the board is there but busy: whoever adds a line to it writes the whole of it back. */
export async function readTasks(): Promise<Board> {
  const raw = await readText(boardFile());
  if (raw !== null) return parseBoard(raw, await fs.stat(boardFile()).then((s) => Math.floor(s.mtimeMs), () => Date.now()));
  // First run on this machine: adopt any pre-vault board from data/tasks.json.
  const migrated = await migrateLegacy();
  const board: Board = { tasks: migrated, preamble: "", heads: {}, tail: "" };
  if (migrated.length > 0) await writeTasks(board);
  return board;
}

export async function writeTasks(board: Board): Promise<void> {
  await replaceFile(boardFile(), renderBoard(board));
}

/** One change of the board at a time, each on what the one before it wrote (rule 319). Nothing is saved when `change` answers false. */
export const changeTasks = (change: (board: Board) => boolean): Promise<boolean> =>
  inTurn(boardFile(), async () => {
    const board = await readTasks();
    const changed = change(board);
    if (changed) await writeTasks(board);
    return changed;
  });

/** A run puts itself on the board; its id, or nothing when the board can't be reached. What it was asked may be long: the run has it whole. */
export async function runOnBoard(mark: string, asked: string): Promise<string | undefined> {
  const id = newTaskId();
  const title = `${mark} ${cutWords(asked.replace(/\s+/g, " "), 160)}`;
  return changeTasks(({ tasks }) => tasks.unshift({ id, title, status: "in_progress", createdAt: Date.now(), updatedAt: Date.now() }) > 0).then(() => id, () => undefined);
}
/** …and is over: done, or back under Pending for a human look. */
export async function runOffBoard(id: string | undefined | null, ok: boolean): Promise<void> {
  if (!id) return;
  await changeTasks(({ tasks }) => {
    const task = tasks.find((t) => t.id === id);
    if (!task) return false;
    task.status = ok ? "done" : "pending";
    task.updatedAt = Date.now();
    return true;
  }).catch(() => {}); // the board can't be reached: not fatal
}
