import { readWebappState, webappLink, webappMode, webappPort, hermesWebappTick } from "@/lib/hermesWebapp";
import { fromOwnScreen } from "@/lib/testerLogins";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Hermes's Webapp on this machine (rule 182). GET: whether Daedalus moved this machine from Hermes's retired
 * dashboard to the gateway's Webapp, and on which port. POST {action:"link"}: a one-use link that opens it
 * (valid 60 seconds; when Hermes's Web Access sign-in is on, its address instead). POST {action:"move"}: try
 * the move now. Both POSTs are for this machine's own screen only: never the web front, Talos, a peer, the
 * connector or a person, because a link signs a browser in to Hermes, which can run commands here.
 */
export async function GET() {
  return Response.json({ webapp: webappMode(), port: webappPort(), state: readWebappState() });
}

export async function POST(req: Request) {
  if (!fromOwnScreen(req)) return Response.json({ error: "Hermes's Webapp opens only from Daedalus on this machine's own screen." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action === "link") {
    const r = await webappLink();
    return Response.json(r, { status: r.url ? 200 : 409 });
  }
  if (body.action === "move") {
    const s = await hermesWebappTick(true);
    return Response.json({ ok: s?.state === "moved", state: s }, { status: s ? 200 : 409 });
  }
  return Response.json({ error: "unknown action" }, { status: 400 });
}
