import { gatherFlow, trackRequest } from "@/lib/flowData";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET → { view: { lanes[], unrouted[], counts, summary[] }, unread[] } where every request in the fleet is: one lane
 * per machine with its line (queued in order, #1 next, and held for your approval), what it runs now (with the live
 * step, and whether the session waits on you), and its last results; each request carries its trail (asked → routed
 * and why → held / queued → running → result) and the session it landed in.
 * GET ?upkeep=1 → the same, with fleet updates, setup changes and checks (left out by default: they swamp the rest).
 * GET ?track=<job:<id> | work:<id>> → { request } one request's trail, by the Board's item id.
 */
export async function GET(req: Request) {
  const track = new URL(req.url).searchParams.get("track");
  try {
    if (track) {
      if (!/^(?:job|work):[\w.-]{1,120}$/.test(track)) return Response.json({ error: "track takes job:<id> or work:<id>" }, { status: 400 });
      return Response.json({ request: await trackRequest(track) });
    }
    return Response.json(await gatherFlow({ upkeep: new URL(req.url).searchParams.get("upkeep") === "1" }));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
