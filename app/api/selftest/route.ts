import { actorOf } from "@/lib/people";
import { PARTS, summaryLine } from "@/lib/selfTestRules";

export const dynamic = "force-dynamic";

/**
 * The daily self-test (rule 167): once a day the master proves orchestration, shared memory, context and reporting on
 * every machine that is on, and tells the owner only when one fails.
 * GET → { settings: { on, hour }, current?, last?, history: [{ id, at, ok, failed }], parts: [{ id, title, what }],
 *   summary: { level, text }, master, masterLabel, isMaster, paused }. A run: { id, startedAt, finishedAt?, byLabel,
 *   asked, expected, parts: [{ id, state: running|ok|failed|skipped, detail, machines: [{ label, ok, detail, secs? }] }] }.
 * POST { action: "run" }                      run it now (the master starts it within a minute); the owner only. A run asked for this way messages nobody when it fails: the page shows it.
 * POST { action: "settings", on?, hour? }     switch it off or on, or change the hour (0-23, the master's clock); the owner only
 * Rule 173, self-healing: GET also carries heal: { settings: { on, onedrive, updates }, log: [{ at, label, problem: onedrive|behind,
 *   action, outcome: tried|healed|not-healed|refused, detail }] (newest first, 30), summary: { level, text } }.
 * POST { action: "heal-settings", on?, onedrive?, updates? }   self-healing as a whole, OneDrive restarts, catch-up updates; the owner only
 */
export async function GET() {
  try {
    const { selfTestView } = await import("@/lib/selfTest");
    const v = await selfTestView();
    const { healView } = await import("@/lib/selfHeal");
    return Response.json({ ...v, parts: PARTS, summary: summaryLine(v, Date.now()), heal: healView() });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const me = await actorOf(req).catch(() => null);
  if (me && me.role !== "owner") return Response.json({ error: "The self-test is the owner's." }, { status: 403 });
  try {
    const st = await import("@/lib/selfTest");
    if (b.action === "run") {
      const before = st.readSelfTest();
      if (before.current) return Response.json({ ok: false, message: "A run is under way already." }, { status: 409 });
      await st.askSelfTest(me?.name || "the owner");
      const v = await st.selfTestView();
      return Response.json({ ok: true, message: v.master ? `Asked. ${v.masterLabel} starts it within a minute${v.paused ? ", once the fleet pause is lifted" : ""}.` : "Asked, but no machine is the master right now, so nothing will start it until one is." });
    }
    // a development server runs no background work (MC_NO_BACKGROUND): this is how a trial there moves a run on
    if (b.action === "tick" && process.env.MC_NO_BACKGROUND === "1") {
      await st.selfTestTick();
      return Response.json({ ok: true, ...st.readSelfTest() });
    }
    if (b.action === "settings") return Response.json({ ok: true, settings: await st.saveSelfTestSettings({ ...(typeof b.on === "boolean" ? { on: b.on } : {}), ...(b.hour !== undefined ? { hour: Number(b.hour) } : {}) }) });
    if (b.action === "heal-settings") {
      const { saveHealSettings } = await import("@/lib/selfHeal");
      const patch: Record<string, boolean> = {};
      for (const k of ["on", "onedrive", "updates"]) if (typeof b[k] === "boolean") patch[k] = b[k] as boolean;
      return Response.json({ ok: true, heal: { settings: await saveHealSettings(patch) } });
    }
    return Response.json({ error: "action: run | settings | heal-settings" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
