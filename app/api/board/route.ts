import { boardFor, buildBoard, dismissItems } from "@/lib/board";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * The live board (lib/board.ts): everything the fleet is doing or waiting on, as one list.
 * GET            → { at, items[], counts{waiting,pending,running,done,failed}, machines[], yours, notes[] }
 * GET ?count=1   → { waiting, running }  (the top bar's chip)
 * GET ?fresh=1   → waits for a board built after this call (the Board page, right after an action)
 * Each item carries its own action buttons (calls to the API its page already uses).
 * POST { action: "dismiss", ids[] }   take failed items off the board on every machine (nothing else changes)
 * POST { action: "dismiss-failed" }   every failed item on the board now
 */
type Board = Awaited<ReturnType<typeof buildBoard>>;
/*
 * One build at a time, shared by every caller (2026-12-09). Building the board takes about 9 s (it asks every machine),
 * the cache lasted 4 s, and calls that came in during a build each started their own. The Claude app panel in EVERY
 * open session asks for it every 15 s (claude-mods/daedalus), so on Idris-2 (16 GB) the server spent much of its time
 * building boards, several at once. Now: under 4 s old it is served as it is; up to a minute old it is served at once
 * and, if 15 s old or more, rebuilt once in the background; older (or after a change here) callers wait for the one
 * build in progress.
 */
const FRESH_MS = 4_000;
const REBUILD_AFTER_MS = 15_000;
const STALE_OK_MS = 60_000;
let cache: { at: number; board: Board } | null = null;
let building: Promise<Board> | null = null;
function rebuild(): Promise<Board> {
  building ??= buildBoard()
    .then((board) => {
      cache = { at: Date.now(), board };
      return board;
    })
    .finally(() => {
      building = null;
    });
  return building;
}
async function currentBoard(): Promise<Board> {
  const age = cache ? Date.now() - cache.at : Infinity;
  if (cache && age < FRESH_MS) return cache.board;
  if (cache && age < STALE_OK_MS) {
    if (age >= REBUILD_AFTER_MS) void rebuild().catch(() => {});
    return cache.board;
  }
  return rebuild();
}

export async function GET(req: Request) {
  try {
    // ?fresh=1: right after an action on the Board page, wait for a build that started after it
    if (new URL(req.url).searchParams.get("fresh") === "1") {
      if (building) await building.catch(() => {});
      if (!cache || Date.now() - cache.at > 1_000) await rebuild();
    }
    const b = boardFor(await currentBoard(), (await actorOf(req)).role);
    if (new URL(req.url).searchParams.get("count") === "1") return Response.json({ waiting: b.counts.waiting, running: b.counts.running });
    return Response.json(b);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let b: { action?: string; ids?: unknown };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    let ids: string[] = [];
    if (b.action === "dismiss" && Array.isArray(b.ids)) ids = b.ids.filter((x): x is string => typeof x === "string");
    else if (b.action === "dismiss-failed") ids = (await buildBoard()).items.filter((i) => i.state === "failed").map((i) => i.id);
    else return Response.json({ error: "unknown action" }, { status: 400 });
    const n = await dismissItems(ids);
    cache = null;
    return Response.json({ ok: true, dismissed: n });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
