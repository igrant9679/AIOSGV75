import crypto from "crypto";
import os from "os";
import { cleanRemoteSchedules, type ScheduleHome } from "./scheduleRules";
import type { Schedule } from "./schedules";

/**
 * Schedules run on the master only, from the master's own list (rule 91). On any other machine the pages show
 * the master's list, read from it, and send changes to it: this file is the reading and the sending.
 * A change travels the way a confirmed Talos card does (POST /peer/talos-call): the master applies its own
 * "changes from my other machines" setting and both ends log it (Fleet → Remote actions).
 */

/** Is this machine the one that runs schedules, and if not, which is? */
export async function scheduleHome(): Promise<ScheduleHome> {
  const { isMasterNow, clusterStatus } = await import("./cluster");
  // on any doubt this machine runs its own, as the scheduler itself does (clusterTick().catch(() => true))
  if (await isMasterNow().catch(() => true)) return { runsHere: true, master: null };
  const st = await clusterStatus().catch(() => null);
  const host = typeof st?.master === "string" && st.master ? st.master : null;
  if (!host || host === os.hostname()) return { runsHere: false, master: null };
  const node = (st?.nodes as { host: string; label?: string }[] | undefined)?.find((n) => n.host === host);
  return { runsHere: false, master: { host, label: node?.label || host } };
}

/**
 * The schedules that RUN, for a report or an answer: this machine's own when it is the master, else the master's.
 * Empty when the master can't be read: a report that shows this machine's leftovers as live is worse than a gap.
 */
export async function runningSchedules(): Promise<Schedule[]> {
  const home = await scheduleHome();
  if (home.runsHere) return (await import("./schedules")).listSchedules();
  if (!home.master) return [];
  const there = await schedulesThere(home.master.host);
  return "error" in there ? [] : (there.schedules as unknown as Schedule[]);
}

/** The name of one of the master's schedules, from the list just read (for the log line: an id says nothing). */
export function nameThere(host: string, id: string): string {
  const v = seen.get(host)?.value;
  const s = v && "schedules" in v ? v.schedules.find((x) => x.id === id) : null;
  return s && typeof s.title === "string" && s.title ? `"${s.title.slice(0, 60)}"` : id;
}

type There = { schedules: Record<string, unknown>[]; /** whose clock its times are */ zone?: string } | { error: string };
// A read of another machine, kept for a moment: three pages and the attention list ask every 10-15 seconds.
// Not data/*.json (rule 1): each part of the app keeps its own copy and each expires. A failure is kept for less.
const seen = new Map<string, { at: number; value: There }>();
const FRESH_MS = 30_000;
const FAILED_MS = 12_000;
/** goes up with every change sent: a read that was on its way already brings the list from before it, and isn't kept */
let sent = 0;

/** The master's schedules, read from the master. Never throws: the answer is the list or the reason. */
export async function schedulesThere(host: string, opts: { fresh?: boolean } = {}): Promise<There> {
  const had = seen.get(host);
  if (had && !opts.fresh && Date.now() - had.at < ("error" in had.value ? FAILED_MS : FRESH_MS)) return had.value;
  const before = sent;
  const peer = await import("./peer");
  let value: There;
  try {
    // local=1: that machine's own list and nothing else, whatever it thinks of who the master is
    const raw = await peer.peerFetch<unknown>(host, `/peer/talos-get?path=${encodeURIComponent("/api/schedules?local=1")}`, { timeoutMs: 12_000 });
    const list = cleanRemoteSchedules(raw);
    const zone = (raw as { zone?: unknown }).zone;
    value = list ? { schedules: list, ...(typeof zone === "string" && /^[\w+/-]{1,60}$/.test(zone) ? { zone } : {}) } : { error: "It answered with something that isn't a list of schedules." };
  } catch (e) {
    const { midUpdateError } = await import("./versionWatchRules");
    const m = (e as Error).message;
    value = { error: e instanceof peer.PeerUnavailable ? await peer.explainUnreachable(host, m).catch(() => m) : (midUpdateError(m) ?? m).slice(0, 300) };
  }
  if (sent === before) seen.set(host, { at: Date.now(), value });
  return value;
}

/**
 * Carry out a change to a schedule on the master. `host` is what the page was showing when the owner clicked:
 * if the master has moved since, nothing is sent, because the list they were looking at is no longer the one that runs.
 */
export async function changeScheduleThere(host: string, method: "POST" | "PATCH" | "DELETE", apiPath: string, body: unknown, summary: string): Promise<unknown> {
  const home = await scheduleHome();
  if (home.runsHere) throw Object.assign(new Error("This machine has just become the master, so its own list is the one that runs now. Reload the page."), { status: 409 });
  if (!home.master || home.master.host !== host) throw Object.assign(new Error(`The master is ${home.master?.label ?? "not known"} now, not the machine this page was showing. Reload the page.`), { status: 409 });
  const { peerFetch, PeerUnavailable, explainUnreachable } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  const { readConfig } = await import("./cluster");
  const me = { host: os.hostname(), label: (await readConfig().catch(() => null))?.label || os.hostname() };
  const id = crypto.randomBytes(6).toString("hex");
  const what = `Schedules: ${summary}`.slice(0, 300);
  // the same id on both ends, as a Talos card has, so Fleet → Remote actions can pair them
  await logRemote({ id: `talos-${id}`, dir: "out", host, hostLabel: home.master.label, from: me.host, fromLabel: me.label, kind: "talos", via: "lan", what, outcome: "sent" }).catch(() => {});
  try {
    return await peerFetch<unknown>(host, "/peer/talos-call", { body: { id, method, path: apiPath, body, summary: what }, timeoutMs: 60_000, force: true }).finally(() => {
      sent++;
      seen.delete(host);
    });
  } catch (e) {
    if (e instanceof PeerUnavailable) throw Object.assign(new Error(`Nothing was changed: ${await explainUnreachable(host, (e as Error).message).catch(() => (e as Error).message)}`), { status: 502 });
    throw e;
  }
}
