import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Rule 147: what the owner's agents wait on the owner for, as Board items (also on the Board and Inbox).
 * GET → { items } (this machine's agents when it is the agents' home; else the home's, over the LAN)
 * GET ?local=1 → this machine's own agents only (what the home answers other machines). The owner's alone.
 * GET ?day=1 → { day: { lines, short } }: "Today from your agents" for the morning brief (rule 150); with local=1, this machine's own.
 * GET ?draft=<update|pulse|meeting|watch|note>:<id> → { draft } | { gone, newer? }: one draft that waits for the owner's
 * Yes, whole: who it goes to, every word, what holds it back, and the calls that answer it (rule 247, lib/draftRules.ts).
 */
export async function GET(req: Request) {
  const me = await actorOf(req);
  if (me.role !== "owner") return Response.json({ error: "The agents' items are the owner's alone." }, { status: 403 });
  try {
    const q = new URL(req.url).searchParams;
    if (q.get("draft")) {
      const d = await import("@/lib/drafts");
      return Response.json(q.get("local") ? await d.localDraft(q.get("draft")) : await d.draftFor(q.get("draft")));
    }
    if (q.get("day")) {
      const m = await import("@/lib/agentWaiting");
      return Response.json({ day: q.get("local") ? await m.localAgentDay() : await m.agentDayView() });
    }
    if (q.get("local")) return Response.json({ items: await (await import("@/lib/agentWaiting")).localAgentItems() });
    return Response.json(await (await import("@/lib/agentWaiting")).agentWaitingItems());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
