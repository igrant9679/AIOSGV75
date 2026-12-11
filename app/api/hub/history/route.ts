import { addEntry, forgetEntry, historyView, patchEntry } from "@/lib/hubHistory";
import { cleanSince } from "@/lib/hubHistoryRules";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * The Hub's history (rule 158): every question asked in the Hub on this machine, which way it went (fleet, agent or
 * chat), the answer, and any confirm card or session it started. Use it for "what did I ask about X?", "what did you
 * tell me yesterday about Y?", "find the answer you gave me about Z". Kept on the machine that answered.
 * GET [?q=words] [&route=fleet|agent|chat] [&from=hub|telegram|jarvis|connector] [&since=7d|24h] [&limit=50]
 *   → { entries[] {id, at, when (local time), q, route, via, answer, card {text, state}, job {machine, status, key}, group {items[]}, channel (telegram|jarvis|connector; absent = the Hub)}, total }
 *   Since rule 159 it also holds what was asked of Talos on Telegram, JARVIS and the Claude connector.
 *   Every word of q must appear in the question, the answer or who answered; questions that contain the words come first.
 *   An Agent answer that arrived after the Hub page was closed is filled in from the job. A team member sees only their own.
 * POST {action:"add", q, route, answer?, via?, card?, job?, group?} → { entry }   (the Hub page, when a question is sent)
 * POST {action:"patch", id, answer?, via?, card?, job?, group?}       → { entry }   (as the answer arrives)
 * POST {action:"forget", id}                                         → { ok }      (removes one entry)
 */
export async function GET(req: Request) {
  try {
    const me = await actorOf(req);
    const u = new URL(req.url).searchParams;
    const limit = Number(u.get("limit")) || 50;
    const view = await historyView({
      q: (u.get("q") ?? "").slice(0, 200),
      route: u.get("route") ?? undefined,
      channel: u.get("from") ?? undefined,
      since: cleanSince(u.get("since"), Date.now()),
      who: me.role === "owner" ? undefined : me.id,
      limit,
    });
    // the machine's own clock and time zone, so whoever reads it (Fleet's model too) needn't work it out
    const when = (t: number) => new Date(t).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    return Response.json({ ...view, entries: view.entries.map((e) => ({ ...e, when: when(e.at) })) });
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
    if (body.action === "forget") {
      const ok = await forgetEntry(id, who, me.role === "owner");
      return ok ? Response.json({ ok }) : Response.json({ error: "unknown entry" }, { status: 404 });
    }
    return Response.json({ error: "action must be add, patch or forget" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
