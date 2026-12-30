import os from "os";
import { cleanPilots, type PilotView } from "./autopilotViewRules";

/**
 * Rule 276: every machine's Autopilot runs, so the Inbox and the Board of any machine (and the phone) show them with Stop.
 * Each machine answers for its own (GET /peer/autopilot; an older one's 404 is ignored); what is done to one is done where it
 * runs, through the Workbench's own door (lib/codeApi.ts), which logs it on both ends.
 */
const F = globalThis as unknown as { __mcPilots?: { at: number; list: PilotView[] } };

export async function pilotsFleet(): Promise<PilotView[]> {
  const c = F.__mcPilots;
  if (c && Date.now() - c.at < 5_000) return c.list;
  const at = Date.now();
  const [{ clusterStatus }, { askMachines }, { pilotsHere }] = await Promise.all([import("./cluster"), import("./fleetAsk"), import("./autopilot")]);
  const others = ((await clusterStatus().catch(() => null))?.nodes ?? []).filter((n) => !n.self && n.online);
  const [mine, answers] = await Promise.all([pilotsHere(), askMachines<{ runs?: unknown }>("/peer/autopilot", others, { waitMs: 900, timeoutMs: 4_000, keepMs: 5 * 60_000 })]);
  const list = [...mine, ...answers.flatMap((a) => (a.value ? cleanPilots(a.value.runs, a.host, a.label) : []))].sort((a, b) => b.startedAt - a.startedAt);
  if (!F.__mcPilots || F.__mcPilots.at <= at) F.__mcPilots = { at, list };
  return list;
}

/** Something was just done to a run on that machine: what was known of it doesn't count any more. */
export async function forgetPilots(host?: string): Promise<void> {
  F.__mcPilots = undefined;
  if (host) (await import("./fleetAsk")).forgetAnswers(host);
}

/** Rule 278: how much of the plan a session works on is used now, from what every machine on that account knows; null: not known. */
export async function planOfSession(key: string): Promise<{ used: number; words: string; resetsAt?: number; at: number } | null> {
  const [{ sessionsSnapshot }, { mergeRemoteSessions }, { cleanWindows, mergeWindows, windowWords }] = await Promise.all([import("./sessions"), import("./sessionShare"), import("./planUseRules")]);
  const snap = await sessionsSnapshot();
  const { sessions, remote } = await mergeRemoteSessions(snap.sessions);
  const s = sessions.find((x) => x.key === key);
  if (!s) return null;
  const all = [{ host: os.hostname(), subs: snap.subscriptions }, ...remote.map((m) => ({ host: m.host, subs: m.subscriptions }))];
  const meter = all.find((m) => m.host === s.host)?.subs.find((x) => x.tool === s.tool);
  if (!meter?.account) return null;
  const now = Date.now();
  const w = mergeWindows(all.map((m) => cleanWindows(m.subs.find((x) => x.tool === s.tool && x.account === meter.account)?.windows)), now)[0];
  return w ? { used: w.used, words: windowWords(w.label), at: w.at, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) } : null;
}

/** Put a session on Autopilot until the owner stops it, on the machine that has it. */
export async function pilotSession(b: { key: string; say?: string; live?: boolean; keep?: number; answers?: number }): Promise<{ reply: string }> {
  const [{ sessionsSnapshot }, { mergeRemoteSessions }, { codeCall }] = await Promise.all([import("./sessions"), import("./sessionShare"), import("./codeApi")]);
  const { sessions, remote } = await mergeRemoteSessions((await sessionsSnapshot()).sessions);
  const s = sessions.find((x) => x.key === b.key);
  if (!s) throw Object.assign(new Error("That session isn't in the list any more."), { status: 404 });
  const here = s.host === os.hostname();
  const label = here ? "This machine" : (remote.find((r) => r.host === s.host)?.label ?? s.host);
  if (!here) {
    // an older version would take it for a run of 30 turns, on a branch of its own
    const { peerFetch } = await import("./peer");
    const can = await peerFetch<{ can?: unknown }>(s.host, "/peer/autopilot", { timeoutMs: 15_000, force: true }).catch((e: Error) => {
      if (/unknown peer endpoint|404/i.test(e.message)) return null;
      throw e;
    });
    if (!Array.isArray(can?.can) || !can.can.includes("until")) throw Object.assign(new Error(`${label} runs an older version that can't keep a session going until you stop it. Update it first (Fleet → Versions).`), { status: 409 });
    if (b.keep && !can.can.includes("keep")) throw Object.assign(new Error(`${label} runs an older version that can't leave you part of your plan. Update it first (Fleet → Versions), or choose Use all of it.`), { status: 409 });
  }
  const r = (await codeCall(here ? undefined : s.host, "autopilot-start", { folder: s.cwd, key: s.key, until: true, live: b.live === true, ...(b.keep ? { keep: b.keep } : {}), permitAuto: true, branch: false, ...(b.say ? { say: b.say } : {}), ...(b.answers ? { answers: b.answers } : {}) })) as { reply?: string };
  await forgetPilots(here ? undefined : s.host);
  return { reply: r.reply ?? "On Autopilot until you stop it." };
}
