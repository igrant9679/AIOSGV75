/**
 * Is OneDrive (the vault) not syncing somewhere? Pure, tested: scripts/test-vault-sync.mjs.
 *
 * Machines say "I'm alive" through a small file in the vault. A machine whose file is old but which still
 * answers over the LAN is ON: it is its OneDrive that has stopped. And when EVERY machine that answers
 * over the LAN has an old file here, it is this machine's own OneDrive that has stopped (found 2026-11-28:
 * Idris-2-16gb showed "offline" everywhere for two hours with Mission Control running).
 */

export interface SyncNode { host: string; self: boolean; /** age of its heartbeat as seen here */ ageMs: number; /** answered a LAN ping just now; undefined = not asked or off-LAN */ lanUp?: boolean }

/** A heartbeat this old is not a blip: OneDrive usually syncs within a minute or two. */
export const SYNC_STALE_MS = 6 * 60_000;

export function syncVerdict(nodes: SyncNode[]): { selfStalled: boolean; stalled: string[]; reachable: string[] } {
  const others = nodes.filter((n) => !n.self);
  const up = others.filter((n) => n.lanUp === true);
  const upStale = up.filter((n) => n.ageMs >= SYNC_STALE_MS);
  // every machine we can reach looks old here, and there are at least two of them (one alone could be its own fault)
  const selfStalled = up.length >= 2 && upStale.length === up.length;
  return { selfStalled, stalled: selfStalled ? [] : upStale.map((n) => n.host), reachable: up.map((n) => n.host) };
}

/**
 * The whole picture (lib/vaultSync.ts feeds it): `ts` = when each machine's heartbeat FILE was written, `frontUp` = heard
 * on the web front lately (proof it is on), `lanUp` = the last LAN answers. A machine heard on the front or the LAN
 * whose file is old is on with OneDrive stopped; when every such machine looks old and none is fresh, it is ours.
 */
export function pictureVerdict(nodes: { host: string; self: boolean; ts: number; frontUp?: boolean }[], lanUp: Record<string, boolean>, now: number): { selfStalled: boolean; stalled: string[] } {
  const view: SyncNode[] = nodes.map((n) => ({ host: n.host, self: n.self, ageMs: now - n.ts, lanUp: n.self ? undefined : now - n.ts < SYNC_STALE_MS ? undefined : n.frontUp || lanUp[n.host] }));
  // machines with a fresh heartbeat count as reachable and current: they are the proof that this machine syncs
  const fresh = nodes.filter((n) => !n.self && now - n.ts < SYNC_STALE_MS).length;
  const v = syncVerdict(view);
  const selfStalled = fresh === 0 && v.selfStalled;
  return { selfStalled, stalled: selfStalled ? [] : view.filter((n) => n.lanUp === true && n.ageMs >= SYNC_STALE_MS).map((n) => n.host) };
}

export const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));

/** How much older a heartbeat must be than its install's newest one before it counts as a former name. */
export const RENAMED_GAP_MS = 60 * 60_000;

/**
 * Heartbeats left behind by a PC that was RENAMED. Every heartbeat carries its install's id (data/node-instance.txt),
 * which a rename doesn't change, so two heartbeats with one id and two computer names are one PC: the newer name is
 * the machine, the older is a leftover (CommunityForce's WIN-AI1 showed twice in Versions, once as its factory name
 * NUCBOX_M5Ultra, 2026-12-01). Only a heartbeat at least RENAMED_GAP_MS older than the newest is dropped: two PCs
 * that both write fresh heartbeats under one id (a Mission Control folder copied with its data/ folder) are both kept.
 */
export function renamedHosts(nodes: { host: string; instance?: string; ts: number }[]): string[] {
  const newest = new Map<string, number>();
  for (const n of nodes) if (n.instance) newest.set(n.instance, Math.max(newest.get(n.instance) ?? 0, n.ts));
  return nodes.filter((n) => n.instance && n.ts < (newest.get(n.instance) ?? 0) - RENAMED_GAP_MS).map((n) => n.host);
}
