import os from "os";
import { actorOf } from "@/lib/people";
import { startWatch, watchView } from "@/lib/windowWatch";
import { cleanSeconds } from "@/lib/windowWatchRules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HOST_RE = /^[\w.-]{1,64}$/;

/** Another machine's answer in words the owner can act on. */
function peerError(e: Error, label: string): string {
  if (/unknown peer endpoint/i.test(e.message)) return `${label} runs an older Daedalus without the window recorder. Update it in Fleet → Versions first.`;
  return e.message;
}

async function machines() {
  const { clusterStatus } = await import("@/lib/cluster");
  const nodes = (await clusterStatus()).nodes as { host: string; label?: string; online?: boolean; platform?: string }[];
  const list = nodes.map((n) => ({ host: n.host, label: n.label || n.host, online: n.online !== false, self: n.host === os.hostname(), windows: !n.platform || n.platform === "win32" }));
  return list.length ? list : [{ host: os.hostname(), label: os.hostname(), online: true, self: true, windows: process.platform === "win32" }];
}

/**
 * The window recorder (Fleet → "Windows popping up?", rule 89): for a few minutes it notes every window that
 * appears on a machine and, for terminal windows and message boxes, the programs that started at that moment
 * and what started them. It reads only; it changes nothing on the machine. The owner's alone.
 *
 * GET            → { machines, view } — this machine's recording: phase idle | running | done | failed | lost,
 *                  the report and its verdict in plain words (level quiet | found, headline, causes)
 * GET ?host=<computer name>   → the same for another of your machines (asked over the LAN, else the web front)
 * POST { action: "run", seconds?: 30-900 (default 180), host?: "<computer name>" }   start a recording there
 */
export async function GET(req: Request) {
  try {
    if ((await actorOf(req)).role !== "owner") return Response.json({ error: "The window recorder shows what runs on a machine: it is the owner's." }, { status: 403 });
    const host = new URL(req.url).searchParams.get("host") ?? "";
    const list = await machines();
    if (!host || host === os.hostname()) return Response.json({ machines: list, view: watchView() });
    if (!HOST_RE.test(host)) return Response.json({ error: "bad host" }, { status: 400 });
    const label = list.find((m) => m.host === host)?.label ?? host;
    try {
      const { peerFetch } = await import("@/lib/peer");
      return Response.json({ machines: list, view: await peerFetch(host, "/peer/window-watch", { timeoutMs: 10_000, force: true }) });
    } catch (e) {
      return Response.json({ machines: list, error: peerError(e as Error, label) }, { status: 502 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    if ((await actorOf(req)).role !== "owner") return Response.json({ error: "The window recorder shows what runs on a machine: it is the owner's." }, { status: 403 });
    const b = (await req.json().catch(() => ({}))) as { action?: string; seconds?: unknown; host?: unknown };
    if (b.action !== "run") return Response.json({ error: "unknown action" }, { status: 400 });
    const seconds = cleanSeconds(b.seconds);
    const host = typeof b.host === "string" ? b.host : "";
    if (!host || host === os.hostname()) {
      const r = startWatch(seconds, "here");
      return Response.json(r.ok ? { view: r.view } : { error: r.error, view: r.view }, { status: r.ok ? 200 : 409 });
    }
    if (!HOST_RE.test(host)) return Response.json({ error: "bad host" }, { status: 400 });
    const list = await machines();
    const label = list.find((m) => m.host === host)?.label ?? host;
    const { peerFetch } = await import("@/lib/peer");
    const { logRemote } = await import("@/lib/remoteLog");
    const id = `winwatch-${Date.now().toString(36)}-${host}`;
    try {
      const view = await peerFetch(host, "/peer/window-watch", { method: "POST", body: { seconds }, timeoutMs: 20_000, force: true });
      await logRemote({ id, dir: "out", host, hostLabel: label, from: os.hostname(), kind: "check", via: "lan", what: `Record which windows appear for ${seconds} seconds`, outcome: "sent" }).catch(() => {});
      return Response.json({ view });
    } catch (e) {
      return Response.json({ error: peerError(e as Error, label) }, { status: 502 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
