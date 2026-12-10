import { actorOf } from "@/lib/people";
import { previewStart, termInput, termList, termRead, termRun, termStop } from "@/lib/terminal";

export const dynamic = "force-dynamic";

/**
 * A terminal and a live preview for a project folder on THIS machine (rule 85). At the machine only: never
 * through the web front, never for another machine.
 *
 * GET ?folder=            → { procs[{id,kind,command,running,code,port,at}], dev (the project's own start command), scripts[] }
 * GET ?id=&from=          → { out, next, running, code, port }   output since character `from`
 * POST { op: "run", folder, command }         run one command line there (the owner only) → { proc }
 * POST { op: "input", id, text }              a line for a running command's prompt (the owner only)
 * POST { op: "stop", id }                     stop a command (the owner; a member may stop a preview)
 * POST { op: "preview-start", folder, command? }   start the project's dev server → { proc } (with `port` once it says one).
 *                                              `command` is the owner's own; anyone else gets the project's own start script
 * POST { op: "preview-stop", id }
 */
const viaFront = (req: Request) => req.headers.get("x-mc-web-front") === "1";

/** rule 136: through the web front only when switched on here, for the owner, with a fresh passkey */
async function frontGate(req: Request, op?: string): Promise<Response | null> {
  if (!viaFront(req)) return null;
  const [{ frontTerminalDenied, terminalFrontOn }, actor] = await Promise.all([import("@/lib/terminalFront"), actorOf(req)]);
  const d = frontTerminalDenied(terminalFrontOn(), actor.role, Number(req.headers.get("x-mc-front-auth-at")), Date.now(), op);
  return d ? Response.json({ error: d.error, ...(d.reauth ? { reauth: true } : {}), front: true }, { status: d.status }) : null;
}

function notHere(req: Request): Response | null {
  // the web front is checked by frontGate (rule 136); the rest is the same for both
  // only Daedalus's own page may ask: another site open in this browser, or the previewed project's page, may not
  const origin = req.headers.get("origin");
  if (origin) {
    let host = "";
    try {
      host = new URL(origin).host;
    } catch {
      /* not an address */
    }
    if (host !== req.headers.get("host")) return Response.json({ error: "Only Daedalus's own page may use the terminal." }, { status: 403 });
  }
  if (req.method === "POST" && !/^application\/json/i.test(req.headers.get("content-type") ?? "")) return Response.json({ error: "JSON only." }, { status: 415 });
  return null;
}

export async function GET(req: Request) {
  const no = notHere(req);
  if (no) return no;
  const u = new URL(req.url);
  // this machine's own screen is told whether the phone may use it (the switch); the front is gated
  if (u.searchParams.get("front") === "1") {
    const { terminalFrontOn } = await import("@/lib/terminalFront");
    return Response.json({ on: terminalFrontOn(), viaFront: viaFront(req) });
  }
  const gated = await frontGate(req);
  if (gated) return gated;
  try {
    const id = u.searchParams.get("id");
    if (id) return Response.json(termRead(id, Math.max(0, Number(u.searchParams.get("from")) || 0)));
    return Response.json(await termList(u.searchParams.get("folder")));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function POST(req: Request) {
  const no = notHere(req);
  if (no) return no;
  let b: { op?: string; folder?: string; command?: string; id?: string; text?: string };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  // the switch for the web front: at the machine only (rule 136)
  if (b.op === "front-setting") {
    if (viaFront(req)) return Response.json({ error: "This is switched at the machine itself." }, { status: 403 });
    const a = await actorOf(req);
    if (a.role !== "owner") return Response.json({ error: "That's the owner's switch." }, { status: 403 });
    const on = (b as { on?: unknown }).on === true;
    await (await import("@/lib/terminalFront")).setTerminalFront(on);
    return Response.json({ on });
  }
  const gated = await frontGate(req, b.op);
  if (gated) return gated;
  const actor = await actorOf(req);
  const owner = actor.role === "owner";
  const by = owner ? undefined : actor.name;
  try {
    if (actor.role === "viewer") return Response.json({ error: `${actor.name} can look but not start anything here (viewer).` }, { status: 403 });
    if (b.op === "preview-start") return Response.json({ proc: await previewStart(b.folder, owner ? b.command : undefined, by) });
    if (b.op === "preview-stop") {
      const p = termRead(b.id);
      if (p.kind !== "preview") return Response.json({ error: "That isn't a preview." }, { status: 400 });
      return Response.json({ proc: termStop(b.id) });
    }
    if (!owner) return Response.json({ error: `Typing commands on a machine is the owner's (${actor.name} is a member). You can start the preview, or ask the session to run it.` }, { status: 403 });
    if (b.op === "run") {
      const proc = await termRun(b.folder, b.command, viaFront(req) ? "the owner, from the web front" : by);
      if (viaFront(req)) void import("@/lib/terminalFront").then((m) => m.tellFrontCommand(String(b.folder ?? ""), String(b.command ?? ""))).catch(() => {});
      return Response.json({ proc });
    }
    if (b.op === "input") return Response.json({ proc: termInput(b.id, b.text) });
    if (b.op === "stop") return Response.json({ proc: termStop(b.id) });
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
