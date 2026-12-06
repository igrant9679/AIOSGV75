import os from "os";
import { actorOf } from "@/lib/people";
import { startWatch, watchView } from "@/lib/windowWatch";
import { cleanSeconds } from "@/lib/windowWatchRules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HOST_RE = /^[\w.-]{1,64}$/;

/** Another machine's answer in words the owner can act on. */
async function peerError(e: Error, label: string, host: string): Promise<string> {
  if (/unknown peer endpoint/i.test(e.message)) return `${label} runs an older Daedalus without the window recorder. Update it in Fleet → Versions first.`;
  const peer = await import("@/lib/peer");
  // off, away from the home network, or just not answering: said in words (rule 80)
  if (e instanceof peer.PeerUnavailable) return peer.explainUnreachable(host, e.message).catch(() => e.message);
  return e.message;
}

async function machines() {
  const { clusterStatus } = await import("@/lib/cluster");
  const nodes = (await clusterStatus()).nodes as { host: string; label?: string; online?: boolean; platform?: string }[];
  const list = nodes.map((n) => ({ host: n.host, label: n.label || n.host, online: n.online !== false, self: n.host === os.hostname(), windows: !n.platform || n.platform === "win32" }));
  return list.length ? list : [{ host: os.hostname(), label: os.hostname(), online: true, self: true, windows: process.platform === "win32" }];
}

type Machine = Awaited<ReturnType<typeof machines>>[number];

/**
 * Every Windows machine that is on, asked at the same time: its recording (seconds null), or start one there.
 * A machine that refuses or can't be asked gets { error } in its place; the others are not held up by it.
 */
async function everyMachine(list: Machine[], seconds: number | null): Promise<Record<string, unknown>> {
  const { peerFetch } = await import("@/lib/peer");
  const { logRemote } = await import("@/lib/remoteLog");
  const views: Record<string, unknown> = {};
  await Promise.all(
    list.map(async (m) => {
      if (!m.online || !m.windows) return;
      try {
        if (m.self) {
          // one already running here is not an error: its view says so
          views[m.host] = seconds === null ? watchView() : startWatch(seconds, "here").view;
          return;
        }
        if (seconds === null) {
          views[m.host] = await peerFetch(m.host, "/peer/window-watch", { timeoutMs: 10_000, force: true });
          return;
        }
        views[m.host] = await peerFetch(m.host, "/peer/window-watch", { method: "POST", body: { seconds }, timeoutMs: 20_000, force: true });
        await logRemote({ id: `winwatch-${Date.now().toString(36)}-${m.host}`, dir: "out", host: m.host, hostLabel: m.label, from: os.hostname(), kind: "check", via: "lan", what: `Record which windows appear for ${seconds} seconds`, outcome: "sent" }).catch(() => {});
      } catch (e) {
        views[m.host] = { error: await peerError(e as Error, m.label, m.host) };
      }
    }),
  );
  return views;
}

/**
 * The window recorder (Fleet → "Windows popping up?", rule 89): for a few minutes it notes every window that
 * appears on a machine and, for terminal windows and message boxes, the programs that started at that moment
 * and what started them. It reads only; it changes nothing on the machine. The owner's alone.
 *
 * GET            → { machines, view } — this machine's recording: phase idle | running | done | failed | lost,
 *                  the report and its verdict in plain words (level quiet | found, headline, causes)
 * GET ?host=<computer name>   → the same for another of your machines (asked over the LAN, else the web front)
 * GET ?all=1     → { machines, views: { <computer name>: view | { error } } } — every Windows machine that is on
 * POST { action: "run", seconds?: 30-900 (default 180), host?: "<computer name>" }   start a recording there
 * POST { action: "run", seconds?, all: true }   start one on every Windows machine that is on → { machines, views }
 */
export async function GET(req: Request) {
  try {
    if ((await actorOf(req)).role !== "owner") return Response.json({ error: "The window recorder shows what runs on a machine: it is the owner's." }, { status: 403 });
    const url = new URL(req.url);
    const host = url.searchParams.get("host") ?? "";
    const list = await machines();
    if (url.searchParams.get("all")) return Response.json({ machines: list, views: await everyMachine(list, null) });
    if (!host || host === os.hostname()) return Response.json({ machines: list, view: watchView() });
    if (!HOST_RE.test(host)) return Response.json({ error: "bad host" }, { status: 400 });
    const label = list.find((m) => m.host === host)?.label ?? host;
    try {
      const { peerFetch } = await import("@/lib/peer");
      return Response.json({ machines: list, view: await peerFetch(host, "/peer/window-watch", { timeoutMs: 10_000, force: true }) });
    } catch (e) {
      return Response.json({ machines: list, error: await peerError(e as Error, label, host) }, { status: 502 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    if ((await actorOf(req)).role !== "owner") return Response.json({ error: "The window recorder shows what runs on a machine: it is the owner's." }, { status: 403 });
    const b = (await req.json().catch(() => ({}))) as { action?: string; seconds?: unknown; host?: unknown; all?: unknown };
    if (b.action !== "run") return Response.json({ error: "unknown action" }, { status: 400 });
    const seconds = cleanSeconds(b.seconds);
    if (b.all === true) {
      const list = await machines();
      return Response.json({ machines: list, views: await everyMachine(list, seconds) });
    }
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
      return Response.json({ error: await peerError(e as Error, label, host) }, { status: 502 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
