import os from "os";
import { sameServer, type TestServer } from "./testServerRules";

/**
 * Rule 332: the owner stops a project's test server that holds much of a machine's memory, from any machine, in one tap.
 * Never by a timer or a rule: a session may be trying something out in it at this moment. The machine that runs it lists its
 * programs again first: only the same program (its number AND its start), only when it still is a test server of a project,
 * and never Daedalus. What it served is on disk; the session starts it again when it needs it.
 */
export interface StopServerResult {
  ok: true;
  said: string;
}
type Named = Pick<TestServer, "pid" | "born">;

const me = () => os.hostname();
const named = (s: unknown): Named => {
  const x = s as Partial<Named> | null;
  if (!x || !Number.isInteger(x.pid) || (x.pid as number) <= 4 || typeof x.born !== "number" || !(x.born > 0)) throw Object.assign(new Error("Say which test server to stop."), { status: 400 });
  return { pid: x.pid as number, born: x.born };
};

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** On the machine that runs it. `look`: take a new reading after it, so that the card goes at once and not with the next minute's. */
export async function stopServerLocal(server: unknown, look = true): Promise<StopServerResult> {
  const s = named(server);
  const { testServersHere, sampleLoad } = await import("./machineLoad");
  const label = await import("./cluster").then((m) => m.readConfig()).then((c) => c.label || me()).catch(() => me());
  const now = await testServersHere();
  if (!now) throw Object.assign(new Error(`${label} couldn't list its programs just now, so nothing was stopped. Try again in a minute.`), { status: 503 });
  const at = now.find((x) => sameServer(x, s));
  if (!at) return { ok: true, said: `That test server on ${label} isn't running any more.` };
  const { killTree } = await import("./runners");
  killTree(at.pid);
  for (let i = 0; i < 40 && alive(at.pid); i++) await new Promise((done) => setTimeout(done, 250));
  if (alive(at.pid)) throw Object.assign(new Error(`${label} couldn't stop the test server of “${at.project}”. It is program number ${at.pid} in its Task Manager.`), { status: 500 });
  if (look) void sampleLoad().catch(() => {});
  return { ok: true, said: `Stopped the test server of “${at.project}” on ${label}: ${at.gb} GB is free again. The session starts it again when it needs it.` };
}

/** From any machine: on this one, or asked of the machine that runs it. */
export async function stopServer(host: string, server: unknown, by?: string): Promise<StopServerResult> {
  if (!host || host === me()) return stopServerLocal(server);
  const s = named(server);
  const { peerFetch } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  const entry = { id: `stop-server-${Date.now().toString(36)}`, dir: "out" as const, host, from: me(), fromLabel: by, kind: "stop" as const, via: "lan" as const, what: "stop a project's test server" };
  try {
    // a machine short of memory answers slowly
    const r = await peerFetch<StopServerResult>(host, "/peer/stop-server", { body: { server: s, by, id: entry.id }, timeoutMs: 60_000 });
    await logRemote({ ...entry, outcome: "accepted" });
    return { ok: true, said: typeof r.said === "string" ? r.said.slice(0, 400) : "Stopped." };
  } catch (e) {
    await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
    throw e;
  }
}
