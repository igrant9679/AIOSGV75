import fs from "fs/promises";
import fsSync from "fs";
import crypto from "crypto";
import path from "path";
import os from "os";
import { vaultInfo, vaultAvailable } from "./vault";
import { lanAddresses, PEER_PORT } from "./netAddrs";
import { readWakeInfo } from "./wake";
import { keepAwakeState } from "./keepAwake";
import type { WakeInfo } from "./wakeRules";
import { readPowerInfo } from "./restarts";
import type { PowerInfo } from "./restartRules";
import { sweepConflictCopies, sweepStateCopies } from "./conflictCopies";
import { readLoad, type MachineLoad } from "./machineLoad";
import { renamedHosts, RENAMED_GAP_MS } from "./vaultSyncRules";
import { yieldMaster } from "./masterWatchRules";
import { cantTellSince } from "./steady";

/**
 * Cluster coordination across machines that share ONE vault (via OneDrive) but
 * never talk to each other directly. Leader election runs entirely through
 * files in the vault:
 *   - each node writes a heartbeat to Agentic OS/Cluster/nodes/<host>.json
 *   - the "master" holds a time-limited lease (Agentic OS/Cluster/lease.json)
 *     that it renews every scheduler tick; if it stops renewing (machine down),
 *     an eligible backup claims the expired lease and takes over master duties
 *     (schedules, watchers, attention nudges, daily vault scaffold).
 *
 * This is EVENTUALLY consistent — OneDrive sync takes seconds to a minute — so
 * the lease TTL is generous and failover is measured in minutes, not seconds.
 * Roles: "primary" (preferred master), "backup" (takes over if the primary is
 * down), "workstation" (never master). Clustering is OFF by default: a lone
 * machine just runs its duties as always.
 */
export type Role = "primary" | "backup" | "workstation";

export interface ClusterConfig {
  enabled: boolean;
  role: Role;
  installDir: string;
  label: string;
}

interface Lease {
  holder: string;
  role: Role;
  renewedAt: number;
  expiresAt: number;
  term: number;
}

interface NodeInfo {
  host: string;
  role: Role;
  installDir: string;
  label: string;
  platform: string;
  ts: number;
  isMaster: boolean;
  /** LAN IPv4 addresses + port of the peer listener (lib/peer.ts) */
  lanAddrs?: string[];
  peerPort?: number;
  /** CPU, memory, commit, GPU and the biggest processes, sampled each minute (lib/machineLoad.ts) */
  load?: MachineLoad;
  /** a random id made once per install (data/node-instance.txt): tells apart two PCs that share a computer name */
  instance?: string;
  /** set by readNodes: about how many minutes this machine's clock is ahead (+) or behind (-) ours, when it is
   *  off by more than CLOCK_WARN_MS (see freshTs) */
  clockOffMin?: number;
  /** set by readNodes: when its heartbeat FILE in the vault was last written (as seen here); `ts` may be fresher,
   *  from the web front. 0 = no file. Used to tell "OneDrive not syncing" apart from "off" (rule 67). */
  vaultTs?: number;
  /** set by readNodes: its heartbeat arrived through the web front within the last 90 s */
  viaFront?: boolean;
  /** its network cards and the settings that decide whether it can be woken (lib/wake.ts, rule 94); cleaned on use */
  wake?: WakeInfo;
  /** rule 131: its restarts, shutdowns, crashes and sleep from its own System log (lib/restarts.ts); cleaned on use */
  power?: PowerInfo;
  /** rule 184: kept awake while plugged in (lib/keepAwake.ts); cleaned on use with cleanKeepAwake */
  keepAwake?: unknown;
  /** rule 215: when an alert about the fleet last reached nobody from here; another machine speaks meanwhile */
  cantTell?: number;
}

/**
 * A heartbeat's `ts` is stamped by the machine that wrote it, by ITS clock. One CommunityForce PC whose clock ran
 * a few minutes behind looked "off" to the other while it was running (and still held the master lease, which
 * lasts longer), 2026-11-30. So readNodes judges by THIS machine's clock too: when it sees a node's `ts` change,
 * it notes the moment (process-wide: route handlers and the scheduler are separate module instances, rule 1, but
 * one process), and a node counts as heard from at the later of its own stamp and that moment. A stamp from the
 * future (a clock ahead) is replaced by that moment, or by nothing, so a stopped machine can't look fresh for hours.
 */
const CLOCK_WARN_MS = 3 * 60_000;
const seenG = globalThis as { __mcNodeSeen?: Map<string, { ts: number; at: number }> };
const seen = (seenG.__mcNodeSeen ??= new Map());
function freshTs(n: NodeInfo, now: number): NodeInfo {
  const s = seen.get(n.host);
  // first look: can't tell when it was written. A stamp from the future (a clock ahead) counts from NOW, so it is
  // fresh until it stops changing; at 0 it read as "last seen 20,788 days ago" (1970) on CommunityForce's WIN-AI1
  if (!s) seen.set(n.host, { ts: n.ts, at: n.ts > now + 60_000 ? now : 0 });
  else if (s.ts !== n.ts) seen.set(n.host, { ts: n.ts, at: now });
  const at = seen.get(n.host)!.at;
  const ts = n.ts > now + 60_000 ? at : Math.max(n.ts, at);
  // the offset, judged only from a change seen in the last few minutes (sync delay makes "behind" read a little high)
  const off = at && now - at < NODE_STALE_MS ? n.ts - at : n.ts > now + 60_000 ? n.ts - now : 0;
  return { ...n, ts, ...(Math.abs(off) > CLOCK_WARN_MS ? { clockOffMin: Math.round(off / 60_000) } : {}) };
}

const CONFIG_FILE = path.join(process.cwd(), "data", "cluster.json");
const LEASE_TTL_MS = 6 * 60_000; // master lease lifetime (renewed every 30s tick)
const NODE_STALE_MS = 3 * 60_000; // a node is "offline" if unheard-from this long

const ROLES: Role[] = ["primary", "backup", "workstation"];

function clusterDir(): string {
  return path.join(vaultInfo().base, "Cluster");
}
function nodesDir(): string {
  return path.join(clusterDir(), "nodes");
}
function leaseFile(): string {
  return path.join(clusterDir(), "lease.json");
}
function nodeFile(host: string): string {
  return path.join(nodesDir(), `${host.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);
}

export function nodeId(): string {
  return os.hostname();
}

export async function readConfig(): Promise<ClusterConfig> {
  try {
    const raw = JSON.parse(await fs.readFile(CONFIG_FILE, "utf8")) as Partial<ClusterConfig>;
    return {
      enabled: Boolean(raw.enabled),
      role: ROLES.includes(raw.role as Role) ? (raw.role as Role) : "backup",
      installDir: (raw.installDir || process.cwd()).toString(),
      label: (raw.label || nodeId()).toString().slice(0, 60),
    };
  } catch {
    return { enabled: false, role: "backup", installDir: process.cwd(), label: nodeId() };
  }
}

export async function writeConfig(patch: Partial<ClusterConfig>): Promise<ClusterConfig> {
  statusChanged();
  const cur = await readConfig();
  const next: ClusterConfig = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : cur.enabled,
    role: ROLES.includes(patch.role as Role) ? (patch.role as Role) : cur.role,
    installDir: (patch.installDir ?? cur.installDir).toString().trim() || process.cwd(),
    label: (patch.label ?? cur.label).toString().trim().slice(0, 60) || nodeId(),
  };
  await fs.mkdir(path.dirname(CONFIG_FILE), { recursive: true });
  await fs.writeFile(CONFIG_FILE, JSON.stringify(next, null, 2), "utf8");
  return next;
}

async function readLease(): Promise<Lease | null> {
  try {
    return JSON.parse(await fs.readFile(leaseFile(), "utf8")) as Lease;
  } catch {
    return null;
  }
}
async function writeLease(l: Lease): Promise<void> {
  statusChanged();
  await fs.mkdir(clusterDir(), { recursive: true });
  await fs.writeFile(leaseFile(), JSON.stringify(l, null, 2), "utf8");
}

// ─── retired machines (shared through the vault so every machine agrees) ───

export interface RetiredMachine {
  label: string;
  retiredAt: string;
}

function retiredFile(): string {
  return path.join(clusterDir(), "retired.json");
}

/** Decommissioned machines, by host. Never shown as machines and never allowed to hold the master lease. */
export async function readRetired(): Promise<Record<string, RetiredMachine>> {
  try {
    return JSON.parse(await fs.readFile(retiredFile(), "utf8")) as Record<string, RetiredMachine>;
  } catch {
    return {};
  }
}

export function isRetired(retired: Record<string, RetiredMachine>, host: string): RetiredMachine | undefined {
  const k = Object.keys(retired).find((h) => h.toLowerCase() === host.toLowerCase());
  return k ? retired[k] : undefined;
}

/** Retire a machine: drop its heartbeat and remember it, so it can't reappear in the group. */
export async function retireNode(host: string, label?: string): Promise<void> {
  const retired = await readRetired();
  const known = (await readNodes()).find((n) => n.host.toLowerCase() === host.toLowerCase());
  retired[host] = { label: label || known?.label || host, retiredAt: new Date().toISOString().slice(0, 10) };
  await fs.mkdir(clusterDir(), { recursive: true });
  await fs.writeFile(retiredFile(), JSON.stringify(retired, null, 2), "utf8");
  await forgetNode(host);
}

async function readNodes(): Promise<NodeInfo[]> {
  // rule 107: the directory, the retired list and every heartbeat are asked for AT ONCE. One after another, each read
  // waited its turn behind OneDrive on a busy machine (Idris-2: ~13 s a read, 156 s for this lookup, 2026-12-07)
  const [files, retired] = await Promise.all([fs.readdir(nodesDir()).catch(() => [] as string[]), readRetired()]);
  const read = await Promise.all(
    files
      .filter((f) => f.endsWith(".json"))
      .map(async (f) => {
        try {
          const n = JSON.parse(await fs.readFile(path.join(nodesDir(), f), "utf8")) as NodeInfo;
          // a OneDrive conflict copy ("<host>-<PC>.json") is not another machine (46 of them once filled a Fleet)
          if (!n?.host || path.basename(nodeFile(n.host)).toLowerCase() !== f.toLowerCase()) return null;
          return isRetired(retired, n.host) ? null : n;
        } catch {
          return null; /* skip corrupt */
        }
      }),
  );
  const nodes = read.filter((n): n is NodeInfo => n !== null);
  // a PC that was renamed leaves its old name's heartbeat behind (same install id, much older): not a machine.
  // Judged on the writers' own stamps, before freshTs, so the order heartbeats are first seen here can't matter.
  const former = new Set(renamedHosts(nodes).filter((h) => h !== nodeId()));
  const fromVault = nodes.filter((n) => !former.has(n.host)).map((n) => (n.host === nodeId() ? n : freshTs(n, Date.now())));
  return mergeFrontNodes(fromVault, retired);
}

// ─── heartbeats through the web front (rule 67) ───

/**
 * The other machines' heartbeats as the web front last passed them on, stamped with when THIS machine received them
 * (its own clock, so a machine whose clock is off still reads right). Process-wide: the scheduler instance holds the
 * connection, route handlers read it (rule 1: one process, two module instances).
 */
const frontG = globalThis as { __mcFrontNodes?: Map<string, { node: NodeInfo; at: number }> };
const frontNodes = (frontG.__mcFrontNodes ??= new Map());
const FRONT_FRESH_MS = 90_000;

/** Called by lib/webFront.ts with the front's list of this network's connected machines. */
export function noteFrontNodes(list: unknown): void {
  if (!Array.isArray(list)) return;
  const now = Date.now();
  const seen = new Set<string>();
  for (const x of list.slice(0, 100)) {
    const n = (x as { node?: NodeInfo })?.node;
    if (!n || typeof n.host !== "string" || !/^[\w.-]{1,80}$/.test(n.host) || n.host === nodeId()) continue;
    seen.add(n.host);
    frontNodes.set(n.host, { node: { ...n, lanAddrs: Array.isArray(n.lanAddrs) ? n.lanAddrs.filter((a) => typeof a === "string").slice(0, 8) : undefined }, at: now });
  }
  // a machine that left the front is no longer heard there (its last time stays, and ages out)
  for (const [h, v] of frontNodes) if (!seen.has(h) && now - v.at < FRONT_FRESH_MS) frontNodes.set(h, { ...v, at: now - FRONT_FRESH_MS });
}

/** Machines heard through the front in the last 90 s. */
export function frontHeard(): Map<string, { node: NodeInfo; at: number }> {
  const now = Date.now();
  return new Map([...frontNodes].filter(([, v]) => now - v.at < FRONT_FRESH_MS));
}

/**
 * Add what the front says to the vault's picture: a machine heard through the front counts as heard from NOW, even
 * when its heartbeat file is old because OneDrive stopped (Raider18 for eleven hours on 2026-11-30, WIN-AI3 and
 * Idris-2 since); one heard only through the front (its file never synced) is listed too. `vaultTs` keeps the
 * file's own time for the OneDrive check (lib/vaultSync.ts).
 */
function mergeFrontNodes(vault: NodeInfo[], retired: Record<string, RetiredMachine>): NodeInfo[] {
  const heard = frontHeard();
  const out = vault.map((n) => {
    const f = [...heard].find(([h]) => h.toLowerCase() === n.host.toLowerCase())?.[1];
    if (!f || n.host === nodeId()) return { ...n, vaultTs: n.ts };
    return { ...n, ...f.node, host: n.host, ts: Math.max(n.ts, f.at), vaultTs: n.ts, viaFront: true, clockOffMin: n.clockOffMin };
  });
  for (const [h, f] of heard) {
    if (out.some((n) => n.host.toLowerCase() === h.toLowerCase()) || isRetired(retired, h)) continue;
    out.push({ ...f.node, host: h, ts: f.at, vaultTs: 0, viaFront: true });
  }
  return out;
}

/** The machine the front says is master right now (heard in the last 90 s), if any other than this one. */
export function frontMaster(): string | null {
  for (const [h, v] of frontHeard()) if (v.node.isMaster && h !== nodeId()) return h;
  return null;
}

/**
 * This PC's heartbeats under a FORMER computer name (same install id, another host, an hour or more old): written by
 * this install before the PC was renamed, so it removes them itself. Hourly, from clusterTick, on every machine.
 */
async function sweepFormerNames(mine: string): Promise<number> {
  let n = 0;
  const me = nodeId();
  for (const f of await fs.readdir(nodesDir()).catch(() => [] as string[])) {
    if (!f.endsWith(".json")) continue;
    const file = path.join(nodesDir(), f);
    try {
      const info = JSON.parse(await fs.readFile(file, "utf8")) as NodeInfo;
      if (info?.instance !== mine || !info.host || info.host.toLowerCase() === me.toLowerCase()) continue;
      if (Date.now() - info.ts < RENAMED_GAP_MS) continue; // still being written: a copied install, not a rename
      await fs.unlink(file);
      n++;
    } catch {
      /* unreadable or already gone */
    }
  }
  return n;
}

/**
 * OneDrive's conflict copies of heartbeats ("<host>-<PC>.json") parse fine, so
 * readNodes() would list the same machine twice. A real heartbeat is always
 * named after the host written inside it; anything else is a leftover.
 */
async function sweepNodeCopies(): Promise<number> {
  let n = 0;
  for (const f of await fs.readdir(nodesDir()).catch(() => [] as string[])) {
    if (!f.endsWith(".json")) continue;
    const file = path.join(nodesDir(), f);
    try {
      const info = JSON.parse(await fs.readFile(file, "utf8")) as NodeInfo;
      if (!info?.host || path.basename(nodeFile(info.host)) === f) continue;
    } catch {
      // Unreadable: a live heartbeat is rewritten every tick, so only an old one is a leftover.
      const st = await fs.stat(file).catch(() => null);
      if (!st || Date.now() - st.mtimeMs < 24 * 60 * 60 * 1000) continue;
    }
    await fs
      .unlink(file)
      .then(() => n++)
      .catch(() => {});
  }
  return n;
}

/**
 * Two PCs with the SAME computer name (two mini PCs of one model keep the factory name, NUCBOX_M7_Ultra) write
 * one heartbeat file: OneDrive made a conflict copy a minute (46 "machines" in CommunityForce's Fleet, half
 * WIN-AI3 and half WIN-AI4) and both claimed the master lease, which is held by computer name (2026-11-30).
 * Everything here is keyed by the computer name, so the cure is renaming one PC; this only notices it: before
 * each write, any heartbeat for our name (the file or a OneDrive copy) written lately by ANOTHER install is a
 * clash. Health says so (`duplicateHost`).
 */
function instanceId(): string {
  const f = path.join(process.cwd(), "data", "node-instance.txt");
  try {
    const id = fsSync.readFileSync(f, "utf8").trim();
    if (/^[0-9a-f]{12}$/.test(id)) return id;
  } catch {
    /* none yet */
  }
  const id = crypto.randomBytes(6).toString("hex");
  try {
    fsSync.mkdirSync(path.dirname(f), { recursive: true });
    fsSync.writeFileSync(f, id, "utf8");
  } catch {
    /* read-only: the id still holds for this run */
  }
  return id;
}
const dupG = globalThis as { __mcDupHost?: { label: string; installDir: string; at: number } | null };
/** Another PC uses this computer name, seen in the last 10 minutes (for Health). */
export function duplicateHost(): { label: string; installDir: string; at: number } | null {
  const d = dupG.__mcDupHost;
  return d && Date.now() - d.at < 10 * 60_000 ? d : null;
}
async function noticeClash(cfg: ClusterConfig, me: string, mine: string): Promise<void> {
  const files = await fs.readdir(nodesDir()).catch(() => [] as string[]);
  const ours = files.filter((f) => f.endsWith(".json") && f.toLowerCase().startsWith(path.basename(nodeFile(me), ".json").toLowerCase()));
  for (const f of ours) {
    try {
      const n = JSON.parse(await fs.readFile(path.join(nodesDir(), f), "utf8")) as NodeInfo;
      if (n.host !== me || Date.now() - n.ts > 5 * 60_000) continue;
      const other = n.instance ? n.instance !== mine : n.label !== cfg.label || n.installDir !== cfg.installDir;
      if (other) {
        dupG.__mcDupHost = { label: n.label || "?", installDir: n.installDir || "", at: Date.now() };
        return;
      }
    } catch {
      /* unreadable copy */
    }
  }
}

/** This machine's heartbeat as it is now: written to the vault each tick, and sent over the web front (rule 67). */
function heartbeatOf(cfg: ClusterConfig, isMaster: boolean, mine = instanceId()): NodeInfo {
  return {
    instance: mine,
    host: nodeId(),
    role: cfg.role,
    installDir: cfg.installDir,
    label: cfg.label,
    platform: process.platform,
    ts: Date.now(),
    isMaster,
    lanAddrs: lanAddresses(),
    peerPort: PEER_PORT,
    load: readLoad() ?? undefined,
    // its network cards and wake settings, so the others can wake it once it is off (rule 94)
    wake: readWakeInfo() ?? undefined,
    // why it was gone, when it comes back (rule 131)
    power: readPowerInfo(),
    // rule 184: whether it is kept awake while plugged in
    keepAwake: keepAwakeState() ?? undefined,
    // rule 215: whether its last alert about the fleet reached anybody
    cantTell: cantTellSince() || undefined,
  };
}

/** The heartbeat the web front carries (lib/webFront.ts): null while clustering is off. */
export async function heartbeatNow(): Promise<NodeInfo | null> {
  const cfg = await readConfig();
  if (!cfg.enabled) return null;
  return heartbeatOf(cfg, await isMasterNow().catch(() => false));
}

async function writeHeartbeat(cfg: ClusterConfig, isMaster: boolean): Promise<void> {
  const mine = instanceId();
  await noticeClash(cfg, nodeId(), mine).catch(() => {});
  const info = heartbeatOf(cfg, isMaster, mine);
  await fs.mkdir(nodesDir(), { recursive: true });
  await fs.writeFile(nodeFile(nodeId()), JSON.stringify(info, null, 2), "utf8");
  statusChanged();
}

/** Decide whether this node holds/gets the master lease, renewing as needed. */
async function elect(cfg: ClusterConfig): Promise<boolean> {
  if (cfg.role === "workstation") return false;
  const me = nodeId();
  const now = Date.now();
  const lease = await readLease();
  const valid = lease !== null && lease.expiresAt > now;

  if (valid && lease!.holder === me) {
    // rule 178: another master heard on the web front that outranks this one: this copy of the lease is a stale one
    // (OneDrive stopped carrying lease.json between the two), so step down instead of renewing it for ever
    const over = yieldMaster({ host: me, role: cfg.role }, [...frontHeard()].map(([h, v]) => ({ host: h, role: v.node.role, isMaster: v.node.isMaster })));
    if (over) {
      await writeLease({ ...lease!, expiresAt: now - 1 });
      console.warn(`[cluster] ${over} is master too (heard on the web front) and outranks this machine: stepping down (rule 178)`);
      return false;
    }
    await writeLease({ holder: me, role: cfg.role, renewedAt: now, expiresAt: now + LEASE_TTL_MS, term: lease!.term });
    return true;
  }
  if (valid && lease!.holder !== me) {
    // A live primary reclaims the lease from a backup that took over while it was down.
    if (cfg.role === "primary" && lease!.role !== "primary") {
      await writeLease({ holder: me, role: cfg.role, renewedAt: now, expiresAt: now + LEASE_TTL_MS, term: lease!.term + 1 });
      return true;
    }
    return false; // respect a valid lease held by someone else
  }
  // Lease is free or expired → claim it. But first: a master heard on the web front in the last 90 s is alive, its
  // lease file just hasn't synced here (OneDrive stopped): taking over would make two masters (rule 67).
  const elsewhere = frontMaster();
  if (elsewhere && !(cfg.role === "primary" && lease?.role !== "primary")) return false;
  // Backups defer to a live primary first.
  if (cfg.role === "backup") {
    const nodes = await readNodes();
    const livePrimaryElsewhere = nodes.some((n) => n.role === "primary" && n.host !== me && now - n.ts < NODE_STALE_MS);
    if (livePrimaryElsewhere) return false;
  }
  await writeLease({ holder: me, role: cfg.role, renewedAt: now, expiresAt: now + LEASE_TTL_MS, term: (lease?.term ?? 0) + 1 });
  return true;
}

/**
 * Called every scheduler tick. Returns whether this machine should run
 * master-only duties. Clustering off (or vault unreachable) → behave as a lone
 * machine so nothing silently stops. Heartbeat + election happen as a side effect.
 */
let lastLeaseSweep = 0;
let lastFormerSweep = 0;
export async function clusterTick(): Promise<boolean> {
  const cfg = await readConfig();
  if (!cfg.enabled) return !(await groupMasterElsewhere());
  if (!(await vaultAvailable())) return cfg.role === "primary"; // vault outage: only the primary keeps firing
  // A retired machine that was switched back on must never run master duties or rejoin the group.
  if (isRetired(await readRetired(), nodeId())) return false;
  try {
    const isMaster = await elect(cfg);
    await writeHeartbeat(cfg, isMaster);
    // the master clears OneDrive's conflict copies of the lease (lease-<PC>-<n>.json), hourly
    if (isMaster && Date.now() - lastLeaseSweep > 60 * 60 * 1000) {
      lastLeaseSweep = Date.now();
      await sweepConflictCopies(clusterDir(), /^lease-.+\.json$/i).catch(() => 0);
      await sweepNodeCopies().catch(() => 0);
      // rule 227: and of the state files next to it, made by machines of this network (the retired ones too)
      const names = [...(await readNodes().catch(() => [])).map((x) => x.host), ...Object.keys(await readRetired().catch(() => ({})))];
      const cleared = await sweepStateCopies(clusterDir(), names).catch(() => 0);
      if (cleared) console.log(`[cluster] removed ${cleared} leftover OneDrive copies of state files (rule 227)`);
    }
    // every machine removes its own heartbeats left under a former computer name (renamed PC), hourly
    if (Date.now() - lastFormerSweep > 60 * 60 * 1000) {
      lastFormerSweep = Date.now();
      await sweepFormerNames(instanceId()).catch(() => 0);
    }
    return isMaster;
  } catch {
    return false; // coordination error → be conservative, don't double-fire
  }
}

// ─── read-only status + manual actions for the UI ───
export interface NodeView extends NodeInfo {
  /** heard from through the vault lately, OR answering on the LAN (then see syncStalled) */
  online: boolean;
  self: boolean;
  /** on (it answers over the LAN) but its OneDrive isn't syncing: its vault files here are old (lib/vaultSync.ts) */
  syncStalled?: boolean;
}

/**
 * One answer to "who is in the group" shared by everyone in this process (rule 107). Over 50 places ask it, Health
 * alone six times at once, and each used to read the vault itself: on Idris-2 (16 GB, overloaded, OneDrive behind)
 * those reads queued behind each other and every caller waited 156 s, so the machine answered nobody (2026-12-07).
 * - an answer under FRESH_MS old is given as it is; callers asking at the same moment share one reading;
 * - a reading slower than SLOW_MS hands back the last answer (`stale: true`, `asOf`) if it is under STALE_MAX_MS old,
 *   and the reading carries on for the next caller;
 * - every write here (lease, config, heartbeat, a machine forgotten) drops the answer, so a change is seen at once.
 * globalThis, not module state: route handlers and the scheduler are separate module instances in one process
 * (rule 1). Nothing is kept on disk; data/cluster.json is still read fresh at least every FRESH_MS.
 */
type ClusterStatus = Awaited<ReturnType<typeof readClusterStatus>> & { stale?: boolean; asOf?: number };
const STATUS_FRESH_MS = 5_000;
const STATUS_SLOW_MS = 8_000;
const STATUS_STALE_MAX_MS = 10 * 60_000;
const statusG = globalThis as { __mcClusterStatus?: { at: number; value: ClusterStatus | null; pending: Promise<ClusterStatus> | null; gen: number } };
const statusCache = (statusG.__mcClusterStatus ??= { at: 0, value: null, pending: null, gen: 0 });

function statusChanged(): void {
  statusCache.at = 0;
  statusCache.gen++;
}

function copyStatus(v: ClusterStatus, stale?: boolean): ClusterStatus {
  return { ...v, nodes: v.nodes.map((n) => ({ ...n })), ...(stale ? { stale: true, asOf: statusCache.at } : {}) };
}

export async function clusterStatus(): Promise<ClusterStatus> {
  const c = statusCache;
  if (c.value && Date.now() - c.at < STATUS_FRESH_MS) return copyStatus(c.value);
  if (!c.pending) {
    const gen = c.gen;
    const started = Date.now();
    c.pending = readClusterStatus()
      .then((v) => {
        // a write while reading made this answer old already: hand it to the callers waiting, keep nothing
        if (gen === c.gen) {
          c.value = v;
          c.at = started;
        }
        return v;
      })
      .finally(() => {
        c.pending = null;
      });
  }
  const pending = c.pending;
  const last = c.value && Date.now() - c.at < STATUS_STALE_MAX_MS ? c.value : null;
  if (!last) return copyStatus(await pending);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((r) => (timer = setTimeout(() => r(null), STATUS_SLOW_MS)));
  const got = await Promise.race([pending, slow]).finally(() => clearTimeout(timer));
  return got ? copyStatus(got) : copyStatus(last, true);
}

async function readClusterStatus() {
  const now = Date.now();
  // asked together (rule 107); the lease and heartbeats are read even with clustering off, and ignored then
  const [cfg, leaseRead, nodesRead, vaultOk] = await Promise.all([readConfig(), readLease(), readNodes(), vaultAvailable()]);
  const lease = cfg.enabled ? leaseRead : null;
  const master = lease && lease.expiresAt > now ? lease.holder : null;
  const raw = (cfg.enabled ? nodesRead : []).map((n) => ({ ...n, self: n.host === nodeId() }));
  // "offline" by the vault's account may be a machine that is on with OneDrive stopped: the LAN knows
  // the OneDrive check judges the heartbeat FILES (vaultTs); a machine heard on the front is known to be on
  const sync = await import("./vaultSync").then((m) => m.syncPicture(raw.map((n) => ({ host: n.host, self: n.self, ts: n.self ? n.ts : n.vaultTs ?? n.ts, frontUp: n.viaFront })))).catch(() => ({ selfStalled: false, stalled: new Set<string>() }));
  const nodes: NodeView[] = raw
    .map((n) => ({ ...n, online: now - n.ts < NODE_STALE_MS || sync.stalled.has(n.host) || (sync.selfStalled && !n.self && (sync as { lanUp?: Record<string, boolean> }).lanUp?.[n.host] === true), syncStalled: sync.stalled.has(n.host) || undefined }))
    .sort((a, b) => a.host.localeCompare(b.host));
  return {
    self: nodeId(),
    /** this machine's own OneDrive has stopped: every machine that answers on the LAN looks old here */
    selfSyncStalled: sync.selfStalled,
    config: cfg,
    master,
    masterIsSelf: master === nodeId(),
    leaseExpiresAt: lease?.expiresAt ?? 0,
    /** who held the lease last, even when it has run out (rule 95: "nothing is master since …") */
    leaseHolder: lease?.holder ?? null,
    vaultOk,
    nodes,
  };
}

/**
 * Read-only "am I the master right now?". Deliberately NOT clusterTick(): that
 * heartbeats and runs an election as a side effect, which a request handler has
 * no business doing. Clustering off → true, matching the lone-machine default.
 */
export async function isMasterNow(): Promise<boolean> {
  const cfg = await readConfig();
  if (!cfg.enabled) return !(await groupMasterElsewhere());
  const lease = await readLease();
  return Boolean(lease && lease.expiresAt > Date.now() && lease.holder === nodeId());
}

/**
 * The live master of this vault's machine group when it's another machine - for a
 * machine that has NOT joined the group. Such a machine used to act as a lone master
 * on a shared vault: it ran its own schedules and rewrote Bridge/Status.md every 10
 * minutes alongside the real master (OneDrive conflict copies, "two masters"). Now it
 * stays quiet while a group master is alive. A truly lone vault has no lease: unaffected.
 */
export async function groupMasterElsewhere(): Promise<string | null> {
  try {
    const lease = await readLease();
    return lease && lease.expiresAt > Date.now() && lease.holder !== nodeId() ? lease.holder : null;
  } catch {
    return null;
  }
}

/** Force this machine to become master now (respects nothing — explicit operator action). */
export async function claimMaster(): Promise<void> {
  const cfg = await readConfig();
  if (cfg.role === "workstation") await writeConfig({ role: "backup" }); // can't be master as a workstation
  const now = Date.now();
  const lease = await readLease();
  await writeLease({ holder: nodeId(), role: cfg.role === "workstation" ? "backup" : cfg.role, renewedAt: now, expiresAt: now + LEASE_TTL_MS, term: (lease?.term ?? 0) + 1 });
  await writeHeartbeat(await readConfig(), true);
}

/** Step down if this machine holds the lease (lets a backup take over). */
export async function releaseMaster(): Promise<void> {
  const lease = await readLease();
  if (lease && lease.holder === nodeId()) {
    await writeLease({ ...lease, expiresAt: Date.now() - 1 });
  }
}

/** Forget a node's heartbeat (e.g. a machine that's gone for good). */
export async function forgetNode(host: string): Promise<void> {
  await fs.unlink(nodeFile(host)).catch(() => {});
  statusChanged();
}
