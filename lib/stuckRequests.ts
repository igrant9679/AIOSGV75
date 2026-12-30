/**
 * Rule 117: a request nothing is going to start (rule 116) is listed on EVERY machine's Board, not only the one that
 * sent it. The phone is told by the MASTER's Board (inboxPushTick), so a request sent from Raider18 that stuck reached
 * Raider18's Inbox and never the phone. Each machine answers for its own requests (GET /peer/stuck); the buttons act on
 * the machine that sent it (POST /peer/stuck), which applies rule 115/116's own checks (never a running one).
 * Same shape as lib/permissions.ts pendingFleet: the LAN (or the web front) with a short timeout, an older machine's 404
 * ignored, cached briefly because the Board is asked every 15 s.
 */
import os from "os";
import { cleanStuck, stallWhy, stuckForOwner, type StuckRequest } from "./hubFollowRules";
import { isSelfTestJob } from "./selfTestRules";

export type { StuckRequest };

const me = () => os.hostname();
const text = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** This machine's own requests that nothing is starting. */
export async function stuckLocal(now = Date.now()): Promise<StuckRequest[]> {
  const { listJobs } = await import("./sessionActions");
  const { readConfig } = await import("./cluster");
  const cfg = await readConfig().catch(() => null);
  const label = cfg?.label || me();
  return (await listJobs())
    .filter((j) => stuckForOwner(j, now) && !isSelfTestJob(j)) // the daily self-test reports its own unanswered tasks (rule 167)
    .slice(0, 20)
    .map((j) => ({
      id: j.id,
      from: me(),
      fromLabel: label,
      hostLabel: j.hostLabel || j.host,
      mode: j.mode as "new" | "reply",
      title: text(j.title ?? j.prompt, 140) || "A request",
      why: stallWhy(j.hostLabel || j.host, j, Math.round((now - (j.createdAt ?? now)) / 60_000)),
      prompt: text(j.prompt, 300) || undefined,
      createdAt: j.createdAt ?? now,
      tool: j.tool,
      agentLabel: j.agentLabel,
    }));
}

const G = globalThis as unknown as { __mcStuckFleet?: { at: number; items: StuckRequest[] } };

/** Every machine's stuck requests (this one's included). */
export async function stuckFleet(): Promise<StuckRequest[]> {
  const c = G.__mcStuckFleet;
  if (c && Date.now() - c.at < 10_000) return c.items;
  const { clusterStatus } = await import("./cluster");
  const { askMachines } = await import("./fleetAsk");
  const st = await clusterStatus().catch(() => null);
  const others = (st?.nodes ?? []).filter((n) => !n.self && n.online);
  const remote = (await askMachines<{ items?: unknown }>("/peer/stuck", others, { waitMs: 900, timeoutMs: 2_000, keepMs: 5 * 60_000 })).map((a) => (a.value ? cleanStuck(a.value.items, a.host) : []));
  const items = [...(await stuckLocal()), ...remote.flat()].sort((a, b) => a.createdAt - b.createdAt);
  G.__mcStuckFleet = { at: Date.now(), items };
  return items;
}

export type StuckAction = "relocate" | "stop";

/** Send it to another machine, or stop it, on the machine that sent it. */
export async function actOnStuck(from: string, id: string, what: StuckAction, by?: string): Promise<{ ok: true; said: string }> {
  G.__mcStuckFleet = undefined;
  if (!from || from === me()) return actLocal(id, what);
  const { forgetAnswers } = await import("./fleetAsk");
  const { peerFetch } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  const entry = { id: `stuck-${id.slice(0, 60)}`, dir: "out" as const, host: from, from: me(), fromLabel: by, kind: (what === "stop" ? "stop" : "new") as "stop" | "new", via: "lan" as const, what: `${what === "stop" ? "stop" : "send elsewhere"} a request that hadn't started` };
  try {
    const r = await peerFetch<{ said?: string }>(from, "/peer/stuck", { body: { id, action: what, by }, timeoutMs: 40_000 }).finally(() => {
      G.__mcStuckFleet = undefined;
      forgetAnswers(from); // what it said before this doesn't count any more (rule 265)
    });
    await logRemote({ ...entry, outcome: "accepted" });
    return { ok: true, said: text(r.said, 200) || "Done." };
  } catch (e) {
    await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
    throw e;
  }
}

/** On the machine that sent it: only a request this machine sent that still isn't started. */
export async function actLocal(id: string, what: StuckAction): Promise<{ ok: true; said: string }> {
  const { listJobs, startJob } = await import("./sessionActions");
  const j = (await listJobs()).find((x) => x.id === id);
  if (!j) throw Object.assign(new Error("That request isn't in the list any more."), { status: 404 });
  if (j.requestedBy) throw Object.assign(new Error("Another machine sent that request: act on it there."), { status: 409 });
  if (j.status !== "sent" && j.status !== "queued") throw Object.assign(new Error(j.status === "running" ? "It has started." : `It is ${j.status}.`), { status: 409 });
  if (what === "stop") {
    // the machine it waits on is often the one not answering: take it back first (a vault request still in its folder
    // is simply removed, rule 115); only when that can't be done is a stop sent, as for any running job
    const { withdrawJob } = await import("./sessionActions");
    const w = await withdrawJob(j.id, "Stopped by you before it started.");
    if (w.withdrawn) return { ok: true, said: "Stopped before it started." };
    if (/started/i.test(w.reason ?? "")) throw Object.assign(new Error("It has started: stop it from the Board's running list."), { status: 409 });
    const s = await startJob({ mode: "stop", jobId: j.id, access: "answer" } as Parameters<typeof startJob>[0]);
    if (s.status === "error") throw Object.assign(new Error(`${w.reason ?? ""} ${s.error || "It couldn't be stopped."}`.trim()), { status: 409 });
    return { ok: true, said: "Asked it to stop." };
  }
  const { moveJob } = await import("./autoMove");
  const r = await moveJob(j, { manual: true });
  if (!r.moved) throw Object.assign(new Error(r.reason || "It couldn't be moved."), { status: 409 });
  return { ok: true, said: `Sent to ${r.moved.hostLabel || r.moved.host}. Flow follows it there.` };
}
