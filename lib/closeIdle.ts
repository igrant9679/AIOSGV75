/**
 * Rule 118: the owner closes a strained machine's idle Claude sessions from any machine, in one tap.
 *
 * 2026-12-08: Idris-2 (16 GB) ran 16 Claude processes at 100% CPU all afternoon. Its update and every question to it
 * timed out, and Health (rule 98) named the idle sessions but closing them meant finding each one by hand on that
 * machine. Each machine's heartbeat now carries its idle sessions (load.idleClaude); the Board turns a strained machine
 * into one item with "Close the idle sessions". Daedalus never closes a session by itself: only that button, pressed by
 * the owner, does. The machine that has the sessions judges each one again before closing it (still open, still idle
 * 2 h+, not a session a job of Daedalus's is running), and stops only that session's own process: the conversation is
 * kept on disk and can be opened again.
 */
import os from "os";
import { isIdleSession, SESSION_ID_RE } from "./claudeLoadRules";

export interface CloseResult {
  ok: true;
  said: string;
  closed: string[];
  skipped: { name: string; why: string }[];
}

const me = () => os.hostname();

/** On the machine that has them. */
export async function closeIdleLocal(ids: string[], now = Date.now()): Promise<CloseResult> {
  const wanted = [...new Set(ids.filter((x) => typeof x === "string" && SESSION_ID_RE.test(x)))].slice(0, 30);
  if (!wanted.length) throw Object.assign(new Error("Name the sessions to close."), { status: 400 });
  const { liveClaudeProcesses } = await import("./sessions");
  const { listJobs, killTree } = await import("./sessionActions");
  const live = await liveClaudeProcesses();
  const driven = new Set((await listJobs()).filter((j) => j.status === "running" || j.status === "queued").flatMap((j) => [j.sessionId, j.key?.replace(/^[a-z]+:/, "")]).filter(Boolean) as string[]);
  const closed: string[] = [];
  const skipped: { name: string; why: string }[] = [];
  for (const id of wanted) {
    const p = live.get(id);
    const name = (p?.name || "an unnamed session").slice(0, 60);
    if (!p) {
      skipped.push({ name: id.slice(0, 8), why: "already closed" });
      continue;
    }
    if (!isIdleSession(p, now)) {
      skipped.push({ name, why: "in use again" });
      continue;
    }
    if (driven.has(id)) {
      skipped.push({ name, why: "a request is running in it" });
      continue;
    }
    killTree(p.pid);
    closed.push(name);
  }
  const label = await import("./cluster").then((m) => m.readConfig()).then((c) => c.label || me()).catch(() => me());
  const left = skipped.filter((s) => s.why !== "already closed");
  const said = closed.length
    ? `Closed ${closed.length} idle session${closed.length === 1 ? "" : "s"} on ${label}. Their conversations are kept: open one again to carry on.${left.length ? ` Left open: ${left.map((s) => `${s.name} (${s.why})`).join(", ")}.` : ""}`
    : left.length
      ? `Nothing closed on ${label}: ${left.map((s) => `${s.name} (${s.why})`).join(", ")}.`
      : `Those sessions on ${label} were already closed.`;
  return { ok: true, said, closed, skipped };
}

/** From any machine: on this one, or asked of the machine that has the sessions (it judges them itself). */
export async function closeIdle(host: string, ids: string[], by?: string): Promise<CloseResult> {
  if (!host || host === me()) return closeIdleLocal(ids);
  const { peerFetch } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  const entry = { id: `close-idle-${Date.now().toString(36)}`, dir: "out" as const, host, from: me(), fromLabel: by, kind: "stop" as const, via: "lan" as const, what: `close ${ids.length} idle Claude session${ids.length === 1 ? "" : "s"}` };
  try {
    // a strained machine answers slowly: give it time
    const r = await peerFetch<CloseResult>(host, "/peer/close-idle", { body: { ids, by, id: entry.id }, timeoutMs: 60_000 });
    await logRemote({ ...entry, outcome: "accepted" });
    return { ok: true, said: typeof r.said === "string" ? r.said.slice(0, 600) : "Done.", closed: Array.isArray(r.closed) ? r.closed.slice(0, 30).map(String) : [], skipped: [] };
  } catch (e) {
    await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
    throw e;
  }
}
