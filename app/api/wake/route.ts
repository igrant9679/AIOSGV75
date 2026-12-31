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
 * Each machine also carries `sleep` {level, text, mode, self-only}: whether Daedalus keeps it awake while plugged in (rule 184),
 * and `cutSleep` {level, text} | null: a sleep a power cut caused this week (on battery its sleep timer had run out).
 * and `stopped` {level, text} | null: Daedalus's own server stopped by itself there this week, when and why (rule 298).
 * POST { action: "keep-awake", mode: "auto" | "on" | "off" } → { mode, state }: THIS machine's choice. Auto keeps the
 *   Work home, the primary and the backup awake while plugged in; the screen can still turn off; no Windows setting changes.
 */
export async function GET() {
  const { clusterStatus } = await import("@/lib/cluster");
  const { knownMachine, readWakeInfo } = await import("@/lib/wake");
  const { keepAwakeState } = await import("@/lib/keepAwake");
  const { cleanKeepAwake, keepAwakeText } = await import("@/lib/keepAwakeRules");
  const { cleanPower, powerCutSleep, serverSummary } = await import("@/lib/restartRules");
  const { readPowerInfo } = await import("@/lib/restarts");
  const nodes = (await clusterStatus()).nodes as { host: string; label?: string; online?: boolean; platform?: string; keepAwake?: unknown; power?: unknown }[];
  const list = nodes.length ? nodes : [{ host: os.hostname(), label: os.hostname(), online: true, platform: process.platform }];
  const machines = await Promise.all(
    list.map(async (n) => {
      const self = n.host === os.hostname();
      const w = self ? readWakeInfo() : (await knownMachine(n.host))?.wake ?? null;
      const a = wakeAdvice(w, n.platform || "win32");
      const ka = self ? keepAwakeState() : cleanKeepAwake(n.keepAwake);
      const said = self && !ka ? { level: "info" as const, text: "Sleep: Daedalus is still starting here; this shows within a minute." } : keepAwakeText(ka, (self ? process.platform : n.platform) || "win32");
      const sleep = { ...said, mode: ka?.mode ?? (self ? (await import("@/lib/keepAwake")).readMode() : null) };
      // a sleep a power cut caused this week (its own System log, carried in its heartbeat)
      const power = self ? readPowerInfo() : cleanPower(n.power);
      const cutSleep = powerCutSleep(power, { keptOnBattery: !!ka?.want }) ?? null;
      const last = power?.stops?.[power.stops.length - 1];
      const st = last && Date.now() - last.back < 7 * 86_400_000 ? serverSummary(power) : undefined;
      const stopped = st ? { level: st.level === "ok" ? ("info" as const) : ("warn" as const), text: st.text } : null;
      return { host: n.host, label: n.label || n.host, online: self || n.online === true, self, recorded: !!w?.adapters.length, ...a, sleep, cutSleep, stopped };
    }),
  );
  return NextResponse.json({ machines });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { host?: unknown; action?: unknown; mode?: unknown };
  if (body.action === "keep-awake") {
    const { KEEP_AWAKE_MODES } = await import("@/lib/keepAwakeRules");
    if (!KEEP_AWAKE_MODES.includes(body.mode as "auto")) return NextResponse.json({ error: "mode must be auto, on or off" }, { status: 400 });
    const { saveMode, keepAwakeTick, keepAwakeState } = await import("@/lib/keepAwake");
    saveMode(body.mode as "auto");
    await keepAwakeTick();
    return NextResponse.json({ mode: body.mode, state: keepAwakeState() });
  }
  const host = String(body.host ?? "");
  if (!/^[\w.-]{1,64}$/.test(host)) return NextResponse.json({ error: "Name a machine." }, { status: 400 });
  const { wakeMachine } = await import("@/lib/wake");
  const r = await wakeMachine(host);
  const { logRemote } = await import("@/lib/remoteLog");
  await logRemote({ id: `wake-${Date.now().toString(36)}`, dir: "out", host, hostLabel: host, from: os.hostname(), kind: "wake", via: "lan", what: `Wake ${host}${r.by ? ` (sent by ${r.by})` : ""}`, outcome: r.ok ? "sent" : "refused", ...(r.ok ? {} : { reason: r.message.slice(0, 200) }) }).catch(() => {});
  return NextResponse.json(r, { status: r.ok ? 200 : 409 });
}
