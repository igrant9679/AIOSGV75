import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Rule 147: what the owner's agents wait on the owner for, as Board items (also on the Board and Inbox).
 * GET → { items } (this machine's agents when it is the agents' home; else the home's, over the LAN)
 * GET ?local=1 → this machine's own agents only (what the home answers other machines). The owner's alone.
 * GET ?day=1 → { day: { lines, short } }: "Today from your agents" for the morning brief (rule 150); with local=1, this machine's own.
 * GET ?draft=<update|pulse|meeting|watch|note>:<id> → { draft } | { gone, newer? }: one draft that waits for the owner's
 * Yes, whole: who it goes to, every word, what holds it back, and the calls that answer it (rule 247, lib/draftRules.ts).
 * GET ?wishes=1 → { wishes }: what the owner asked for "from now on", by kind of draft (rule 255)
 * POST { action: "rewrite", draft, say, always? } → the draft is written again as the owner says (`always`: later drafts of
 * its kind too). It runs on the agents' home; GET ?draft= says how it goes. Nothing is sent: the draft still waits for the Yes.
 * POST { action: "rewrite-undo", draft } → the words from before the last rewrite are back
 * POST { action: "wish-remove", id } → a "from now on" wish no longer counts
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
    if (q.get("wishes")) {
      const { agentHome, homeGet } = await import("@/lib/agentHome");
      const home = await agentHome();
      if (q.get("local") || home.isThis) return Response.json((await import("@/lib/draftRewrite")).wishesView());
      const r = await homeGet(home, "/api/agent-waiting?local=1&wishes=1", 20_000);
      return Response.json({ wishes: (await import("@/lib/draftRewriteRules")).cleanWishes(r?.wishes) });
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

export async function POST(req: Request) {
  const me = await actorOf(req);
  if (me.role !== "owner") return Response.json({ error: "The drafts are the owner's alone." }, { status: 403 });
  const { agentHome, homeError, homePost } = await import("@/lib/agentHome");
  const home = await agentHome();
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!new URL(req.url).searchParams.get("local") && !home.isThis) return Response.json(await homePost(home, "/api/agent-waiting?local=1", b, `drafts: ${String(b.action ?? "?")}`));
    return Response.json(await (await import("@/lib/draftRewrite")).draftsPost(b, me));
  } catch (e) {
    return Response.json({ error: homeError(e, home, "changing a draft in words") }, { status: (e as { status?: number }).status ?? 502 });
  }
}
