import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { backText, baseHashes, gapText, handBack, handBackText, isAnnouncer, masterGap, mirrorPlan, NO_MASTER_ALERT_MS, slotFile, type MasterGap } from "./masterWatchRules";
import { BACK_TRIES, claim, mayTell, mayTry, settle, wasTold, type Claim } from "./steadyRules";
import { mustRead, readStored, readStoredSync, replaceFile, replaceFileSync } from "./safeWrite";

/**
 * Rule 95: say when nothing is master, and let a backup take the master's schedules with it.
 * - `masterWatchTick` (every machine, scheduler instance, each minute): one machine (the first that is on, by name)
 *   tells the owner by phone and Telegram when the fleet has had no master for NO_MASTER_ALERT_MS, and again when
 *   one is back. Vault Cluster/no-master.json holds the gap so it is said once. Rule 215: only a machine whose own
 *   connection is steady may say it, and it counts as said only once it reached somebody (lib/steadyRules.ts).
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

interface GapState extends Claim {
  since: number;
  holder: string | null;
  resolvedAt?: number;
}

async function readGapState(dir: string): Promise<GapState | null> {
  try {
    return await readStored(path.join(dir, "no-master.json")) as GapState;
  } catch {
    return null;
  }
}
const writeGapState = (dir: string, s: GapState) => replaceFile(path.join(dir, "no-master.json"), JSON.stringify(s, null, 2));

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

/** Every machine, each minute. Only the announcer sends; the vault file keeps it to once per gap. */
export async function masterWatchTick(): Promise<void> {
  const { mayJudgeOthers, tellOwner } = await import("./steady");
  const steady = await mayJudgeOthers(); // asked every minute, so it knows for how long the connection has held
  const dir = await clusterDir();
  if (!dir || !fs.existsSync(dir)) return;
  const c = await import("./cluster");
  const s = await c.clusterStatus();
  if (!s.config.enabled) return;
  const nodes = s.nodes as { host: string; label?: string; online?: boolean; role?: string; cantTell?: number }[];
  const gap = await currentGap();
  const state = await readGapState(dir);
  const me = os.hostname();
  if (gap) {
    if (!steady) return; // cut off (or just back): everyone looks gone from here, and the lease file is an old copy
    const fresh = !state || state.resolvedAt || (gap.since && state.since !== gap.since);
    if (fresh) {
      if (!state || state.since !== gap.since || state.resolvedAt) await writeGapState(dir, { since: gap.since || Date.now(), holder: gap.holder }).catch(() => {});
      return;
    }
    if (wasTold(state) || Date.now() - state.since < NO_MASTER_ALERT_MS || !isAnnouncer(nodes, me, null)) return; // no master: the backup, then by name
    if (!mayTell(state, me, Date.now())) return; // it is being said right now, or was tried a moment ago
    // claim it first so a second announcer (a moment of disagreement about who is on) sees it is being said
    const mine = claim(state, me, Date.now());
    await writeGapState(dir, mine).catch(() => {});
    const said = await tellOwner(gapText({ ...gap, since: state.since }), "no-master");
    // nobody reached: not said, so it is tried again here and by the next machine that can (rule 215)
    await writeGapState(dir, settle(mine, me, Date.now(), said.length > 0)).catch(() => {});
    console.log(`[mission-control] no master since ${new Date(state.since).toISOString()}: told ${said.join(", ") || "nobody: it is tried again"}`);
    return;
  }
  // a gap that ended before anyone was told is closed quietly, so a later gap without a lease time (since 0) can't
  // inherit its start and alert at once (2026-12-07: an unclosed record from the day before was still there)
  if (state && !wasTold(state) && !state.resolvedAt && s.master && isAnnouncer(nodes, me, s.master)) {
    await writeGapState(dir, { ...state, resolvedAt: Date.now() }).catch(() => {});
    return;
  }
  // a master again: say so once if the owner was told it was missing
  if (state && wasTold(state) && !state.resolvedAt && s.master && isAnnouncer(nodes, me, s.master) && mayTry(state.tried, me, Date.now())) {
    await writeGapState(dir, { ...state, resolvedAt: Date.now() }).catch(() => {});
    const label = nodes.find((n) => n.host === s.master)?.label || s.master;
    const said = await tellOwner(backText(label, Math.round((Date.now() - state.since) / 60_000)), "no-master");
    if (said.length) return;
    // the owner still believes nothing is master: say it again in a while, a few times at most
    const { tried } = settle(state, me, Date.now(), false);
    if ((tried?.[me]?.n ?? 0) < BACK_TRIES) await writeGapState(dir, { ...state, tried }).catch(() => {});
  }
}

// ─── the backup's copy of the master's schedules ───
const MIRROR = () => path.join(process.cwd(), "data", "schedules-mirror.json");
const SCHEDULES = () => path.join(process.cwd(), "data", "schedules.json");

interface Mirror {
  from: string;
  at: number;
  adoptedAt?: number;
  /** fingerprints of the schedules as taken over: what the primary compares against to take changes back */
  base?: Record<string, string>;
  schedules: Record<string, unknown>[];
}
function readMirror(): Mirror | null {
  try {
    return readStoredSync(MIRROR()) as Mirror;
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
  if (isMaster && cfg.role !== "backup") return takeBackTick();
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
    replaceFileSync(MIRROR(), JSON.stringify({ from: s.master, at: Date.now(), schedules: list } satisfies Mirror, null, 2));
    return;
  }
  if (plan === "adopt" && m) {
    // keep this machine's own list once, unless it is just the previous takeover's copy. Busy: at the next tick, or it would be gone
    let own: unknown = [];
    try {
      own = readStoredSync(SCHEDULES());
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") return; // none, or damaged (put aside): the copy takes its place
    }
    const kept = path.join(process.cwd(), "data", "schedules-own.json");
    if (Array.isArray(own) && own.length && !fs.existsSync(kept)) replaceFileSync(kept, JSON.stringify(own, null, 2));
    const now = Date.now();
    const list: Record<string, unknown>[] = m.schedules.map((s) => ({ createdAt: now, ...s }));
    replaceFileSync(SCHEDULES(), JSON.stringify(list, null, 2));
    replaceFileSync(MIRROR(), JSON.stringify({ ...m, adoptedAt: now, base: baseHashes(list) }, null, 2));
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

/** What a backup that took over says about it, for the primary (GET /api/schedules?local=1 carries it). */
export function takeoverInfo(): { from: string; adoptedAt: number; base: Record<string, string> } | null {
  const m = readMirror();
  return m?.adoptedAt && m.base ? { from: m.from, adoptedAt: m.adoptedAt, base: m.base } : null;
}

// ─── the primary takes back what changed while a backup was in charge ───
const HANDBACK = () => path.join(process.cwd(), "data", "schedules-handback.json");
interface HandBackState {
  /** per backup: the takeover already taken back */
  seen: Record<string, number>;
  last?: { from: string; at: number; text: string };
}
function readHandBack(): HandBackState {
  try {
    return readStoredSync(HANDBACK()) as HandBackState;
  } catch {
    return { seen: {} };
  }
}
let takeBackAt = 0;

/** Master (not a backup), every 2 minutes: ask each backup that is on whether it was in charge, and take its changes. */
async function takeBackTick(): Promise<void> {
  if (Date.now() - takeBackAt < 2 * 60_000) return;
  takeBackAt = Date.now();
  const c = await import("./cluster");
  const s = await c.clusterStatus();
  if (s.master !== os.hostname()) return;
  const backups = (s.nodes as { host: string; label?: string; online?: boolean; role?: string }[]).filter((n) => n.online && n.role === "backup" && n.host !== os.hostname());
  if (!backups.length) return;
  const { peerFetch } = await import("./peer");
  const { cleanRemoteSchedules } = await import("./scheduleRules");
  const { computeNextRun } = await import("./schedules");
  for (const b of backups) {
    const raw = await peerFetch<{ takeover?: { adoptedAt?: unknown; base?: unknown } }>(b.host, `/peer/talos-get?path=${encodeURIComponent("/api/schedules?local=1")}`, { timeoutMs: 15_000 }).catch(() => null);
    const t = raw?.takeover;
    const adoptedAt = typeof t?.adoptedAt === "number" ? t.adoptedAt : 0;
    const state = readHandBack();
    mustRead(HANDBACK()); // or what was taken back already would be taken back again, over what the owner changed since
    if (!adoptedAt || state.seen[b.host] === adoptedAt || !t?.base || typeof t.base !== "object") continue;
    const base = Object.fromEntries(Object.entries(t.base as Record<string, unknown>).filter(([k, v]) => typeof v === "string" && k.length <= 60)) as Record<string, string>;
    const theirs = cleanRemoteSchedules(raw, { full: true });
    if (!theirs) continue;
    let mine: Record<string, unknown>[] = [];
    try {
      mine = readStoredSync(SCHEDULES());
    } catch {
      mustRead(SCHEDULES()); // none is fine; busy waits for the next look
    }
    const r = handBack(Array.isArray(mine) ? mine : [], theirs, base);
    const now = Date.now();
    for (const x of r.list) if (r.retime.includes(String(x.id))) x.nextRun = computeNextRun(x as never, now);
    replaceFileSync(SCHEDULES(), JSON.stringify(r.list, null, 2)); // also carries the backup's later runs
    const label = b.label || b.host;
    const text = handBackText(r, label);
    replaceFileSync(HANDBACK(), JSON.stringify({ seen: { ...state.seen, [b.host]: adoptedAt }, last: { from: label, at: now, text } } satisfies HandBackState, null, 2));
    console.log(`[mission-control] ${text}`);
  }
}

/** For Health: the last hand-back, while it is recent (a day). */
export function lastHandBack(): { from: string; at: number; text: string } | null {
  const l = readHandBack().last;
  return l && Date.now() - l.at < 86_400_000 ? l : null;
}
