import os from "os";
import { answerParts } from "@/lib/answerParts";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * The tester (rule 157), on each machine: the Autopilot runs here with things to test, the batches it ran, the apps it
 * tests and the saved test sign-ins (names and sites only). `host` asks another machine (LAN, its own settings apply).
 * GET [?host=]                                  → { settings, logins[], runs[], batches[], running, browser, machines[] }
 * GET ?shot=<batch>/<file.png>                  a screenshot the tester took here
 * POST { action: "run", runId }                 test a run's open items now (one that goes on: where rule 308 allows it)
 * POST { action: "settings", settings: { auto?, model?, minutes?, preview?, perDay? } }
 * POST { action: "app-save", app: { id?, name, url, match, loginId?, live? } } | { action: "app-remove", id }
 * POST { action: "login-save", label, site, username, password, id? } | { action: "login-remove", id }
 *   (this machine's own screen only: never the web front, Talos, another machine or a session)
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const shot = q.get("shot");
  if (shot) {
    const [batch, file] = shot.split("/");
    const buf = await (await import("@/lib/tester")).testerShot(batch ?? "", file ?? "");
    return buf ? new Response(new Uint8Array(buf), { headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" } }) : new Response("Not found", { status: 404 });
  }
  const host = q.get("host");
  try {
    if (host && host !== os.hostname() && !q.get("local")) {
      const { peerFetch } = await import("@/lib/peer");
      const r = (await peerFetch(host, `/peer/talos-get?path=${encodeURIComponent("/api/tester?local=1")}`, { timeoutMs: 30_000, force: true, lanOnly: true })) as Record<string, unknown>;
      if (typeof r?.error === "string") throw new Error(r.error);
      return answerParts(req, { ...r, host, remote: true, machines: await machines() });
    }
    const v = await (await import("@/lib/tester")).testerView();
    return answerParts(req, { ...v, host: os.hostname(), machines: q.get("local") ? [] : await machines() });
  } catch (e) {
    const m = String((e as Error).message ?? e);
    return Response.json({ error: /^(HTTP )?404\b/.test(m) || /<!DOCTYPE/i.test(m) ? "That machine doesn't have the tester yet: update it in Fleet → Versions." : m.slice(0, 300), machines: await machines() }, { status: 502 });
  }
}

async function machines(): Promise<{ host: string; label: string; online: boolean; self: boolean }[]> {
  try {
    const { clusterStatus } = await import("@/lib/cluster");
    return (await clusterStatus()).nodes.map((n) => ({ host: n.host, label: n.label || n.host, online: n.online, self: n.self }));
  } catch {
    return [{ host: os.hostname(), label: os.hostname(), online: true, self: true }];
  }
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const host = typeof b.host === "string" ? b.host : "";
  try {
    if (host && host !== os.hostname()) {
      if (b.action === "login-save" || b.action === "login-remove") return Response.json({ error: "A test account's sign-in is saved on that machine's own screen, so the password never travels." }, { status: 403 });
      const { homePost } = await import("@/lib/agentHome");
      const label = ((await machines()).find((m) => m.host === host)?.label) ?? host;
      const { host: _h, ...rest } = b;
      return Response.json(await homePost({ host, label, isThis: false }, "/api/tester", rest, `tester: ${String(b.action ?? "?")}`));
    }
    return Response.json((await (await import("@/lib/tester")).testerPost(b, req)) ?? { ok: true });
  } catch (e) {
    return Response.json({ error: String((e as Error).message ?? e).slice(0, 400) }, { status: (e as { status?: number }).status ?? 400 });
  }
}
