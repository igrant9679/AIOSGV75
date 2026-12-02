import { syncVerdict, SYNC_STALE_MS, type SyncNode } from "./vaultSyncRules";

/**
 * Which machines are on but not syncing the vault (lib/vaultSyncRules.ts). The LAN is asked only about
 * machines whose heartbeat looks old, at most once a minute, in the background: callers get the last
 * answer at once and never wait on a machine that is really off.
 */
let last: { at: number; lanUp: Record<string, boolean> } = { at: 0, lanUp: {} };
let asking = false;

/**
 * `ts` is when the machine's heartbeat FILE was written; `frontUp` = it was heard through the web front lately (rule
 * 67), which proves it is on as well as a LAN answer does, and also reaches machines on another network.
 */
export function syncPicture(nodes: { host: string; self: boolean; ts: number; frontUp?: boolean }[]): { selfStalled: boolean; stalled: Set<string>; lanUp: Record<string, boolean> } {
  const now = Date.now();
  const old = nodes.filter((n) => !n.self && now - n.ts >= SYNC_STALE_MS && !n.frontUp);
  if (!old.length) return { selfStalled: false, stalled: new Set(), lanUp: {} };
  if (!asking && now - last.at > 60_000) {
    asking = true;
    void (async () => {
      try {
        const { probePeer, readNetwork, modeOf } = await import("./peer");
        const net = await readNetwork();
        const lanUp: Record<string, boolean> = {};
        await Promise.all(old.filter((n) => modeOf(net, n.host) !== "offlan").map(async (n) => (lanUp[n.host] = (await probePeer(n.host)).ok)));
        last = { at: Date.now(), lanUp };
      } catch {
        last = { at: Date.now(), lanUp: {} };
      } finally {
        asking = false;
      }
    })();
  }
  const view: SyncNode[] = nodes.map((n) => ({ host: n.host, self: n.self, ageMs: now - n.ts, lanUp: n.self ? undefined : now - n.ts < SYNC_STALE_MS ? undefined : n.frontUp || last.lanUp[n.host] }));
  // machines with a fresh heartbeat count as reachable and current: they are the proof that this machine syncs
  const fresh = nodes.filter((n) => !n.self && now - n.ts < SYNC_STALE_MS).length;
  const v = syncVerdict(view);
  return { selfStalled: fresh === 0 && v.selfStalled, stalled: new Set(fresh === 0 && v.selfStalled ? [] : view.filter((n) => n.lanUp === true && n.ageMs >= SYNC_STALE_MS).map((n) => n.host)), lanUp: last.lanUp };
}
