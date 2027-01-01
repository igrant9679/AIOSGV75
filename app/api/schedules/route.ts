import {
  listSchedules,
  createSchedule,
  setEnabled,
  deleteSchedule,
  runScheduleNow,
  type Frequency,
  type Delivery,
  renameSchedule,
  changeSchedule,
} from "@/lib/schedules";
import { cleanChange } from "@/lib/scheduleChangeRules";
import type { MissionStrategy } from "@/lib/missions";
import { readRegistry } from "@/lib/registry";
import { AGENT_DEFS } from "@/lib/agents-config";
import { changeScheduleThere, nameThere, scheduleHome, schedulesThere } from "@/lib/scheduleHome";
import { tellWhy } from "@/lib/tellWhy";

export const dynamic = "force-dynamic";

const STRATEGIES = new Set<MissionStrategy>(["single", "moa", "pipeline"]);
const FREQS = new Set<Frequency>(["hourly", "daily", "weekdays", "weekly"]);
const DELIVERIES = new Set<Delivery>(["vault", "telegram"]);
/** what was changed, for the log both machines keep */
const CHANGES: Record<string, string> = { freq: "how often", time: "the time", weekday: "the day", deliver: "where its result goes", prompt: "what it does" };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * GET → { schedules, home, there? }: this machine's own list; whether it is the one that runs (home.runsHere), and if
 *       not, which machine is (home.master) and that machine's list (there.schedules, or there.error). Pages show
 *       the list that runs: shownSchedules() in lib/scheduleRules.ts (rule 91).
 *       `zone` (and there.zone) says whose clock the times are.
 * GET ?local=1 → { schedules, zone }: this machine's own list and nothing else (what one machine asks another).
 * PATCH { id, runNow: true } runs it now · { id, enabled } switches it on or off · { id, title } renames it ·
 *       { id, change: { freq?: hourly|daily|weekdays|weekly, time?: "HH:MM", weekday?: 0-6 (Sunday is 0), deliver?: vault|telegram,
 *       prompt? } } changes when it runs, where its result goes or what it does (rule 359) → { ok, nextRun, freq, time, weekday? }, as it
 *       stands now. One of these at a time.
 * POST / PATCH with `host`, DELETE ?host= → carried out on that machine, which must be the master.
 */
const zone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  if (sp.get("digest") === "1") {
    const { opsDigest } = await import("@/lib/ops");
    return Response.json({ digest: await opsDigest() });
  }
  const schedules = await listSchedules();
  if (sp.get("local") === "1") {
    // rule 95: a backup that was in charge says so, so the primary can take back what changed
    const takeover = await import("@/lib/masterWatch").then((m) => m.takeoverInfo()).catch(() => null);
    return Response.json({ schedules, zone: zone(), ...(takeover ? { takeover } : {}) });
  }
  const home = await scheduleHome().catch(() => ({ runsHere: true, master: null }));
  if (home.runsHere || !home.master) return Response.json({ schedules, home, zone: zone() });
  return Response.json({ schedules, home, zone: zone(), there: await schedulesThere(home.master.host) });
}

/** A change the page made to the master's list: sent there, answered with what the master said. */
async function there(host: unknown, method: "POST" | "PATCH" | "DELETE", apiPath: string, body: unknown, summary: string): Promise<Response | null> {
  if (typeof host !== "string" || !host) return null;
  try {
    return Response.json(await changeScheduleThere(host, method, apiPath, body, summary));
  } catch (e) {
    const status = (e as { status?: number }).status;
    // the master's own refusal arrives as "403: why": pass the why on
    return Response.json({ error: (e as Error).message.replace(/^\d{3}: /, "") }, { status: status && status >= 400 ? status : 502 });
  }
}

export const POST = tellWhy(async (request: Request) => {
  const body = (await request.json()) as {
    title?: string;
    prompt?: string;
    strategy?: MissionStrategy;
    agentIds?: string[];
    synthesizerId?: string;
    freq?: Frequency;
    time?: string;
    weekday?: number;
    deliver?: Delivery;
    host?: string;
  };
  {
    const { host, ...rest } = body;
    const sent = await there(host, "POST", "/api/schedules", rest, `new schedule "${String(body.title || body.prompt || "").slice(0, 60)}" (${body.freq ?? ""} ${body.time ?? ""})`);
    if (sent) return sent;
  }

  const prompt = (body.prompt ?? "").toString().trim();
  if (!prompt) return Response.json({ error: "prompt is required" }, { status: 400 });
  if (!body.strategy || !STRATEGIES.has(body.strategy)) {
    return Response.json({ error: "bad strategy" }, { status: 400 });
  }
  if (!body.freq || !FREQS.has(body.freq)) return Response.json({ error: "bad frequency" }, { status: 400 });
  const time = body.time ?? "09:00";
  if (!TIME_RE.test(time)) return Response.json({ error: "time must be HH:MM" }, { status: 400 });
  const deliver = body.deliver && DELIVERIES.has(body.deliver) ? body.deliver : "vault";

  const reg = await readRegistry();
  const known = new Set([
    "claude",
    "auto",
    ...AGENT_DEFS.map((d) => d.id),
    ...reg.commandAgents.map((a) => a.id),
    ...reg.llms.map((l) => l.id),
  ]);
  const agentIds = (body.agentIds ?? []).filter((id) => known.has(id)).slice(0, 6);
  if (agentIds.length === 0) return Response.json({ error: "pick at least one valid agent" }, { status: 400 });
  if (body.strategy !== "single" && agentIds.length < 2) {
    return Response.json({ error: `${body.strategy} needs at least 2 agents` }, { status: 400 });
  }
  const synthesizerId = body.synthesizerId && known.has(body.synthesizerId) ? body.synthesizerId : undefined;
  if (body.strategy === "moa" && !synthesizerId) {
    return Response.json({ error: "moa needs a synthesizer" }, { status: 400 });
  }

  const schedule = await createSchedule({
    title: body.title,
    prompt,
    strategy: body.strategy,
    agentIds,
    synthesizerId,
    freq: body.freq,
    time,
    weekday: typeof body.weekday === "number" ? Math.min(6, Math.max(0, body.weekday)) : undefined,
    deliver,
  });
  return Response.json({ ok: true, id: schedule.id, nextRun: schedule.nextRun });
});

export const PATCH = tellWhy(async (request: Request) => {
  const body = (await request.json()) as { id?: string; enabled?: boolean; runNow?: boolean; title?: string; change?: unknown; host?: string };
  if (!body.id) return Response.json({ error: "id required" }, { status: 400 });
  // what was left out of account would have been answered with "ok" all the same
  if (body.change !== undefined && (body.runNow || body.title !== undefined || body.enabled !== undefined)) return Response.json({ error: "One thing at a time: send the change by itself, and the name, on or off and Run now each in a request of its own." }, { status: 400 });
  const wanted = body.change === undefined ? null : cleanChange(body.change);
  if (wanted && "error" in wanted) return Response.json({ error: wanted.error }, { status: 400 });
  {
    const { host, ...rest } = body;
    const did = body.runNow ? "run now" : typeof body.title === "string" ? `rename to "${body.title.slice(0, 60)}"` : typeof body.enabled === "boolean" ? (body.enabled ? "switch on" : "switch off") : wanted ? `change ${Object.keys(wanted.change).map((k) => CHANGES[k] ?? k).join(", ")}` : "change";
    const sent = await there(host, "PATCH", "/api/schedules", rest, `${did}: ${nameThere(String(host ?? ""), body.id)}`);
    // a master from before rule 359 finds nothing in it that it knows
    if (sent && wanted && !sent.ok && /^nothing to do$/.test(((await sent.clone().json()) as { error?: string }).error ?? "")) return Response.json({ error: "The machine that runs the schedules has an older version of Daedalus, which can't change one yet. Update it on Fleet, Versions." }, { status: 409 });
    if (sent) return sent;
  }
  if (body.runNow) {
    const ok = await runScheduleNow(body.id);
    return Response.json(ok ? { ok: true } : { error: "not found or already running" }, { status: ok ? 200 : 400 });
  }
  if (wanted) {
    const r = await changeSchedule(body.id, wanted.change);
    return Response.json(r ? { ok: true, ...r } : { error: "There is no such schedule any more." }, { status: r ? 200 : 404 });
  }
  if (typeof body.title === "string") {
    const ok = await renameSchedule(body.id, body.title);
    return Response.json(ok ? { ok: true } : { error: "not found or empty name" }, { status: ok ? 200 : 400 });
  }
  if (typeof body.enabled === "boolean") {
    const ok = await setEnabled(body.id, body.enabled);
    return Response.json(ok ? { ok: true } : { error: "not found" }, { status: ok ? 200 : 404 });
  }
  return Response.json({ error: "nothing to do" }, { status: 400 });
});

export const DELETE = tellWhy(async (request: Request) => {
  const sp = new URL(request.url).searchParams;
  const id = sp.get("id");
  if (!id) return Response.json({ error: "id required" }, { status: 400 });
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(id) && sp.get("host")) return Response.json({ error: "bad id" }, { status: 400 });
  const sent = await there(sp.get("host"), "DELETE", `/api/schedules?id=${id}`, undefined, `delete: ${nameThere(sp.get("host") ?? "", id)}`);
  if (sent) return sent;
  await deleteSchedule(id);
  return Response.json({ ok: true });
});
