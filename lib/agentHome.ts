import crypto from "crypto";
import os from "os";

/**
 * Rules 143-146: the owner's agents (site health, meeting prep, spend, client pulse) live on ONE machine, the agents'
 * home (`keyHome`: the Work home, Legion7, else the master), like the email agent and the website watcher. Every
 * other machine's page is answered there over the LAN only (calendar addresses and mail data must not go through the
 * web front's relay), through the same peer doors as Talos: /peer/talos-get for reads, /peer/talos-call for changes
 * (the home applies its own "changes from my other machines" setting and both ends log it).
 */
export interface AgentHome {
  host: string;
  label: string;
  isThis: boolean;
}

export async function agentHome(): Promise<AgentHome> {
  const k = await (await import("./keyHome")).keyHome().catch(() => null);
  return k ? { host: k.host, label: k.label, isThis: k.isThis } : { host: os.hostname(), label: os.hostname(), isThis: true };
}

/** A home on older code answers 404 with a whole page: say what that means. */
export function homeError(e: unknown, home: { label: string }, what: string): string {
  const m = String((e as Error)?.message ?? e).trim();
  return /^(HTTP )?404\b/.test(m) || /<!DOCTYPE/i.test(m) ? `${home.label} doesn't have ${what} yet (it runs an older version of Daedalus): update it in Fleet → Versions.` : m.slice(0, 400);
}

export async function homeGet(home: AgentHome, apiPath: string, timeoutMs = 30_000): Promise<Record<string, unknown>> {
  const { peerFetch } = await import("./peer");
  return (await peerFetch(home.host, `/peer/talos-get?path=${encodeURIComponent(apiPath)}`, { timeoutMs, force: true, lanOnly: true })) as Record<string, unknown>;
}

export async function homePost(home: AgentHome, apiPath: string, body: unknown, summary: string): Promise<unknown> {
  const [{ peerFetch }, { logRemote }, { readConfig }] = await Promise.all([import("./peer"), import("./remoteLog"), import("./cluster")]);
  const id = crypto.randomBytes(6).toString("hex");
  const label = (await readConfig().catch(() => null))?.label || os.hostname();
  await logRemote({ id: `talos-${id}`, dir: "out", host: home.host, hostLabel: home.label, from: os.hostname(), fromLabel: label, kind: "talos", via: "lan", what: summary.slice(0, 300), outcome: "sent" }).catch(() => {});
  return peerFetch(home.host, "/peer/talos-call", { body: { id, method: "POST", path: apiPath, body, summary }, timeoutMs: 120_000, force: true, lanOnly: true });
}

/**
 * The whole route pattern: owner only; at the home run it here, elsewhere ask the home. `local(req)` handles a GET or
 * POST on the home itself. `what` names the agent for the "update it" message.
 */
export function agentRoute(o: { api: string; what: string; get: (q: URLSearchParams) => Promise<unknown>; post: (b: Record<string, unknown>, req: Request) => Promise<unknown>; atMachineOnly?: string[]; atHomeScreenOnly?: string[] }) {
  const ownerOnly = async (req: Request) => {
    const { actorOf } = await import("./people");
    const me = await actorOf(req);
    return me.role === "owner" ? null : Response.json({ error: `${o.what[0].toUpperCase()}${o.what.slice(1)} is the owner's alone.` }, { status: 403 });
  };
  const fail = (e: unknown, home: AgentHome) => Response.json({ error: homeError(e, home, o.what), home }, { status: (e as { status?: number }).status ?? 502 });
  return {
    async GET(req: Request) {
      const no = await ownerOnly(req);
      if (no) return no;
      const q = new URL(req.url).searchParams;
      q.delete("have"); // rule 286 is between this machine and the page
      const { answerParts } = await import("./answerParts");
      const home = await agentHome();
      try {
        if (!q.get("local") && !home.isThis) {
          q.set("local", "1");
          const r = await homeGet(home, `${o.api}?${q}`, q.get("ask") ? 100_000 : 30_000); // an agent's answer (rule 149) is a model call
          if (typeof r?.error === "string") return fail(new Error(r.error), home);
          return answerParts(req, { ...r, home });
        }
        return answerParts(req, { home, ...((await o.get(q)) as object) });
      } catch (e) {
        return fail(e, home);
      }
    },
    async POST(req: Request) {
      const no = await ownerOnly(req);
      if (no) return no;
      const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (o.atMachineOnly?.includes(String(b.action)) && req.headers.get("x-mc-web-front") === "1")
        return Response.json({ error: "For your safety this is added on one of your machines' own screens, not through the web front." }, { status: 403 });
      const home = await agentHome();
      // a secret typed for the home (rule 169's site account) is never carried there: it is typed AT the home
      if (o.atHomeScreenOnly?.includes(String(b.action))) {
        const { fromOwnScreen } = await import("./testerLogins");
        if (!home.isThis || !fromOwnScreen(req)) return Response.json({ error: `For your safety this is typed at ${home.label}'s own screen (the agents' home), never sent from another machine or the web front.`, home }, { status: 403 });
      }
      try {
        if (!new URL(req.url).searchParams.get("local") && !home.isThis) return Response.json(await homePost(home, `${o.api}?local=1`, b, `${o.what}: ${String(b.action ?? "?")}`));
        return Response.json((await o.post(b, req)) ?? { ok: true });
      } catch (e) {
        return fail(e, home);
      }
    },
  };
}
