import os from "node:os";
import { addEntry, fleetHistoryView, forgetEntry, historyView, oneEntry, patchEntry, whenOf } from "@/lib/hubHistory";
import { cleanSince } from "@/lib/hubHistoryRules";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * The Hub's history (rule 158): every question asked in the Hub on this machine, which way it went (fleet, agent or
 * chat), the answer, and any confirm card or session it started. Use it for "what did I ask about X?", "what did you
 * tell me yesterday about Y?", "find the answer you gave me about Z". Kept on the machine that answered.
 * Rule 160: GET reads EVERY machine's history (this one's plus each machine that is on, over the LAN), each entry with
 *   host + machine; `machines` says which answered and why one didn't. local=1 reads only this machine's.
 * GET [?q=words] [&route=fleet|agent|chat] [&from=hub|telegram|jarvis|connector|hermes] [&since=7d|24h] [&limit=50]
 *   mine=1 leaves out what Claude sessions asked through the connector (not while searching: rule 317); `claude` counts those.
 *   → { entries[] {id, at, when (local time), q, route, via, answer, card {text, state}, job {machine, status, key}, group {items[]}, channel (telegram|jarvis|connector; absent = the Hub)}, total }
 *   Since rule 159 it also holds what was asked of Talos on Telegram, JARVIS and the Claude connector.
 *   Every word of q must appear in the question, the answer or who answered; questions that contain the words come first.
 * GET ?id=<entry id> → { entry, working }: one of one's own questions kept on THIS machine (null: none), and whether its answer is still
 *   being worked out here (rule 385: what the Hub's page asks when it was closed before the answer came).
 *   An Agent answer that arrived after the Hub page was closed is filled in from the job. A team member sees only their own.
 * POST {action:"add", q, route, answer?, via?, card?, job?, group?} → { entry }   (the Hub page, when a question is sent)
 * POST {action:"patch", id, answer?, via?, card?, job?, group?}       → { entry }   (as the answer arrives)
 * POST {action:"forget", id, host?}                                         → { ok }      (removes one entry)
 */
export async function GET(req: Request) {
  try {
    const me = await actorOf(req);
    const u = new URL(req.url).searchParams;
    const id = (u.get("id") ?? "").slice(0, 40);
    if (id) return Response.json(await oneEntry(id, { by: me.role === "owner" ? undefined : me.id }));
    const o = {
      q: (u.get("q") ?? "").slice(0, 200),
      route: u.get("route") ?? undefined,
      channel: u.get("from") ?? undefined,
      mine: u.get("mine") === "1",
      since: cleanSince(u.get("since"), Date.now()),
      who: me.role === "owner" ? undefined : me.id,
      limit: Number(u.get("limit")) || 50,
    };
    // rule 160: every machine's, unless only this one's is asked for (local=1: what the other machines ask for)
    if (u.get("local") !== "1") return Response.json(await fleetHistoryView(o, u));
    const view = await historyView(o);
    return Response.json({ ...view, entries: view.entries.map((e) => ({ ...e, when: whenOf(e.at) })) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const me = await actorOf(req);
    if (me.role === "viewer") return Response.json({ error: "Viewers can read, not ask." }, { status: 403 });
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const who = { by: me.role === "owner" ? undefined : me.id, web: req.headers.get("x-mc-web-front") === "1" };
    const id = typeof body.id === "string" ? body.id.slice(0, 40) : "";
    if (body.action === "add") {
      const entry = await addEntry(body, who);
      return entry ? Response.json({ entry }) : Response.json({ error: "q required" }, { status: 400 });
    }
    if (body.action === "patch") {
      const entry = await patchEntry(id, body, who);
      return entry ? Response.json({ entry }) : Response.json({ error: "unknown entry" }, { status: 404 });
    }
    // an entry another machine keeps (rule 160): forgotten there, over the LAN; the owner's only
    const host = typeof body.host === "string" ? body.host.slice(0, 80) : "";
    if (body.action === "forget" && host && host.toLowerCase() !== os.hostname().toLowerCase()) {
      if (me.role !== "owner") return Response.json({ error: "Only the owner can forget a question kept on another machine." }, { status: 403 });
      const { homePost } = await import("@/lib/agentHome");
      const r = (await homePost({ host, label: host, isThis: false }, "/api/hub/history", { action: "forget", id }, "Hub history: forget one question")) as { ok?: boolean; error?: string };
      return r?.ok ? Response.json({ ok: true }) : Response.json({ error: r?.error ?? "That machine didn't forget it." }, { status: 502 });
    }
    if (body.action === "forget") {
      const ok = await forgetEntry(id, who, me.role === "owner");
      return ok ? Response.json({ ok }) : Response.json({ error: "unknown entry" }, { status: 404 });
    }
    return Response.json({ error: "action must be add, patch or forget" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
