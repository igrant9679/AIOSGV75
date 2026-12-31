import { askPermission, decideFleet, pendingFleet, reviveFleet, revivePrompt, waitForDecision, type HookAsk, type PermissionRequest } from "@/lib/permissions";
import { actorOf } from "@/lib/people";
import { idsIn, missedSaid } from "@/lib/missedRules";
import { readAlertSettings } from "@/lib/sessionEvents";

export const dynamic = "force-dynamic";

/**
 * Permission prompts (lib/permissions.ts).
 *   GET                → requests waiting on every LAN machine (for the UI)
 *   GET ?wait=<id>     → the hook's long poll: { status, output } once decided (≤25 s per call)
 *   POST {payload,…}   → from the hook: { id, waitMs } to wait for, or { skip }
 *   POST {action:"decide", host, id, behavior:"allow"|"deny", always?, message?}
 *   POST {action:"revive", host, id}   say yes to a request one of the app's own runs made that nobody answered in
 *                                      time (GET's `missed`): the session is told to carry on, and the same ask is
 *                                      allowed once in the next hour → { ok, request, job }
 *   POST {action:"forget", host, id}   take a missed request off the list
 *                                      both also take ids: [several missed requests of one session]: the session is told once
 *   GET ?bypass=1                      every machine's Bypass permissions level (rule 111): { machines }
 *   POST {action:"bypass", host?, level:"off"|"reads"|"runs"|"all"}   change it here or on another machine (owner only; never
 *                                      through the web front; another machine must allow changes from the fleet)
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const wait = url.searchParams.get("wait");
  try {
    if (url.searchParams.get("bypass")) {
      const { bypassFleet } = await import("@/lib/permissionBypass");
      return Response.json({ machines: await bypassFleet() });
    }
    if (wait) {
      const r = await waitForDecision(wait);
      return r ? Response.json(r) : Response.json({ error: "unknown request" }, { status: 404 });
    }
    const [{ items, unreachable, missed }, settings] = await Promise.all([pendingFleet(), readAlertSettings()]);
    const now = Date.now();
    return Response.json({ items: items.map((i) => ({ ...i, leftMs: Math.max(0, i.expiresAt - now) })), unreachable, missed, mode: settings.permissions.mode, waitSeconds: settings.permissions.waitSeconds });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let body: HookAsk & { action?: string; host?: string; id?: string; behavior?: string; always?: boolean; message?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (body.action === "decide") {
      if (!body.id || (body.behavior !== "allow" && body.behavior !== "deny")) return Response.json({ error: "id and behavior required" }, { status: 400 });
      // the button isn't there for them; a lasting rule on a machine is the owner's (rule 312)
      if (body.always && (await actorOf(req)).role !== "owner") return Response.json({ error: "Only the owner can always allow something. Press Allow for this one time." }, { status: 403 });
      const r = await decideFleet(body.host ?? "", body.id, body.behavior, { always: body.always, message: body.message });
      return Response.json({ ok: true, request: r });
    }
    if (body.action === "bypass") {
      const actor = await actorOf(req);
      if (actor.role !== "owner") return Response.json({ error: "Only the owner changes Bypass permissions." }, { status: 403 });
      const { setBypass } = await import("@/lib/permissionBypass");
      const setting = await setBypass(body.host ?? "", (body as { level?: unknown }).level);
      return Response.json({ ok: true, setting });
    }
    if (body.action === "revive" || body.action === "forget") {
      const ids = idsIn(body);
      if (!ids.length) return Response.json({ error: "id or ids required" }, { status: 400 });
      const actor = await actorOf(req);
      if (actor.role === "viewer") return Response.json({ error: `${actor.name} can look but not approve (viewer).` }, { status: 403 });
      // rule 310: several steps of one session with one answer; what is gone already doesn't hold up the rest
      const done: PermissionRequest[] = [];
      const failed: string[] = [];
      for (const id of ids) {
        try {
          done.push(await reviveFleet(body.host ?? "", id, body.action, actor.role === "owner" ? undefined : actor.name));
        } catch (e) {
          if (ids.length === 1 || (!done.length && id === ids[ids.length - 1])) throw e;
          failed.push((e as Error).message);
        }
      }
      const said = missedSaid(body.action, done.length, failed);
      const r = done[done.length - 1];
      if (body.action === "forget") return Response.json({ ok: true, request: r, ...said });
      // tell the session; what it may do is what the run that asked was allowed (the job's own access), decided on its machine
      const { startJob, listJobs } = await import("@/lib/sessionActions");
      const was = r.jobId ? (await listJobs()).find((j) => j.id === r.jobId) : undefined;
      const mine = done.filter((x) => x.key === r.key); // a card's steps are one session's
      try {
        const job = await startJob({ mode: "reply", key: r.key, prompt: revivePrompt(...mine), access: was ? was.access : "edit", same: true, whenFree: true, origin: "you", ...(actor.role === "owner" ? {} : { by: actor.name }) } as Parameters<typeof startJob>[0]);
        return Response.json({ ok: true, request: r, job, ...said });
      } catch (e) {
        return Response.json({ ok: true, request: r, warning: `Approved, but the session couldn't be told to carry on: ${(e as Error).message}. Open it and reply yourself.` });
      }
    }
    return Response.json(await askPermission(body));
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    return Response.json({ error: (e as Error).message }, { status });
  }
}
