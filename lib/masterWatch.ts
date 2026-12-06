import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { backText, gapText, isAnnouncer, masterGap, mirrorPlan, NO_MASTER_ALERT_MS, slotFile, type MasterGap } from "./masterWatchRules";

/**
 * Rule 95: say when nothing is master, and let a backup take the master's schedules with it.
 * - `masterWatchTick` (every machine, scheduler instance, each minute): one machine (the first that is on, by name)
 *   tells the owner by phone and Telegram when the fleet has had no master for NO_MASTER_ALERT_MS, and again when
 *   one is back. Vault Cluster/no-master.json holds the gap so it is said once.
 * - `scheduleMirrorTick`: a backup keeps a copy of the master's schedules (data/schedules-mirror.json) and puts it
 *   in place the moment it becomes master, once per takeover (its own list is kept once as data/schedules-own.json).
 * - `claimSlot`: a schedule's run is claimed in vault Cluster/schedule-runs/, so a primary that comes back doesn't run
 *   a slot its backup already ran.
 */

async function clusterDir(): Promise<string | null> {
  try {
    const { vaultInfo } = await import("./vault");
    return path.join(vaultInfo().base, "Cluster");
  } catch {
    return null;
  }
}

interface GapState {
  since: number;
  holder: string | null;
  alertedAt?: number;
  alertedBy?: string;
  resolvedAt?: number;
}

async function readGapState(dir: string): Promise<GapState | null> {
  try {
    return JSON.parse(await fsp.readFile(path.join(dir, "no-master.json"), "utf8")) as GapState;
  } catch {
    return null;
  }
}
const writeGapState = (dir: string, s: GapState) => fsp.writeFile(path.join(dir, "no-master.json"), JSON.stringify(s, null, 2));

/** The fleet's master picture as rule 95 sees it (also for Health and the Board). */
export async function currentGap(now = Date.now()): Promise<MasterGap | null> {
  const c = await import("./cluster");
  const s = await c.clusterStatus();
  return masterGap({
    enabled: s.config.enabled,
    master: s.master,
    leaseHolder: s.leaseHolder,
    leaseExpiresAt: s.leaseExpiresAt,
    now,
    nodes: s.nodes as { host: string; label?: string; online?: boolean; role?: string }[],
    selfSyncStalled: s.selfSyncStalled,
    frontMaster: c.frontMaster(),
  });
}

async function tell(note: { title: string; body: string }, tag: string): Promise<string[]> {
  const said: string[] = [];
  const push = await import("./push").then((m) => m.sendPush({ ...note, tag, url: "/fleet" })).catch(() => null);
  if (push?.sent) said.push(`${push.sent} phone${push.sent === 1 ? "" : "s"}`);
  const tg = await import("./telegram").then((m) => m.sendTelegram(`${note.title}\n${note.body}`)).catch(() => false);
  if (tg) said.push("Telegram");
  return said;
}

/** Every machine, each minute. Only the announcer sends; the vault file keeps it to once per gap. */
export async function masterWatchTick(): Promise<void> {
  const dir = await clusterDir();
  if (!dir || !fs.existsSync(dir)) return;
  const c = await import("./cluster");
  const s = await c.clusterStatus();
  if (!s.config.enabled) return;
  const nodes = s.nodes as { host: string; label?: string; online?: boolean; role?: string }[];
  const gap = await currentGap();
  const state = await readGapState(dir);
  const me = os.hostname();
  if (gap) {
    const fresh = !state || state.resolvedAt || (gap.since && state.since !== gap.since);
    if (fresh) {
      if (!state || state.since !== gap.since || state.resolvedAt) await writeGapState(dir, { since: gap.since || Date.now(), holder: gap.holder }).catch(() => {});
      return;
    }
    if (state.alertedAt || Date.now() - state.since < NO_MASTER_ALERT_MS || !isAnnouncer(nodes, me)) return;
    // claim it first so a second announcer (a moment of disagreement about who is on) sees it was said
    await writeGapState(dir, { ...state, alertedAt: Date.now(), alertedBy: me }).catch(() => {});
    const said = await tell(gapText({ ...gap, since: state.since }), "no-master");
    console.log(`[mission-control] no master since ${new Date(state.since).toISOString()}: told ${said.join(", ") || "nobody (no phone or Telegram set up)"}`);
    return;
  }
  // a master again: say so once if the owner was told it was missing
  if (state && state.alertedAt && !state.resolvedAt && s.master && isAnnouncer(nodes, me)) {
    await writeGapState(dir, { ...state, resolvedAt: Date.now() }).catch(() => {});
    const label = nodes.find((n) => n.host === s.master)?.label || s.master;
    await tell(backText(label, Math.round((Date.now() - state.since) / 60_000)), "no-master");
  }
}

// ─── the backup's copy of the master's schedules ───
const MIRROR = () => path.join(process.cwd(), "data", "schedules-mirror.json");
const SCHEDULES = () => path.join(process.cwd(), "data", "schedules.json");

interface Mirror {
  from: string;
  at: number;
  adoptedAt?: number;
  schedules: Record<string, unknown>[];
}
function readMirror(): Mirror | null {
  try {
    return JSON.parse(fs.readFileSync(MIRROR(), "utf8")) as Mirror;
  } catch {
    return null;
  }
}

/** For Health: what a backup holds ready (rule 95). */
export function mirrorSummary(): { from: string; count: number; enabled: number; ageMin: number; adoptedAt?: number } | null {
  const m = readMirror();
  if (!m) return null;
  return { from: m.from, count: m.schedules.length, enabled: m.schedules.filter((s) => s.enabled === true).length, ageMin: Math.round((Date.now() - m.at) / 60_000), adoptedAt: m.adoptedAt };
}

/**
 * Scheduler instance. A backup that isn't master copies the master's list every 5 minutes; called with
 * `isMaster: true` from the master tick, a backup that just took over puts the copy in place (once).
 */
export async function scheduleMirrorTick(isMaster: boolean): Promise<void> {
  const c = await import("./cluster");
  const cfg = await c.readConfig();
  if (!cfg.enabled) return;
  const m = readMirror();
  const plan = mirrorPlan({ role: cfg.role, isMaster, mirrorAt: m?.at ?? 0, adoptedAt: m?.adoptedAt ?? 0 });
  if (plan === "mirror") {
    if (m && Date.now() - m.at < 4.5 * 60_000) return;
    const s = await c.clusterStatus();
    if (!s.master || s.master === os.hostname()) return;
    const { peerFetch } = await import("./peer");
    const raw = await peerFetch<unknown>(s.master, `/peer/talos-get?path=${encodeURIComponent("/api/schedules?local=1")}`, { timeoutMs: 15_000 }).catch(() => null);
    const { cleanRemoteSchedules } = await import("./scheduleRules");
    const list = cleanRemoteSchedules(raw, { full: true });
    if (!list) return; // can't read it now: keep the last copy
    fs.writeFileSync(MIRROR(), JSON.stringify({ from: s.master, at: Date.now(), schedules: list } satisfies Mirror, null, 2));
    return;
  }
  if (plan === "adopt" && m) {
    try {
      const own = fs.existsSync(SCHEDULES()) ? fs.readFileSync(SCHEDULES(), "utf8") : "[]";
      const ownList = JSON.parse(own) as unknown[];
      // keep this machine's own list once, unless it is just the previous takeover's copy
      if (Array.isArray(ownList) && ownList.length && !fs.existsSync(path.join(process.cwd(), "data", "schedules-own.json")))
        fs.writeFileSync(path.join(process.cwd(), "data", "schedules-own.json"), own);
    } catch {
      /* unreadable: the copy replaces it, which is what a takeover needs */
    }
    const now = Date.now();
    const list: Record<string, unknown>[] = m.schedules.map((s) => ({ createdAt: now, ...s }));
    fs.writeFileSync(SCHEDULES(), JSON.stringify(list, null, 2));
    fs.writeFileSync(MIRROR(), JSON.stringify({ ...m, adoptedAt: now }, null, 2));
    console.log(`[mission-control] took over as master: running ${list.filter((s) => s.enabled === true).length} schedule(s) copied from ${m.from}`);
  }
}

/**
 * Claim one run of a schedule (its slot is the time it was due). False when another machine has already run that
 * slot. A vault that can't be written never blocks a run: a missing claim only risks the old behaviour.
 */
export async function claimSlot(id: string, slot: number, title: string): Promise<{ ok: boolean; by?: string }> {
  const dir = await clusterDir();
  if (!dir || !slot) return { ok: true };
  const runs = path.join(dir, "schedule-runs");
  const file = path.join(runs, slotFile(id, slot));
  try {
    await fsp.mkdir(runs, { recursive: true });
    await fsp.writeFile(file, JSON.stringify({ id, slot, title, by: os.hostname(), at: Date.now() }), { flag: "wx" });
    return { ok: true };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") return { ok: true };
    try {
      const j = JSON.parse(await fsp.readFile(file, "utf8")) as { by?: string };
      return j.by === os.hostname() ? { ok: true } : { ok: false, by: j.by };
    } catch {
      return { ok: false };
    }
  }
}

/** Claims older than 30 days go (scheduler instance, daily). */
export async function pruneSlots(): Promise<void> {
  const dir = await clusterDir();
  if (!dir) return;
  const runs = path.join(dir, "schedule-runs");
  for (const f of await fsp.readdir(runs).catch(() => [] as string[])) {
    const p = path.join(runs, f);
    const st = await fsp.stat(p).catch(() => null);
    if (st && Date.now() - st.mtimeMs > 30 * 86_400_000) await fsp.unlink(p).catch(() => {});
  }
}
