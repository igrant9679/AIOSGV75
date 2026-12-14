import os from "os";
import { localChoice, localModelFits, servedLocalModel } from "./localModel";
import { pickLocalTaskHost, type LocalTaskMachine } from "./localTaskRules";

/**
 * Rule 168: where a low-complexity task for a local model runs when the request names no machine: this machine
 * when it has one it may use and the memory to load it, else another machine that lends its own (rule 42).
 * The rules are pure (lib/localTaskRules.ts); this gathers what they need.
 */
export async function chooseLocalHost(): Promise<{ host: string } | { why: string }> {
  const me = os.hostname();
  const { listJobs } = await import("./sessionActions");
  const { mergeRemoteSessions } = await import("./sessionShare");
  const [jobs, remote, pref] = await Promise.all([listJobs(), mergeRemoteSessions([]).then((x) => x.remote).catch(() => []), localChoice()]);
  const busy = (host: string) => jobs.filter((j) => j.mode === "local" && (j.host ?? me) === host && (j.status === "queued" || j.status === "sent" || j.status === "running")).length;
  const mine = pref === false ? null : await servedLocalModel(typeof pref === "string" ? pref : undefined);
  const fit = mine ? await localModelFits(mine) : null;
  const machines: LocalTaskMachine[] = [
    { host: me, label: me, self: true, online: true, model: mine?.model, fits: fit ? fit.ok : undefined, why: pref === false ? "its local model is switched off for this" : !mine ? "no local model is running here" : fit && !fit.ok ? fit.why : undefined, busy: busy(me) },
    ...remote.map((r): LocalTaskMachine => ({ host: r.host, label: r.label, online: !r.stale, lan: r.via !== "vault", accepts: r.acceptsReplies !== "off", model: r.localModel?.model, fits: r.localModel?.fits, busy: busy(r.host) })),
  ];
  return pickLocalTaskHost(machines);
}
