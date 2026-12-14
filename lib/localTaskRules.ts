/**
 * Rule 168: a low-complexity task handed to a local model. Pure: tested by scripts/test-local-task.mjs.
 */

export interface LocalTaskMachine {
  host: string;
  label: string;
  self?: boolean;
  online: boolean;
  /** reached over the LAN (a machine reached only through the vault is slower to answer) */
  lan?: boolean;
  /** it takes requests from the other machines at all */
  accepts?: boolean;
  /** the local model it would use (its own choice); none = it has none to use */
  model?: string;
  /** whether it has the memory to load that model now; unknown = not said */
  fits?: boolean;
  /** this machine only: why its own model can't be used */
  why?: string;
  /** local tasks already waiting or running there (Ollama answers one at a time) */
  busy: number;
}

/**
 * The machine a local task goes to when none was named: this machine first (no hop, and its model is the one the
 * owner keeps loaded), else the first other machine that is on, takes requests, has a model that fits and is
 * free; the LAN before the vault. A busy machine is still chosen when nothing else can take it: the task waits
 * its turn there. Otherwise why not, in plain words.
 */
export function pickLocalTaskHost(machines: LocalTaskMachine[]): { host: string } | { why: string } {
  const can = (m: LocalTaskMachine) => m.online && !!m.model && m.fits !== false && (m.self || m.accepts !== false);
  const ok = machines.filter(can);
  const order = (a: LocalTaskMachine, b: LocalTaskMachine) => Number(a.busy > 0) - Number(b.busy > 0) || Number(!a.self) - Number(!b.self) || Number(a.lan === false) - Number(b.lan === false) || a.busy - b.busy || a.host.localeCompare(b.host);
  const best = [...ok].sort(order)[0];
  if (best) return { host: best.host };
  const me = machines.find((m) => m.self);
  const short = machines.filter((m) => m.online && !!m.model && m.fits === false).map((m) => m.label);
  if (short.length) return { why: `No machine has the free memory to load its local model right now (${short.join(", ")}).` };
  return { why: `No machine has a local model ready${me?.why ? ` (${me.label}: ${me.why})` : ""}.` };
}

/** How long a caller may wait for the answer in the same request: 10-95 s (the local door gives a call 110 s), 75 by default. */
export function localWaitMs(v: unknown): number {
  const n = Number(v);
  return (Number.isFinite(n) && n > 0 ? Math.min(95, Math.max(10, Math.round(n))) : 75) * 1000;
}

/** What the caller is told. `secs` is how long the model took, start to finish. */
export function localTaskAnswer(j: { id: string; status: string; hostLabel?: string; host?: string; reply?: string; error?: string; dispatch?: string; createdAt?: number; finishedAt?: number }, now: number): Record<string, unknown> {
  const on = j.hostLabel || j.host;
  if (j.status === "done") return { answer: j.reply ?? "", by: `the local model on ${on}${j.dispatch ? ` (${j.dispatch.split(" · ").pop()})` : ""}`, seconds: j.createdAt ? Math.max(1, Math.round(((j.finishedAt ?? now) - j.createdAt) / 1000)) : undefined, jobId: j.id };
  if (j.status === "error" || j.status === "expired") return { error: `The local model on ${on} couldn't do it: ${(j.error || "no answer came back").slice(0, 400)}`, jobId: j.id };
  return { working: true, jobId: j.id, note: `The local model on ${on} is still working. Read the answer later: daedalus_flow with track "job:${j.id}". Do not send the task again.` };
}
