/**
 * When nothing is master, and the backup's copy of the master's schedules (rule 95). Pure: scripts/test-master-watch.mjs.
 *
 * The 6 Dec 2026 power cut took Legion7 (master) down for about three hours. Every machine still on was a
 * workstation, which never takes the lease, so nothing ran schedules, notifications or Talos, and nothing said so.
 */

/** how long nothing may be master before the owner is told (a backup takes over within about 6 minutes) */
export const NO_MASTER_ALERT_MS = 10 * 60_000;

export interface GapNode {
  host: string;
  label?: string;
  online?: boolean;
  role?: string;
  isMaster?: boolean;
  /** rule 215: when its last alert about the fleet reached nobody (lib/steady.ts, from its heartbeat) */
  cantTell?: number;
}

/** a machine whose alert reached nobody leaves the speaking to the others for this long */
export const CANT_TELL_MS = 60 * 60_000;

export interface MasterGap {
  /** when the last lease ran out (0: never seen one) */
  since: number;
  /** who held it */
  holder: string | null;
  holderLabel: string;
  /** machines that are on and set to take over */
  backupsOn: string[];
  minutes: number;
}

/**
 * Is the fleet without a master right now? Never judged by a machine whose own OneDrive has stopped (its lease file
 * is old) or while the web front hears a master (its file just hasn't arrived here).
 */
export function masterGap(i: {
  enabled: boolean;
  master: string | null;
  leaseHolder: string | null;
  leaseExpiresAt: number;
  now: number;
  nodes: GapNode[];
  selfSyncStalled?: boolean;
  frontMaster?: string | null;
}): MasterGap | null {
  if (!i.enabled || i.master || i.selfSyncStalled || i.frontMaster) return null;
  const since = i.leaseExpiresAt > 0 && i.leaseExpiresAt <= i.now ? i.leaseExpiresAt : 0;
  const holderNode = i.nodes.find((n) => n.host === i.leaseHolder);
  return {
    since,
    holder: i.leaseHolder,
    holderLabel: holderNode?.label || i.leaseHolder || "the master",
    backupsOn: i.nodes.filter((n) => n.online && n.role === "backup").map((n) => n.label || n.host),
    minutes: since ? Math.max(0, Math.round((i.now - since) / 60_000)) : 0,
  };
}

/**
 * The one machine that speaks for the fleet (rule 95's no-master alert, rule 100's quiet alert). The master when it
 * is on, then the backup, then a primary, then the first by name. It used to be the first by name alone: that was
 * Sabine-1 (6 GB, half-hour builds at 93% memory) and, while still counted on, Idris-2 itself, and Idris-2's quiet
 * alert on 2026-12-07 came 50 minutes after it went silent instead of 15 (rule 105). A machine whose last alert
 * reached nobody is passed over for an hour, unless that is true of every machine that is on (rule 215).
 */
export function isAnnouncer(nodes: GapNode[], self: string, master?: string | null, now = Date.now()): boolean {
  const rank = (n: GapNode) => (n.isMaster || (master && n.host === master) ? 0 : n.role === "backup" ? 1 : n.role === "primary" ? 2 : 3);
  const on = nodes.filter((n) => n.online).sort((a, b) => rank(a) - rank(b) || a.host.localeCompare(b.host));
  const able = on.filter((n) => !(n.cantTell && now - n.cantTell < CANT_TELL_MS));
  return ((able[0] ?? on[0])?.host ?? self) === self;
}

const clock = (ms: number) => {
  const d = new Date(ms);
  let h = d.getHours();
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${ap}`;
};

/** What the owner is told when nothing has been master for a while. */
export function gapText(g: MasterGap): { title: string; body: string } {
  const when = g.since ? ` since ${clock(g.since)}` : "";
  const why = g.holder ? `${g.holderLabel} (the master) is off or not answering. ` : "";
  const backup = g.backupsOn.length
    ? `${g.backupsOn.join(" and ")} should have taken over and hasn't: check it.`
    : "No machine that is on is set to take over (Fleet → Cluster, role Backup).";
  return {
    title: `Nothing is master${when}`,
    body: `${why}Schedules, notifications and Talos on Telegram are stopped until a master is back. ${backup}`,
  };
}

/** What the owner is told when a master is back after the alert. */
export function backText(master: string, minutes: number): { title: string; body: string } {
  const long = minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
  return { title: `${master} is master again`, body: `After ${long} without one. Schedules, notifications and Telegram are running again.` };
}

/** The vault file that says a schedule's slot ran (so a returning primary doesn't run what a backup already ran). */
export function slotFile(id: string, slot: number): string {
  return `${id.replace(/[^\w-]/g, "_").slice(0, 60)}--${Math.round(slot)}.json`;
}

/**
 * What a machine does with the master's schedule list: a backup that isn't master keeps a copy ("mirror"); a backup
 * that just became master puts that copy in place, once per takeover ("adopt"); anyone else leaves it alone.
 */
export function mirrorPlan(i: { role: string; isMaster: boolean; mirrorAt: number; adoptedAt: number }): "mirror" | "adopt" | "none" {
  if (i.role !== "backup") return "none";
  if (!i.isMaster) return "mirror";
  return i.mirrorAt > 0 && i.mirrorAt > i.adoptedAt ? "adopt" : "none";
}

// ─── handing schedule changes back to the primary (rule 95) ───
/** the fields that say what a schedule IS (not when it last ran) */
const DEFINING = ["id", "title", "prompt", "strategy", "agentIds", "synthesizerId", "freq", "time", "weekday", "deliver", "enabled"] as const;

/** A short fingerprint of what a schedule is (FNV-1a over its defining fields). */
export function scheduleHash(s: Record<string, unknown>): string {
  const text = JSON.stringify(DEFINING.map((k) => s[k] ?? null));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

export function baseHashes(list: Record<string, unknown>[]): Record<string, string> {
  return Object.fromEntries(list.filter((s) => typeof s.id === "string").map((s) => [String(s.id), scheduleHash(s)]));
}

export interface HandBack {
  list: Record<string, unknown>[];
  added: string[];
  edited: string[];
  removed: string[];
  /** schedules whose timing changed: their next run must be worked out again */
  retime: string[];
}

/**
 * What the primary takes back from a backup that was master: schedules the backup added, changed or deleted since it
 * took over (against `base`, its fingerprints at takeover). Anything the backup didn't touch stays as the primary has
 * it; a later run on the backup is kept as the last run. Titles are returned for the owner's note.
 */
export function handBack(primary: Record<string, unknown>[], backup: Record<string, unknown>[], base: Record<string, string>): HandBack {
  const out = primary.map((s) => ({ ...s }));
  const byId = new Map(out.map((s) => [String(s.id), s]));
  const r: HandBack = { list: out, added: [], edited: [], removed: [], retime: [] };
  const seen = new Set<string>();
  for (const b of backup) {
    const id = String(b.id ?? "");
    if (!id) continue;
    seen.add(id);
    const mine = byId.get(id);
    const changed = base[id] === undefined ? true : scheduleHash(b) !== base[id];
    if (!changed) {
      // untouched there: only a later run carries over
      if (mine && typeof b.lastRun === "number" && b.lastRun > ((mine.lastRun as number) ?? 0)) Object.assign(mine, { lastRun: b.lastRun, lastStatus: b.lastStatus });
      continue;
    }
    // a text that came shortened is never put over the whole one (rule 359)
    const defining = Object.fromEntries(DEFINING.filter((k) => b[k] !== undefined && !(k === "prompt" && b.cut)).map((k) => [k, b[k]]));
    if (!mine) {
      const fresh = { ...b };
      out.push(fresh);
      byId.set(id, fresh);
      r.added.push(String(b.title ?? id));
      r.retime.push(id);
      continue;
    }
    const timing = ["freq", "time", "weekday"].some((k) => JSON.stringify(mine[k] ?? null) !== JSON.stringify(b[k] ?? null));
    Object.assign(mine, defining);
    if (!("synthesizerId" in defining)) delete mine.synthesizerId;
    if (!("weekday" in defining)) delete mine.weekday;
    if (typeof b.lastRun === "number" && b.lastRun > ((mine.lastRun as number) ?? 0)) Object.assign(mine, { lastRun: b.lastRun, lastStatus: b.lastStatus });
    r.edited.push(String(b.title ?? id));
    if (timing) r.retime.push(id);
  }
  // deleted there: it was in the copy the backup took over, and isn't in its list now
  for (const id of Object.keys(base)) {
    if (seen.has(id) || !byId.has(id)) continue;
    const i = out.findIndex((s) => String(s.id) === id);
    r.removed.push(String(out[i].title ?? id));
    out.splice(i, 1);
  }
  return r;
}

/** One line for the owner (Health, the log). */
export function handBackText(r: Pick<HandBack, "added" | "edited" | "removed">, from: string): string {
  const parts = [r.added.length && `added ${r.added.join(", ")}`, r.edited.length && `changed ${r.edited.join(", ")}`, r.removed.length && `deleted ${r.removed.join(", ")}`].filter(Boolean);
  return parts.length ? `Took back from ${from} the schedule changes made while it was in charge: ${parts.join("; ")}.` : `Nothing to take back from ${from}: no schedule was changed while it was in charge.`;
}

/**
 * Rule 178: two machines that each hold the master lease in their OWN copy of lease.json (OneDrive stopped carrying
 * it between them) both renew it forever, so the network has two masters (CommunityForce, 15 Dec 2026: WIN-AI3, the
 * primary, and WIN-06, its backup). The web front hears every machine's heartbeat, so a master that hears ANOTHER
 * master there steps down when that one outranks it: a primary over a backup, else the lower computer name. Exactly
 * one of two masters yields, never both. Returns the master to yield to, or null.
 */
export function yieldMaster(me: { host: string; role: string }, heard: { host: string; role?: string; isMaster?: boolean }[]): string | null {
  const rank = (r?: string) => (r === "primary" ? 0 : r === "backup" ? 1 : 2);
  const mine = me.host.toLowerCase();
  for (const h of heard) {
    if (!h?.isMaster || !h.host || h.host.toLowerCase() === mine) continue;
    const a = rank(h.role), b = rank(me.role);
    if (a < b || (a === b && h.host.toLowerCase() < mine)) return h.host;
  }
  return null;
}
