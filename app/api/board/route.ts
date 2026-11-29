import { buildBoard, dismissItems } from "@/lib/board";

export const dynamic = "force-dynamic";

/**
 * The live board (lib/board.ts): everything the fleet is doing or waiting on, as one list.
 * GET            → { at, items[], counts{waiting,pending,running,done,failed}, machines[], yours, notes[] }
 * GET ?count=1   → { waiting, running }  (the top bar's chip)
 * Each item carries its own action buttons (calls to the API its page already uses).
 * POST { action: "dismiss", ids[] }   take failed items off the board on every machine (nothing else changes)
 * POST { action: "dismiss-failed" }   every failed item on the board now
 */
let cache: { at: number; board: Awaited<ReturnType<typeof buildBoard>> } | null = null;
export async function GET(req: Request) {
  try {
    if (!cache || Date.now() - cache.at > 4000) cache = { at: Date.now(), board: await buildBoard() };
    const b = cache.board;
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
