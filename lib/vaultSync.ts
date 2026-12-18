import { pictureVerdict, SYNC_STALE_MS } from "./vaultSyncRules";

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
  const stale = nodes.filter((n) => !n.self && now - n.ts >= SYNC_STALE_MS);
  if (!stale.length) return { selfStalled: false, stalled: new Set(), lanUp: {} };
  // only those NOT heard on the front need asking over the LAN. The early return used to be on this list, so a
  // machine heard on the front whose OneDrive had stopped uploading was never flagged: Legion7 (master) for 4.5 h on
  // 2026-12-17, every machine's check saying "current" while its files stopped at 19:14.
  const old = stale.filter((n) => !n.frontUp);
  if (old.length && !asking && now - last.at > 60_000) {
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
  const v = pictureVerdict(nodes, last.lanUp, now);
  return { selfStalled: v.selfStalled, stalled: new Set(v.stalled), lanUp: last.lanUp };
}
