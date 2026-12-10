import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Rule 147: what the owner's agents wait on the owner for, as Board items (also on the Board and Inbox).
 * GET → { items } (this machine's agents when it is the agents' home; else the home's, over the LAN)
 * GET ?local=1 → this machine's own agents only (what the home answers other machines). The owner's alone.
 */
export async function GET(req: Request) {
  const me = await actorOf(req);
  if (me.role !== "owner") return Response.json({ error: "The agents' items are the owner's alone." }, { status: 403 });
  try {
    if (new URL(req.url).searchParams.get("local")) return Response.json({ items: await (await import("@/lib/agentWaiting")).localAgentItems() });
    return Response.json(await (await import("@/lib/agentWaiting")).agentWaitingItems());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
