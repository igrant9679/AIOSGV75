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

export const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
