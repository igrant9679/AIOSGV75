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
console.log("1 test passed");
