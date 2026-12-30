import { boardFor, dismissItems } from "@/lib/board";
import { currentBoard, dropBoard, freshBoard, rebuildBoard } from "@/lib/boardCache";
import { actorOf } from "@/lib/people";
import { foldBoard } from "@/lib/inboxRules";

export const dynamic = "force-dynamic";

/**
 * The live board (lib/board.ts): everything the fleet is doing or waiting on, as one list.
 * GET            → { at, items[], counts{waiting,snoozed,pending,running,done,failed}, machines[], yours, notes[], folded{updates,lines,looks} }
 *                  Done items are folded for reading (rule 241): Daedalus's own updates are one line (rule 289), several replies to one
 *                  session are one, read-only looks are counted in `folded` and not listed. GET /api/flow has every request.
 * GET ?count=1   → { waiting, running }  (the top bar's chip)
 * GET ?fresh=1   → waits for a board built after this call (the Board page, right after an action)
 * Each item carries its own action buttons (calls to the API its page already uses).
 * POST { action: "dismiss", ids[] }   take failed items off the board on every machine (nothing else changes)
 * POST { action: "dismiss-failed" }   every failed item on the board now
 */
export async function GET(req: Request) {
  try {
    // ?fresh=1: right after an action on the Board page, wait for a build that started after it
    const board = new URL(req.url).searchParams.get("fresh") === "1" ? await freshBoard() : (await currentBoard()).board;
    const b = boardFor(board, (await actorOf(req)).role);
    if (new URL(req.url).searchParams.get("count") === "1") return Response.json({ waiting: b.counts.waiting, running: b.counts.running });
    return Response.json(foldBoard(b));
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
    else if (b.action === "dismiss-failed") ids = (await rebuildBoard()).items.filter((i) => i.state === "failed").map((i) => i.id);
    else return Response.json({ error: "unknown action" }, { status: 400 });
    const n = await dismissItems(ids);
    dropBoard();
    return Response.json({ ok: true, dismissed: n });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
