import { actorOf } from "@/lib/people";
import { homeError } from "@/lib/agentHome";
import { checkWatch, decideDraft, editDraft, homeCall, homeGet, lastText, listWatches, removeWatch, saveWatch, watchHome, watchView } from "@/lib/webWatch";

export const dynamic = "force-dynamic";

/** The home on older code answers 404 with a whole HTML page: say what it means instead (homeError). */
const said = (e: unknown, home: { label: string } | null) => homeError(e, home ?? { label: "The agents' home" }, "the website watcher");

/**
 * Website watcher (rule 140). Watches live on the agents' home (the Work home, else the master); another machine's
 * request is answered there.
 * GET [?text=<watch id>]                                → { home, watches (with state), changes, browser } | { text }
 * POST { action: "save", watch: { id?, name, url, every, render: "fast"|"browser", focus?, notifyWhen?, enabled?,
 *        action?: { kind: "email"|"message", to, brief, policy: "ask"|"auto" } } }
 * POST { action: "remove", id } | { action: "check", id } (read it now) | { action: "draft", change, decision: "send"|"dismiss", hash?, from? (the mailbox's id) }
 *      (an email that didn't go out answers with the reason and stays waiting; `hash` names the words the owner saw: rule 247)
 * POST { action: "draft-edit", change, subject?, text } (the words of a waiting draft)
 * Changes are the owner's (a member or viewer may look).
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const home = await watchHome();
  try {
    if (!q.get("local") && home && !home.isThis) {
      const r = (await homeGet(home, q.get("text") ? `&text=${encodeURIComponent(q.get("text")!)}` : "")) as Record<string, unknown>;
      if (typeof r?.error === "string") return Response.json({ error: said(new Error(r.error), home), home }, { status: 502 });
      return Response.json({ ...r, home });
    }
    if (q.get("text")) return Response.json({ text: await lastText(q.get("text")!) });
    return Response.json({ home, ...(await watchView()) });
  } catch (e) {
    return Response.json({ error: said(e, home), home }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const q = new URL(req.url).searchParams;
  const me = await actorOf(req);
  if (me.role !== "owner") return Response.json({ error: "Watches are the owner's to change." }, { status: 403 });
  const home = await watchHome();
  try {
    if (!q.get("local") && home && !home.isThis) {
      const what = b.action === "save" ? `save "${String((b.watch as { name?: string })?.name ?? "")}"` : String(b.action ?? "?");
      return Response.json(await homeCall(home, b, what));
    }
    switch (b.action) {
      case "save":
        return Response.json({ watch: await saveWatch(b.watch, me.name) });
      case "remove":
        await removeWatch(String(b.id ?? ""));
        return Response.json({ ok: true });
      case "check": {
        const w = (await listWatches()).find((x) => x.id === b.id);
        if (!w) return Response.json({ error: "No such watch." }, { status: 404 });
        return Response.json({ result: await checkWatch(w) });
      }
      case "draft":
        return Response.json({ change: await decideDraft(String(b.change ?? ""), b.decision === "send" ? "send" : "dismiss", "owner", b.hash, b.from), said: b.decision === "send" ? "Sent from your mailbox." : "Dismissed." });
      case "draft-edit":
        return Response.json({ change: await editDraft(String(b.change ?? ""), b), said: "Saved." });
      default:
        return Response.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: said(e, home) }, { status: (e as { status?: number }).status ?? 500 });
  }
}
