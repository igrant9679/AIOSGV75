import os from "os";
import { currentBoard, dropBoard } from "@/lib/boardCache";
import { actorOf } from "@/lib/people";
import { answerParts } from "@/lib/answerParts";
import { lightRun, tellsStory } from "@/lib/autopilotViewRules";
import { wholeText } from "@/lib/wholeText";

export const dynamic = "force-dynamic";
export const maxDuration = 240;

/**
 * Autopilot on a session, on whichever machine it is (rules 155, 276). The owner's alone.
 *
 * GET ?plan=<session key>                               → { plan: { used, words, resetsAt?, at } | null }  how much of the plan it works on is used (rule 278)
 * GET [?key=<session key>]                              → { runs[] }  every machine's runs that are on, and those that ended in the last day (lib/autopilotViewRules.ts PilotView)
 *     &have=<tags>                                      the page's own way (rules 286, 386): nothing when nothing changed, and the runs without the lines of what they got done
 * GET ?story=<run id>[&host=][&at=<ms>]                 → { run | null }  one run whole, for whoever opens what it got done (rule 386); at: the newest line they know of
 * POST { action: "start", key, live?, keep?, say?, answers? }  keep this session going until the owner stops it. live: it may also put each step live; keep: the percent of the plan it leaves the owner (0-90, rule 278); say: the owner's first words (an answer to what it asked); answers: when that was asked, so an answer that comes too late isn't sent
 * POST { action: "stop", host, id, now? }               the turn at work finishes; now: that is stopped too
 * POST { action: "go", host, id }                       go on now (it rests, or it found nothing more to do); one that spares the plan uses the rest of it, until the plan resets
 * POST { action: "rest", host, id }                     let it rest: its card goes away (rule 278)
 * POST { action: "answer", host, id, item, text, asked?, all? } answer something it kept for the owner: it goes along with its next message. asked: the question as it was read; refused (409) when it asks something else by now. all: true: the answer holds for every question like it, until it is ended (rule 325)
 * POST { action: "ask-again", host, id, item }           an answer given for every question like it holds no more (`standing` of a run); what was done by it stays done. Never kept for later
 * POST { action: "leave", host, id, item }              take that off the list without an answer
 *   Any of these for a machine that doesn't answer is kept and brought there when it does: { said, kept: true } (rule 297)
 * POST { action: "shut", host, id }                     its next message waits for a window that takes none: close that window there (rule 305). Never kept for later
 * POST { action: "back", host, id, item }               an answer the session hasn't got yet is taken back, or one that was left is on the list again (rule 307); answer with other words changes one it has
 * POST { action: "unsend", host, id, item? }            take back what was kept and hasn't gone there yet
 * GET ?tests=<run id>[&host=]                           → { tests: [{ id, text, turn, at, status: "open"|"passed"|"failed"|"needs-you", note?, by? }] }  what a run built, to be tried, the newest first (rule 308)
 * POST { action: "tried", host, id, item, status, note? }  one of them was tried: "passed", "failed" (note: what happened; the session is told with its next message) or "open" again
 * POST { action: "app", host, id, url, live? }          where the tester opens what this run builds; live (the default): people use it, so it only looks and changes nothing
 * A run with a goal of its own (30 turns / 4 hours, its own branch) is started from the Workbench: POST /api/code { op: "autopilot-start" }.
 */
const RUN_RE = /^ap-[a-z0-9]{4,30}$/;
const KEY_RE = /^[a-z]+:[\w.:-]{6,120}$/;

export async function GET(req: Request) {
  if ((await actorOf(req)).role !== "owner") return Response.json({ runs: [] });
  const q = new URL(req.url).searchParams;
  const of = q.get("plan");
  if (of !== null) return Response.json({ plan: KEY_RE.test(of) ? await (await import("@/lib/autopilotFleet")).planOfSession(of).catch(() => null) : null });
  const tests = q.get("tests");
  if (tests !== null) {
    if (!RUN_RE.test(tests)) return Response.json({ error: "bad run" }, { status: 400 });
    try {
      return Response.json(await (await import("@/lib/autopilotFleet")).pilotTests({ host: q.get("host") || os.hostname(), id: tests }));
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 502 });
    }
  }
  const story = q.get("story");
  if (story !== null) {
    if (!RUN_RE.test(story)) return Response.json({ error: "bad run" }, { status: 400 });
    const host = q.get("host");
    const at = Number(q.get("at")) || 0;
    // the list the page shows has it already; the machines are asked only for one that has left it, or went on since
    const run = (await currentBoard()).board.items.find((i) => tellsStory(i.pilot, story, host, at))?.pilot ?? (await (await import("@/lib/autopilotFleet")).pilotsFleet()).find((r) => tellsStory(r, story, host));
    return Response.json({ run: run ?? null });
  }
  const key = q.get("key");
  const all = await (await import("@/lib/autopilotFleet")).pilotsFleet();
  const runs = key ? all.filter((r) => r.key === key) : all;
  return answerParts(req, { runs: q.get("have") === null ? runs : runs.map(lightRun) });
}

export async function POST(req: Request) {
  if ((await actorOf(req)).role !== "owner") return Response.json({ error: "Autopilot is started and stopped by the owner." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const fleet = await import("@/lib/autopilotFleet");
    if (b.action === "start") {
      if (typeof b.key !== "string" || !KEY_RE.test(b.key)) return Response.json({ error: "bad key" }, { status: 400 });
      const r = await fleet.pilotSession({ key: b.key, live: b.live === true, ...(typeof b.keep === "number" ? { keep: b.keep } : {}), say: wholeText(b.say, 20_000, "a message") || undefined, answers: typeof b.answers === "number" ? b.answers : undefined });
      dropBoard();
      return Response.json({ said: r.reply });
    }
    if (typeof b.id !== "string" || !RUN_RE.test(b.id) || (b.host !== undefined && typeof b.host !== "string")) return Response.json({ error: "host and id required" }, { status: 400 });
    const what = (["stop", "go", "answer", "leave", "rest"] as const).find((x) => x === b.action);
    if (!what && !["unsend", "shut", "back", "ask-again", "tried", "app"].includes(String(b.action))) return Response.json({ error: "unknown action" }, { status: 400 });
    const of = { host: (b.host as string) || os.hostname(), id: b.id, ...(typeof b.item === "string" ? { item: b.item } : {}) };
    if (b.action === "tried" && (!of.item || !["open", "passed", "failed"].includes(String(b.status)))) return Response.json({ error: "item and status required" }, { status: 400 });
    if (b.action === "tried" || b.action === "app") {
      const r = await fleet.pilotTried(b.action === "app" ? { host: of.host, id: of.id, url: String(b.url ?? "").slice(0, 500), live: b.live !== false } : { host: of.host, id: of.id, item: of.item!, status: String(b.status), ...(typeof b.note === "string" ? { note: wholeText(b.note, 1000, "a note on a test") } : {}) });
      dropBoard();
      return Response.json(r);
    }
    const r = b.action === "shut" ? await fleet.shutWindow(of) : b.action === "back" ? await fleet.backPilot(of) : b.action === "ask-again" ? await fleet.endStanding(of) : what ? await fleet.tellPilot({ ...of, what, ...(typeof b.text === "string" ? { text: wholeText(b.text, 4000, "an answer") } : {}), ...(typeof b.asked === "string" ? { asked: b.asked.slice(0, 900) } : {}), ...(what === "answer" && b.all === true ? { all: true as const } : {}), ...(b.now === true ? { now: true } : {}) }) : await fleet.untellPilot(of);
    dropBoard();
    return Response.json(r);
  } catch (e) {
    dropBoard();
    const { PeerUnavailable } = await import("@/lib/peer");
    const lan = e instanceof PeerUnavailable;
    return Response.json({ error: lan ? `That machine can't be reached right now (${(e as Error).message}).` : (e as Error).message }, { status: lan ? 503 : ((e as { status?: number }).status ?? 400) });
  }
}
