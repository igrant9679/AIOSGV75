import { waitsHere } from "@/lib/netWaits";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Rule 382: what waits on the owner in this network, in numbers: how many things, how many of them hold something up, and of
 * which kinds (no titles, no names). What a managing network asks for every three minutes, through the web front, to say
 * "4 waiting" in the owner's own Inbox. An ended sign-in isn't counted: it is a card there already.
 * GET → { at, waiting, holds, kinds: [{ label, n, holds }] }
 */
export async function GET(req: Request) {
  try {
    return Response.json(await waitsHere((await actorOf(req)).role));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
