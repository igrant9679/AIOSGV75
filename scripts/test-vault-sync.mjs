import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/vaultSyncRules.ts: telling "off" from "on, but OneDrive stopped". Run: node scripts/test-vault-sync.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { syncVerdict, SYNC_STALE_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "vaultSyncRules.ts")).href);
const old = SYNC_STALE_MS + 1, fresh = 30_000;
const me = { host: "me", self: true, ageMs: 5_000 };
const n = (host, ageMs, lanUp) => ({ host, self: false, ageMs, lanUp });

// 1. one machine's file is old but it answers on the network: it is on, its OneDrive stopped
let v = syncVerdict([me, n("a", old, true), n("b", fresh), n("c", fresh)]);
assert.deepEqual(v, { selfStalled: false, stalled: ["a"], reachable: ["a"] });
// 2. old and silent on the network: really off, nothing to report
v = syncVerdict([me, n("a", old, false), n("b", fresh)]);
assert.deepEqual(v.stalled, []);
assert.equal(v.selfStalled, false);
// 3. every machine that answers looks old here: this machine's own OneDrive stopped, and nobody else is blamed
v = syncVerdict([me, n("a", old, true), n("b", old, true), n("c", old, false)]);
assert.equal(v.selfStalled, true);
assert.deepEqual(v.stalled, []);
// 4. only one machine answers and it is old: not enough to blame this machine
v = syncVerdict([me, n("a", old, true), n("b", old, false)]);
assert.equal(v.selfStalled, false);
assert.deepEqual(v.stalled, ["a"]);
// 5. not asked (off the home network, or fresh): never counted either way
v = syncVerdict([me, n("a", old, undefined), n("b", old, undefined)]);
assert.deepEqual(v, { selfStalled: false, stalled: [], reachable: [] });
console.log("ok - off, on-but-not-syncing, and this machine not syncing are told apart");

// 6. a renamed PC: one install id under two computer names; the old name's heartbeat is a leftover
const { renamedHosts, RENAMED_GAP_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "vaultSyncRules.ts")).href);
const T = Date.parse("2026-12-01T03:12:00Z");
const hb = (host, instance, ts) => ({ host, instance, ts });
// the real case: WIN-AI1 was NUCBOX_M5Ultra (old file 30 Nov 17:30), both with id 2f88...
assert.deepEqual(renamedHosts([hb("NUCBOX_M5Ultra", "2f88747394f5", Date.parse("2026-11-30T17:30:12Z")), hb("WIN-AI1", "2f88747394f5", T), hb("WIN-AI4", "0a3d4e7e2b63", T - 5 * 3600_000)]), ["NUCBOX_M5Ultra"]);
// renamed back: the name written last is the machine
assert.deepEqual(renamedHosts([hb("A", "x", T), hb("B", "x", T - RENAMED_GAP_MS - 1)]), ["B"]);
// two PCs writing fresh heartbeats under one id (a copied install): both kept
assert.deepEqual(renamedHosts([hb("A", "x", T), hb("B", "x", T - 60_000)]), []);
// no id (older Mission Control) or a lone heartbeat: never dropped, however old
assert.deepEqual(renamedHosts([hb("A", undefined, T), hb("B", undefined, T - 10 * RENAMED_GAP_MS), hb("C", "y", T - 10 * RENAMED_GAP_MS)]), []);
console.log("ok - a renamed PC's old heartbeat is dropped; copied installs and old versions are kept");
// pictureVerdict (fed by lib/vaultSync.ts): a machine heard on the web front whose heartbeat FILE is old is on with OneDrive
// stopped, even when no other machine needs a LAN ask (2026-12-17: Legion7 for 4.5 h, flagged nowhere)
{
  const { pictureVerdict } = await import(pathToFileURL(path.join(here, "..", "lib", "vaultSyncRules.ts")).href);
  const now = Date.now();
  const p = pictureVerdict([
    { host: "me", self: true, ts: now },
    { host: "legion7", self: false, ts: now - 4 * 3600_000, frontUp: true },
    { host: "b", self: false, ts: now - 20_000, frontUp: true },
  ], {}, now);
  assert.deepEqual([...p.stalled], ["legion7"]);
  assert.equal(p.selfStalled, false);
  const ok = pictureVerdict([{ host: "me", self: true, ts: now }, { host: "b", self: false, ts: now - 20_000, frontUp: true }], {}, now);
  assert.deepEqual([...ok.stalled], []);
  console.log("ok - a machine heard on the front with an old heartbeat file is flagged as not syncing");
}
console.log("3 tests passed");
