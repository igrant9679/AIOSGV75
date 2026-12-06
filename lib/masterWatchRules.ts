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
}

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

/** One machine speaks for the fleet: the first that is on, by computer name, so they don't all send it. */
export function isAnnouncer(nodes: GapNode[], self: string): boolean {
  const on = nodes.filter((n) => n.online).map((n) => n.host).sort((a, b) => a.localeCompare(b));
  return (on[0] ?? self) === self;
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
