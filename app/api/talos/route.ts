import { slowJson } from "@/lib/slowJson";
import { TALOS_GUIDE, askFleet, buildManual, cardText, commandFleet, confirmCard, doRoutine, findCard, makeCard, readLocalDoor, recentCards, saveLocalDoor, talosGet, wholePicture } from "@/lib/talos";
import { localDoor, relayed } from "@/lib/routineRules";
import { askGoesToDoor } from "@/lib/frontDoorRules";
import { readTalosSettings, saveTalosSettings } from "@/lib/talosNotify";
import { keepAnswer, keepAsked, noteCardState } from "@/lib/hubHistory";
import { actorOf } from "@/lib/people";
import { cardStands, pressUntil } from "@/lib/cardRules";

/**
 * Rule 159: where a question came from, to keep it in the Hub's history. The Hub keeps its own (from:"hub"); JARVIS says
 * from:"jarvis"; the Claude connector comes through the web front with x-mc-connector; anything else asking in plain
 * words is Talos on Telegram.
 */
function askedFrom(req: Request, b: Record<string, unknown>): "hub" | "telegram" | "jarvis" | "connector" | "hermes" {
  if (req.headers.get("x-mc-connector") === "1") return "connector";
  // rule 163: the local door (Hermes on this machine) says so, and is believed only when the request is local
  if (b.from === "hermes" && !localDoor((h) => req.headers.get(h))) return "hermes";
  if (b.from === "hub") return "hub";
  if (b.from === "jarvis") return "jarvis";
  return "telegram";
}

/** Answer, then keep the question and answer (never in the way of the answer). */
async function kept<T extends { say?: string; card?: { id: string; text: string } }>(req: Request, b: Record<string, unknown>, q: string, run: () => Promise<T>): Promise<T> {
  const from = askedFrom(req, b);
  if (!q.trim()) return run();
  // the Hub keeps its own questions; the answer is put in from here as well, for a page that is gone by then (rule 385)
  if (from === "hub")
    return keepAnswer("fleet", b.hid, async () => { const a = await actorOf(req); return { by: a.role === "owner" ? undefined : a.id }; }, run, (r) => ({ answer: r.say ?? "", via: "Daedalus", ...(r.card ? { card: r.card } : {}) }));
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
 * GET  ?what=guide | manual | snapshot | cards | settings | door | card&id=<card id> (one card with its result)
 * POST { op: "ask", question, direct?, waitSeconds? }            a plain answer about the fleet. From a program on this machine (Talos) it is answered by the
 *        front door like op "hermes" (rule 170) → { answer, at, by, seconds, card? }, falling back to the snapshot answer
 *        { answer, at, by: "Daedalus", fellBack }; direct: true, a browser page, the web front or another machine get the snapshot answer { answer, at }.
 * Asks and commands are kept in the Hub's history (rule 159), marked Telegram, JARVIS or Claude connector; the Hub sends from:"hub" and keeps its own.
 * POST { op: "hermes", text, waitSeconds? }   the same request in plain words, answered by the front door: Hermes with Daedalus's tools (rule 165; GET /api/hub/front-door says which). Routine work it does runs at once; anything else comes back as a confirm card in its answer. → { say, by, seconds, card? } (card: one that Hermes made and the owner still has to answer, confirmed like any other), or when Hermes can't answer within waitSeconds (default 180) the old answer { say, card?, by: "Daedalus", fellBack: why }. Only from a program on this machine.
 * POST { op: "command", text, history?, screen?, from? }                any request in plain words (screen: Markdown lists allowed) → { say } or { say, card } (JARVIS)
 * POST { op: "get", path, host?, find?, part? }                  read any GET endpoint (here or on another machine). A long answer is shortened by
 *        its shape and says so in _shortened (rule 233): find = only what has these words, searched in the whole answer; part: 2 carries on. Both may stand in the path too.
 * POST { op: "act", method, path, body?, host?, summary }        → a confirm card for the owner (nothing runs yet)
 * POST { op: "confirm", id, reply, late? }                       the owner's reply: yes runs it once, anything else cancels. late: true = pressed on the card itself, on a page:
 *        it still counts after the ten minutes a spoken yes has (a day for a message or a new session, an hour for the rest), and tries a request again that couldn't be handed over (rule 249)
 * POST { op: "settings", … }                                     notifications / digest / failover (lib/talosNotify.ts)
 * POST { op: "do", method, path, body?, host?, summary? }        rule 163, the local door (scripts/daedalus-mcp.mjs, Hermes): a ROUTINE
 *        change (lib/routineRules.ts) runs at once, no card. Only from a program on this machine (never the web front, the Claude
 *        connector, another machine or a browser page); 409 { card: true } when it is not routine or this machine's switch is off.
 * POST { op: "door", routine: true|false }                       that switch, changed on this machine only (the owner)
 */
export async function GET(req: Request) {
  const what = new URL(req.url).searchParams.get("what") ?? "guide";
  try {
    if (what === "guide") return Response.json({ guide: TALOS_GUIDE });
    if (what === "manual") return Response.json({ guide: TALOS_GUIDE, endpoints: buildManual() });
    if (what === "snapshot") return Response.json(await wholePicture());
    if (what === "cards") return Response.json({ cards: await recentCards() });
    if (what === "card") {
      const c = await findCard(String(new URL(req.url).searchParams.get("id") ?? ""));
      if (!c) return Response.json({ error: "No such card (cards are kept for 7 days)" }, { status: 404 });
      return Response.json({ card: { id: c.id, status: c.status, summary: c.summary, method: c.method, path: c.path, host: c.hostLabel, createdAt: c.createdAt, expiresAt: c.expiresAt, decidedAt: c.decidedAt, error: c.error, result: c.result, ...(cardStands(c, Date.now()) === "late" ? { note: `Its ten minutes are over, but it still waits in the owner's Inbox with "Do it now" until ${new Date(pressUntil(c)).toISOString()}. Don't propose it again: ask them to press it.` } : {}) } });
    }
    if (what === "settings") return Response.json({ settings: await readTalosSettings() });
    if (what === "door") return Response.json({ door: await readLocalDoor() });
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
          const question = String(b.question ?? "");
          // rule 170: Talos's plain question goes to the front door (Hermes) when one answers, else the snapshot answer
          const toDoor = askGoesToDoor({ notLocal: localDoor((h) => req.headers.get(h)), from: b.from, direct: b.direct }) && !!question.trim();
          let out: (Awaited<ReturnType<typeof askFleet>> & { by?: string; seconds?: number; card?: { id: string; text: string }; fellBack?: string }) | undefined;
          await kept(req, b, question, async () => {
            let why: string | undefined;
            if (toDoor) {
              const { askFrontDoor } = await import("@/lib/frontDoor");
              const r = await askFrontDoor(question, { channel: "telegram", waitMs: Math.min(600, Math.max(30, Number(b.waitSeconds) || 180)) * 1000 });
              if (r.ok) {
                out = { answer: r.say, at: Date.now(), by: r.by, seconds: r.secs, ...(r.card ? { card: r.card } : {}) };
                return { say: r.say, ...(r.card ? { card: r.card } : {}) };
              }
              why = r.why;
            }
            const a = await askFleet(question);
            out = { ...a, ...(toDoor ? { by: "Daedalus", fellBack: why } : {}) };
            return { say: a.answer };
          });
          return out;
        });
      case "command":
        return slowJson(() => kept(req, b, String(b.text ?? ""), () => commandFleet(String(b.text ?? ""), Array.isArray(b.history) ? (b.history as { who: string; text: string }[]) : [], undefined, b.screen === true)));
      case "hermes": {
        // rule 165: a request in plain words, answered by the front door (Hermes with Daedalus's tools) when it is
        // ready, else the old way. Hermes there can do routine work without a card, so like "do" this is taken only
        // from a program on this machine (Talos on Telegram), and never from Hermes itself (it would ask itself).
        const notLocal = localDoor((h) => req.headers.get(h));
        if (notLocal) return Response.json({ error: notLocal.replace("Routine changes without a confirmation are", "The front door is") }, { status: 403 });
        if (b.from === "hermes") return Response.json({ error: "Hermes can't ask the front door: it is the front door." }, { status: 400 });
        const text = String(b.text ?? "");
        return slowJson(() =>
          kept(req, b, text, async () => {
            const { askFrontDoor } = await import("@/lib/frontDoor");
            const r = await askFrontDoor(text, { channel: "telegram", waitMs: Math.min(600, Math.max(30, Number(b.waitSeconds) || 180)) * 1000 });
            if (r.ok) return { say: r.say, by: r.by, seconds: r.secs, ...(r.card ? { card: r.card } : {}) };
            const old = await commandFleet(text, Array.isArray(b.history) ? (b.history as { who: string; text: string }[]) : [], undefined, b.screen === true);
            return { ...old, by: "Daedalus", fellBack: r.why };
          }),
        );
      }
      case "get": {
        // the Claude connector reads bigger pieces (rule 162); Telegram keeps 20,000
        const viaConnector = req.headers.get("x-mc-connector") === "1";
        // …and so does the local door (rule 163), believed only when the request is local
        const viaDoor = b.from === "hermes" && !localDoor((h) => req.headers.get(h));
        const max = viaConnector || viaDoor ? Math.max(2_000, Math.min(60_000, Number(b.max) || 40_000)) : 20_000;
        return Response.json({ data: await talosGet(b.path, b.host, max, { find: typeof b.find === "string" && b.find.trim() ? b.find.trim().slice(0, 300) : undefined, part: Number(b.part) > 0 ? Math.floor(Number(b.part)) : undefined }) });
      }
      case "act": {
        // a card Claude proposed says so, so the owner knows who asks (rule 162)
        const fromClaude = req.headers.get("x-mc-connector") === "1";
        const card = await makeCard(fromClaude ? { ...b, summary: `Claude asks: ${String(b.summary ?? "").trim()}` } : b);
        return Response.json({ card: { id: card.id, expiresAt: card.expiresAt, host: card.hostLabel }, text: cardText(card) });
      }
      case "confirm": {
        // rule 249: a press on the card itself, on a page, still counts after the ten minutes a spoken yes has. A program
        // on this machine (Talos on Telegram, a session's tool) can't say it was one.
        const late = b.late === true;
        if (late && !localDoor((h) => req.headers.get(h))) return Response.json({ error: "Do it now is pressed in Daedalus itself (Inbox or Board)." }, { status: 403 });
        const card = await confirmCard(String(b.id ?? ""), String(b.reply ?? ""), late);
        await noteCardState(card.id, card.status === "done" ? "done" : card.status === "failed" ? `failed: ${card.error ?? ""}` : String(card.status)).catch(() => {});
        return Response.json({ status: card.status, result: card.result, error: card.error });
      }
      case "settings":
        return Response.json({ settings: await saveTalosSettings(b) });
      case "do": {
        // rule 163: routine changes at once, only for a program on this machine
        const notLocal = localDoor((h) => req.headers.get(h));
        if (notLocal) return Response.json({ error: notLocal }, { status: 403 });
        try {
          const r = await doRoutine(b);
          return Response.json({ done: { id: r.id, host: r.host }, result: r.result });
        } catch (e) {
          const x = e as { message: string; status?: number; card?: boolean };
          return Response.json({ error: x.message, ...(x.card ? { card: true } : {}) }, { status: x.status ?? 400 });
        }
      }
      case "door": {
        // a guard rail of this machine: changed at the machine only, by the owner
        if (relayed((h) => req.headers.get(h))) return Response.json({ error: "This switch is changed on the machine itself." }, { status: 403 });
        const me = await actorOf(req).catch(() => null);
        if (me && me.role !== "owner") return Response.json({ error: "This switch is the owner's." }, { status: 403 });
        if (typeof b.routine !== "boolean") return Response.json({ error: "routine: true or false" }, { status: 400 });
        return Response.json({ door: await saveLocalDoor(b.routine) });
      }
      default:
        return Response.json({ error: "unknown op" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
