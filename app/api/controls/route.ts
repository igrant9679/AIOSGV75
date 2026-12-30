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
 * { action: "hermes-signin", host, bot, here? }   that Bot's Google AI Ultra sign-in (7 days) renewed by Hermes there: Google's page opens on that machine's screen, or with here:true in the browser that asked (`open` = its address), which must be on one of the network's machines (rule 222). The approval is the owner's, at Google.
 * { action: "claude-signin", host, screen? }   Claude Code signed in again on that machine (rule 256): answers `open`, Claude's page for the owner's browser; with screen:true it opens on that machine's own screen. Only from a page the owner has open, never from a program or a card: they approve it at Claude
 * { action: "claude-signin-code", host, code }   the code Claude's page showed, given to the Claude Code that waits there
 * { action: "claude-signin-page", host }   that page's address again
 * { action: "claude-signin-stop", host }   take it back; the old sign-in stays as it was
 * { action: "codex-signin", host }   Codex signed in again on that machine (rule 267): answers `enter` { url, code }: OpenAI's page and the code to enter there. Only from a page, like Claude's
 * { action: "codex-signin-page", host }   that page and code again
 * { action: "codex-signin-stop", host }   take it back; the old sign-in stays as it was
 * { action: "cli-update", host, tool: "claude" | "codex" | "hermes" }   that tool's own `update` command there
 * { action: "level" }   bring every machine's Claude Code, Codex and Hermes to one version (rule 236): one machine first, then the others, never while a machine uses the tool; GET's `level` says where it stands
 * { action: "level-stop" }   send no more of them
 * { action: "level-auto", value: true | false }   do that by itself every night (off unless the owner switches it on)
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
    // rule 222: Google answers to the computer the browser is on, so only a page opened on a machine itself will do:
    // not the web front's, and not a program (a confirmed card), which has no browser to open it in
    if (b?.action === "hermes-signin" && b.here === true && (req.headers.get("x-mc-web-front") === "1" || req.headers.get("sec-fetch-site") !== "same-origin")) return Response.json({ error: "Google's page can only open in this browser when Daedalus is open on one of your computers itself (http://localhost:3000). Open it on that machine's screen instead." }, { status: 400 });
    // rule 256: a sign-in is the owner's at their own browser. A program (Talos, Hermes, the Claude connector, a confirmed
    // card) has no page to approve, and must not be able to put a machine on an account of someone else's choosing
    const page = req.headers.get("x-mc-web-front") === "1" || req.headers.get("sec-fetch-site") === "same-origin";
    if (typeof b?.action === "string" && /^(?:claude|codex)-signin/.test(b.action) && (!page || req.headers.get("x-mc-connector") === "1" || req.headers.get("x-mc-origin"))) return Response.json({ error: "A Claude or Codex sign-in is started by the owner on the page itself: Settings → Models & settings → Claude & Codex." }, { status: 400 });
    const r = await controlsPost(b ?? {}, me.name || "owner");
    return Response.json({ ...r, ...(await controlsView()) });
  } catch (e) {
    return fail(e);
  }
}
