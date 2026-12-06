import os from "os";
import { NextResponse } from "next/server";
import { wakeAdvice } from "@/lib/wakeRules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Wake-on-LAN (rule 94).
 * GET → { machines: [{ host, label, online, self, recorded, canWake, level, wake, powerCut, fixes }] }: every machine,
 *   what its own records say about waking it and about a power cut.
 * POST { host } → { ok, by, message }: wake a machine that is off. Sent from this machine when it is on the target's
 *   network, else through a machine that is (POST /peer/wake there). Names the machine only.
 */
export async function GET() {
  const { clusterStatus } = await import("@/lib/cluster");
  const { knownMachine, readWakeInfo } = await import("@/lib/wake");
  const nodes = (await clusterStatus()).nodes as { host: string; label?: string; online?: boolean; platform?: string }[];
  const list = nodes.length ? nodes : [{ host: os.hostname(), label: os.hostname(), online: true, platform: process.platform }];
  const machines = await Promise.all(
    list.map(async (n) => {
      const self = n.host === os.hostname();
      const w = self ? readWakeInfo() : (await knownMachine(n.host))?.wake ?? null;
      const a = wakeAdvice(w, n.platform || "win32");
      return { host: n.host, label: n.label || n.host, online: self || n.online === true, self, recorded: !!w?.adapters.length, ...a };
    }),
  );
  return NextResponse.json({ machines });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { host?: unknown };
  const host = String(body.host ?? "");
  if (!/^[\w.-]{1,64}$/.test(host)) return NextResponse.json({ error: "Name a machine." }, { status: 400 });
  const { wakeMachine } = await import("@/lib/wake");
  const r = await wakeMachine(host);
  const { logRemote } = await import("@/lib/remoteLog");
  await logRemote({ id: `wake-${Date.now().toString(36)}`, dir: "out", host, hostLabel: host, from: os.hostname(), kind: "wake", via: "lan", what: `Wake ${host}${r.by ? ` (sent by ${r.by})` : ""}`, outcome: r.ok ? "sent" : "refused", ...(r.ok ? {} : { reason: r.message.slice(0, 200) }) }).catch(() => {});
  return NextResponse.json(r, { status: r.ok ? 200 : 409 });
}
