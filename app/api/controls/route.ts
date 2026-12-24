import { controlModels, controlsPost, controlsView, type ControlsPost } from "@/lib/controls";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const fail = (e: unknown) => Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 500 });

/**
 * GET → the settings that used to need a command line (rule 204): `machines` (each one's Hermes and Bots with model,
 * provider, `set` = its settings, `door` = connected to Daedalus's knowledge; CLI versions; `can` = changes possible),
 * `own` (the Claude model of each of Daedalus's own jobs), `claude` / `codex` (what sessions run on when none is picked)
 * and recent changes (`jobs`).
 * GET ?models=1&host=&bot= → `providers`: the models that Bot can use there, with prices where the provider gives them.
 */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    if (q.get("models")) return Response.json({ providers: await controlModels(q.get("host"), q.get("bot") || "default", q.get("local") === "1", q.get("fresh") === "1") });
    return Response.json(await controlsView());
  } catch (e) {
    return fail(e);
  }
}

/**
 * The owner's alone. Hermes's settings are changed on that machine by Hermes's own CLI, as a job:
 * { action: "hermes", host, bot, key, value }   key: model ("<provider>:<model id>") | fallback (same, or "off") | effort (""|none|minimal|low|medium|high|xhigh|max) | turns (0 = no limit) | memory | profile | compression | reasoning | telegram (true/false) | approvals (smart|manual)
 * { action: "hermes-restart", host }   restart Hermes there
 * { action: "hermes-door", host, bot }   connect that Bot to Daedalus: shared knowledge, sessions, routine work (rule 205)
 * { action: "cli-update", host, tool: "claude" | "codex" }   that tool's own `update` command there
 * { action: "own-model", use, model: "haiku" | "sonnet" | "opus" }   the model of one of Daedalus's own jobs, network-wide
 * { action: "sessions", tool: "claude" | "codex", model?, effort? }   what sessions started from Daedalus run on when none is picked
 */
export async function POST(req: Request) {
  let b: ControlsPost;
  try {
    b = (await req.json()) as ControlsPost;
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    const me = await actorOf(req);
    if (me.role !== "owner") return Response.json({ error: "Settings are the owner's." }, { status: 403 });
    const r = await controlsPost(b ?? {}, me.name || "owner");
    return Response.json({ ...r, ...(await controlsView()) });
  } catch (e) {
    return fail(e);
  }
}
