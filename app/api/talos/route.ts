import { slowJson } from "@/lib/slowJson";
import { TALOS_GUIDE, askFleet, buildManual, cardText, commandFleet, confirmCard, findCard, makeCard, recentCards, talosGet } from "@/lib/talos";
import { buildSnapshot } from "@/lib/fleetSnapshot";
import { readTalosSettings, saveTalosSettings } from "@/lib/talosNotify";
import { keepAsked, noteCardState } from "@/lib/hubHistory";
import { actorOf } from "@/lib/people";

/**
 * Rule 159: where a question came from, to keep it in the Hub's history. The Hub keeps its own (from:"hub"); JARVIS says
 * from:"jarvis"; the Claude connector comes through the web front with x-mc-connector; anything else asking in plain
 * words is Talos on Telegram.
 */
function askedFrom(req: Request, b: Record<string, unknown>): "hub" | "telegram" | "jarvis" | "connector" {
  if (req.headers.get("x-mc-connector") === "1") return "connector";
  if (b.from === "hub") return "hub";
  if (b.from === "jarvis") return "jarvis";
  return "telegram";
}

/** Answer, then keep the question and answer (never in the way of the answer). */
async function kept<T extends { say?: string; card?: { id: string; text: string } }>(req: Request, b: Record<string, unknown>, q: string, run: () => Promise<T>): Promise<T> {
  const from = askedFrom(req, b);
  if (from === "hub" || !q.trim()) return run();
  const me = await actorOf(req).catch(() => null);
  const who = { by: me && me.role !== "owner" ? me.id : undefined, web: req.headers.get("x-mc-web-front") === "1" && from !== "connector", channel: from };
  try {
    const r = await run();
    await keepAsked(q, r, who);
    return r;
  } catch (e) {
    await keepAsked(q, { error: (e as Error).message }, who);
    throw e;
  }
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Talos (OpenClaw on Telegram) controls Mission Control, rule 47 (lib/talos.ts):
 * GET  ?what=guide | manual | snapshot | cards | settings | card&id=<card id> (one card with its result)
 * POST { op: "ask", question }                                   a plain answer about the fleet
 * Asks and commands are kept in the Hub's history (rule 159), marked Telegram, JARVIS or Claude connector; the Hub sends from:"hub" and keeps its own.
 * POST { op: "command", text, history?, screen?, from? }                any request in plain words (screen: Markdown lists allowed) → { say } or { say, card } (JARVIS)
 * POST { op: "get", path, host? }                                read any GET endpoint (here or on another machine)
 * POST { op: "act", method, path, body?, host?, summary }        → a confirm card for the owner (nothing runs yet)
 * POST { op: "confirm", id, reply }                              the owner's reply: yes runs it once, anything else cancels
 * POST { op: "settings", … }                                     notifications / digest / failover (lib/talosNotify.ts)
 */
export async function GET(req: Request) {
  const what = new URL(req.url).searchParams.get("what") ?? "guide";
  try {
    if (what === "guide") return Response.json({ guide: TALOS_GUIDE });
    if (what === "manual") return Response.json({ guide: TALOS_GUIDE, endpoints: buildManual() });
    if (what === "snapshot") return Response.json(await buildSnapshot());
    if (what === "cards") return Response.json({ cards: await recentCards() });
    if (what === "card") {
      const c = await findCard(String(new URL(req.url).searchParams.get("id") ?? ""));
      if (!c) return Response.json({ error: "No such card (cards are kept for 7 days)" }, { status: 404 });
      return Response.json({ card: { id: c.id, status: c.status, summary: c.summary, method: c.method, path: c.path, host: c.hostLabel, createdAt: c.createdAt, expiresAt: c.expiresAt, decidedAt: c.decidedAt, error: c.error, result: c.result } });
    }
    if (what === "settings") return Response.json({ settings: await readTalosSettings() });
    return Response.json({ error: "unknown what" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    switch (b.op) {
      // these can take minutes (a question about past sessions): answer at once and keep the line open (rule 106)
      case "ask":
        return slowJson(async () => {
          let out: Awaited<ReturnType<typeof askFleet>> | undefined;
          await kept(req, b, String(b.question ?? ""), async () => {
            out = await askFleet(String(b.question ?? ""));
            return { say: out.answer };
          });
          return out;
        });
      case "command":
        return slowJson(() => kept(req, b, String(b.text ?? ""), () => commandFleet(String(b.text ?? ""), Array.isArray(b.history) ? (b.history as { who: string; text: string }[]) : [], undefined, b.screen === true)));
      case "get": {
        // the Claude connector reads bigger pieces (rule 162); Telegram keeps 20,000
        const viaConnector = req.headers.get("x-mc-connector") === "1";
        const max = viaConnector ? Math.max(2_000, Math.min(60_000, Number(b.max) || 40_000)) : 20_000;
        return Response.json({ data: await talosGet(b.path, b.host, max) });
      }
      case "act": {
        // a card Claude proposed says so, so the owner knows who asks (rule 162)
        const fromClaude = req.headers.get("x-mc-connector") === "1";
        const card = await makeCard(fromClaude ? { ...b, summary: `Claude asks: ${String(b.summary ?? "").trim()}` } : b);
        return Response.json({ card: { id: card.id, expiresAt: card.expiresAt, host: card.hostLabel }, text: cardText(card) });
      }
      case "confirm": {
        const card = await confirmCard(String(b.id ?? ""), String(b.reply ?? ""));
        await noteCardState(card.id, card.status === "done" ? "done" : card.status === "failed" ? `failed: ${card.error ?? ""}` : String(card.status)).catch(() => {});
        return Response.json({ status: card.status, result: card.result, error: card.error });
      }
      case "settings":
        return Response.json({ settings: await saveTalosSettings(b) });
      default:
        return Response.json({ error: "unknown op" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
