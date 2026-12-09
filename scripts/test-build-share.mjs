// node --experimental-strip-types scripts/test-build-share.mjs — lib/buildShareRules.ts (rule 124)
import assert from "node:assert/strict";
import { KEEP_ON_SWAP, PACK_EXCLUDE, TAKE_BELOW_GB, giveProblem, packProblem, peerOrder, takesBuilds, tookText } from "../lib/buildShareRules.ts";

assert.equal(TAKE_BELOW_GB, 24);
assert.equal(takesBuilds(6).take, true, "Sabine-1");
assert.equal(takesBuilds(16).take, true, "Idris-2");
assert.equal(takesBuilds(63).take, false, "Raider18 builds for itself");
assert.match(takesBuilds(63).why, /63 GB/);
assert.equal(takesBuilds(6, "0").take, false, "switched off on the machine");
assert.equal(takesBuilds(64, "1").take, true, "switched on for a big machine");
console.log("ok - who takes builds");

const C = "a".repeat(40);
const D = "b".repeat(40);
const peers = [
  { host: "R", label: "Raider18", online: true, reached: true, memGb: 63, serving: C },
  { host: "L", label: "Legion7", online: true, reached: true, memGb: 64, serving: C },
  { host: "A", label: "Area51", online: true, reached: true, memGb: 63, serving: D, updating: true },
  { host: "W", label: "WINAI5", online: true, reached: true, memGb: 46, serving: C, updating: true },
  { host: "S", label: "Sabine-1", online: true, reached: true, memGb: 6, serving: C },
  { host: "X", label: "Unreached", online: true, reached: false, memGb: 64, serving: C },
  { host: "O", label: "Off", online: false, reached: false, memGb: 64, serving: C },
];
const o = peerOrder(peers, C);
assert.deepEqual(o.ready.map((p) => p.label), ["Legion7", "Raider18"], "biggest first; not mid-update, not small, not unreached");
assert.deepEqual(o.coming.map((p) => p.label), ["Area51"], "updating towards it");
assert.deepEqual(peerOrder(peers.filter((p) => p.host === "S"), C), { ready: [], coming: [] }, "a small machine never gives");
console.log("ok - whom to take it from");

const has = { buildId: true, server: true, static: true };
assert.equal(packProblem({ commit: C }, C, has), null);
assert.match(packProblem({ commit: D }, C, has), /build of bbbbbbb, not aaaaaaa/);
assert.match(packProblem(null, C, has), /no build stamp/);
assert.match(packProblem({ commit: C }, C, { ...has, server: false }), /missing/);
console.log("ok - checking what came");

assert.equal(giveProblem({ running: C, disk: C, updating: false }, C), null);
assert.match(giveProblem({ running: C, disk: C, updating: true }, C), /updating/);
assert.match(giveProblem({ running: D, disk: C, updating: false }, C), /restarted/);
assert.match(giveProblem({ running: D, disk: D, updating: false }, C), /built bbbbbbb/);
console.log("ok - when a machine gives");

assert.equal(tookText("Raider18", 116 * 1048576, 24_400), "Took the build from Raider18 (116 MB in 24 s) instead of building it here");
assert.ok(PACK_EXCLUDE.includes("cache") && PACK_EXCLUDE.includes("dev"), "the 20 GB build cache never travels");
assert.deepEqual(KEEP_ON_SWAP, ["cache", "dev"]);
console.log("ok - texts and lists");
console.log("all passed");
