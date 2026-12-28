import os from "os";
import { actorOf } from "@/lib/people";
import { lookNow, startWatch, watchView } from "@/lib/windowWatch";
import { cleanSeconds } from "@/lib/windowWatchRules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HOST_RE = /^[\w.-]{1,64}$/;

/** Another machine's answer in words the owner can act on. */
async function peerError(e: Error, label: string, host: string): Promise<string> {
  if (/unknown peer endpoint/i.test(e.message)) return `${label} runs an older Daedalus that can't do this yet. Update it in Fleet → Versions first.`;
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

/** One machine's screen at this moment (rule 252). Compiling the script takes a busy machine a while: 45 s. */
const LOOK_MS = 45_000;
const lookThere = async (host: string) => (await import("@/lib/peer")).peerFetch(host, "/peer/window-look", { timeoutMs: LOOK_MS, force: true });

/** Every Windows machine that is on looks at its own screen; one that can't answers { error } in its place. */
async function everyScreen(list: Machine[]): Promise<Record<string, unknown>> {
  const screens: Record<string, unknown> = {};
  await Promise.all(
    list
      .filter((m) => m.online && m.windows)
      .map(async (m) => {
        try {
          screens[m.host] = m.self ? await lookNow() : await lookThere(m.host);
        } catch (e) {
          screens[m.host] = { error: m.self ? (e as Error).message : await peerError(e as Error, m.label, m.host) };
        }
      }),
  );
  return screens;
}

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
 * The window recorder (Fleet → "Windows popping up?", rules 89, 252): which boxes are on a machine's screen now and
 * whose they are, or, for a few minutes, every window that appears there and, for terminal windows and message
 * boxes, the programs that started at that moment and what started them. It reads only; it changes nothing on the
 * machine and never reads what is in a window. The owner's alone.
 *
 * GET ?look=1    → { machines, screen: { look, say: { headline, lines: [{ text, note }], windows } } } — what is on this
 *                  machine's screen at this moment (add &host=<computer name> for another; takes a few seconds)
 * GET ?look=1&all=1 → { machines, screens: { <computer name>: screen | { error } } } — every Windows machine that is on
 * GET            → { machines, view } — this machine's recording: phase idle | running | done | failed | lost,
 *                  the report and its verdict in plain words (level quiet | found, headline, causes, boxes)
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
    const all = !!url.searchParams.get("all");
    if (url.searchParams.get("look")) {
      if (all) return Response.json({ machines: list, screens: await everyScreen(list) });
      if (host && !HOST_RE.test(host)) return Response.json({ error: "bad host" }, { status: 400 });
      const here = !host || host === os.hostname();
      try {
        return Response.json({ machines: list, screen: here ? await lookNow() : await lookThere(host) });
      } catch (e) {
        return Response.json({ machines: list, error: here ? (e as Error).message : await peerError(e as Error, list.find((m) => m.host === host)?.label ?? host, host) }, { status: 502 });
      }
    }
    if (all) return Response.json({ machines: list, views: await everyMachine(list, null) });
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
