import fsp from "fs/promises";
import os from "os";
import path from "path";
import { clusterStatus, readConfig } from "./cluster";
import { vaultAvailable, vaultInfo } from "./vault";
import { cleanWait, looksAfter, nextStep, selfPullStep, WAIT_MAX_AGE_MS, type UpdateWait } from "./versionRules";

/**
 * "Update when it's back on" (Fleet → Versions, rule 88 in AGENTS.md).
 *
 * An update request lives 30 minutes (lib/sessionActions.ts), so a machine that is switched off can't
 * be sent one: it would be thrown away before it is read. Found on 5 Dec 2026: the owner updated
 * CommunityForce while WIN-04 was off, it was skipped, and nothing would have reminded anyone.
 *
 * A wait is only a note that says "this machine is owed an update": one small file per machine in the
 * vault (Cluster/update-waits), or under data/ on a machine with no group. It carries no code and no
 * command. When the machine is seen on again, ONE machine (`looksAfter`) sends it an ordinary update
 * request, which the target checks like any other (its own settings, nothing running there). The wait
 * ends when that update finishes, when the machine turns out to be up to date already, when it is
 * cancelled, or after 30 days. The deciding is pure: lib/versionRules.ts, scripts/test-versions.mjs.
 */

const HOST_RE = /^[\w.-]{1,80}$/;
const LOCAL_DIR = path.join(process.cwd(), "data", "update-waits");

const me = () => os.hostname();
const fileOf = (dir: string, host: string) => path.join(dir, `${host.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);

async function waitsDir(): Promise<string> {
  const cfg = await readConfig().catch(() => null);
  return cfg?.enabled && (await vaultAvailable()) ? path.join(vaultInfo().base, "Cluster", "update-waits") : LOCAL_DIR;
}

async function write(dir: string, w: UpdateWait): Promise<void> {
  await fsp.mkdir(dir, { recursive: true });
  const file = fileOf(dir, w.host);
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(w, null, 2), "utf8");
  // the vault is a OneDrive folder: a rename can be refused for a moment (rule 24)
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      if (i >= 5) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
}

export async function listUpdateWaits(): Promise<UpdateWait[]> {
  const dir = await waitsDir();
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  const out: UpdateWait[] = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    let w: UpdateWait | null = null;
    try {
      w = cleanWait(JSON.parse(await fsp.readFile(path.join(dir, n), "utf8")));
    } catch {
      continue; // mid-sync
    }
    // a OneDrive conflict copy ("WIN-04-PCNAME.json") names a host its file name doesn't: not a wait
    if (!w || fileOf(dir, w.host) !== path.join(dir, n)) continue;
    if (Date.now() - w.at > WAIT_MAX_AGE_MS) {
      await fsp.rm(path.join(dir, n), { force: true }).catch(() => {});
      continue;
    }
    out.push(w);
  }
  return out.sort((a, b) => a.at - b.at);
}

export async function addUpdateWait(host: string, label: string, byLabel: string): Promise<UpdateWait> {
  if (!HOST_RE.test(host)) throw new Error("bad host");
  if (host === me()) throw new Error("This machine is on: update it now instead.");
  const w = cleanWait({ v: 1, host, label, at: Date.now(), by: me(), byLabel });
  if (!w) throw new Error("bad host");
  await write(await waitsDir(), w);
  return w;
}

/**
 * An update the owner asked for had to go by the vault (the machine didn't answer in time on the LAN or the web
 * front): note that it is owed one too, so it isn't lost when the request expires (rule 102). The note records the
 * request just sent, so nothing is sent twice; the machine itself starts the update once it sees the note.
 */
export async function noteOwedUpdate(host: string, label: string, jobId: string, byLabel: string): Promise<void> {
  if (!HOST_RE.test(host) || host === me()) return;
  const dir = await waitsDir();
  if ((await listUpdateWaits()).some((w) => w.host === host)) return;
  const w = cleanWait({ v: 1, host, label, at: Date.now(), by: me(), byLabel, jobId, sentBy: me(), lastTry: Date.now() });
  if (w) await write(dir, w);
}

let selfTry = 0;
/** This machine's own note: start the update here once it is seen (rule 102). */
async function selfPull(waits: UpdateWait[]): Promise<void> {
  const w = waits.find((x) => x.host === me()) ?? null;
  if (!w) return;
  const [{ buildInfo, originInfo }, { listJobs, startJob }, { readShareSettings }] = await Promise.all([import("./selfUpdate"), import("./sessionActions"), import("./sessionShare")]);
  let origin = await originInfo().catch(() => null);
  if (origin && origin.fetchedAt < w.at) origin = await originInfo(true).catch(() => origin); // the note is newer than what this clone knows
  const settings = await readShareSettings().catch(() => null);
  const updating = (await listJobs().catch(() => [])).some((j) => j.host === me() && j.mode === "update" && ["queued", "sent", "running"].includes(j.status));
  const step = selfPullStep(w, { now: Date.now(), serving: buildInfo()?.commit, origin: origin?.commit, allowed: settings?.remoteUpdates !== false, updating, lastTry: selfTry || undefined });
  if (step.do === "done") {
    await fsp.rm(fileOf(await waitsDir(), w.host), { force: true }).catch(() => {});
  } else if (step.do === "start") {
    selfTry = Date.now();
    try {
      await startJob({ mode: "update" });
      console.log(`[mission-control] owed an update (asked on ${w.byLabel}): starting it here`);
    } catch (e) {
      console.log(`[mission-control] owed an update, couldn't start it: ${(e as Error).message}`);
    }
  }
}

export async function cancelUpdateWait(host: string): Promise<void> {
  if (!HOST_RE.test(host)) throw new Error("bad host");
  await fsp.rm(fileOf(await waitsDir(), host), { force: true });
}

let lastTick = 0;
/** Every minute: send the update to machines that came back, and close the waits that are over. */
export async function updateWaitsTick(force = false): Promise<void> {
  if (!force && Date.now() - lastTick < 60_000) return;
  lastTick = Date.now();
  const waits = await listUpdateWaits();
  if (!waits.length) return;
  await selfPull(waits).catch(() => {});
  const st = await clusterStatus().catch(() => null);
  const groupOn = Boolean(st?.config.enabled && st.vaultOk);
  const self = me();
  const mine = waits.filter((w) => looksAfter(w, self, st?.master ?? null, groupOn));
  if (!mine.length) return;

  const [{ readRemoteSessions }, { originInfo }, { listJobs, startJob }] = await Promise.all([import("./sessionShare"), import("./selfUpdate"), import("./sessionActions")]);
  const [files, origin, jobs] = await Promise.all([readRemoteSessions().catch(() => []), originInfo().catch(() => null), listJobs().catch(() => [])]);
  const nodeOn = new Map((st?.nodes ?? []).map((n) => [n.host.toLowerCase(), n.online]));
  const dir = await waitsDir();
  const now = Date.now();

  for (const w of mine) {
    const f = files.find((x) => x.host === w.host);
    const online = f?.via === "lan" || nodeOn.get(w.host.toLowerCase()) === true;
    const upToDate = Boolean(f?.build?.commit && origin?.commit && f.build.commit === origin.commit);
    const job = w.jobId && w.sentBy === self ? jobs.find((j) => j.id === w.jobId) ?? null : undefined;
    const step = nextStep(w, now, { online, upToDate, job, self });
    try {
      if (step.do === "end") await fsp.rm(fileOf(dir, w.host), { force: true });
      else if (step.do === "retry-later") await write(dir, { ...w, jobId: undefined, sentBy: undefined, lastTry: now, lastError: step.why });
      else if (step.do === "send") {
        try {
          const sent = await startJob({ mode: "update", host: w.host });
          await write(dir, { ...w, jobId: sent.id, sentBy: self, lastTry: now, lastError: undefined });
        } catch (e) {
          await write(dir, { ...w, lastTry: now, lastError: (e as Error).message });
        }
      }
    } catch {
      /* the vault is busy: the next minute tries again */
    }
  }
}
