// node --experimental-strip-types scripts/test-build-share.mjs — lib/buildShareRules.ts (rules 124, 240)
import assert from "node:assert/strict";
import { KEEP_ON_SWAP, PACK_EXCLUDE, QUICK_STALL_MS, QUICK_TAKE_MS, TAKE_BELOW_GB, WAIT_FOR_PEER_MS, giveProblem, lookText, ownChanges, packProblem, peerOrder, takesBuilds, tookText } from "../lib/buildShareRules.ts";

assert.equal(TAKE_BELOW_GB, 24);
assert.equal(takesBuilds(6).take, true, "Sabine-1");
assert.equal(takesBuilds(16).take, true, "Idris-2");
assert.equal(takesBuilds(16).waits, true, "a small machine waits for one that is still building");
assert.deepEqual([takesBuilds(63).take, takesBuilds(63).waits], [true, false], "Raider18 takes one that is ready, and never waits for one (rule 240)");
assert.equal(takesBuilds(63, undefined, false).take, false, "a big machine that allows no changes from the others builds for itself");
assert.match(takesBuilds(63, undefined, false).why, /doesn't allow changes/);
assert.equal(takesBuilds(16, undefined, false).take, true, "a small one takes as before");
assert.equal(takesBuilds(6, "0").take, false, "switched off on the machine");
assert.equal(takesBuilds(64, "0").take, false);
assert.deepEqual([takesBuilds(64, "1").take, takesBuilds(64, "1").waits], [true, true], "switched on for a big machine: as a small one");
assert.ok(QUICK_STALL_MS < QUICK_TAKE_MS && QUICK_TAKE_MS < WAIT_FOR_PEER_MS, "a big machine gives up sooner: building takes it a few minutes");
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
assert.deepEqual(peerOrder(peers.map((p) => (p.host === "L" ? { ...p, changed: true } : p)), C).ready.map((p) => p.label), ["Raider18"], "never one with changes of its own");
assert.deepEqual(peerOrder([{ ...peers[0], platform: "darwin" }, { ...peers[1], platform: "win32" }], C, "win32").ready.map((p) => p.label), ["Legion7"], "nor another kind of computer's");
assert.deepEqual(peerOrder(peers, C, "win32").ready.map((p) => p.label), ["Legion7", "Raider18"], "a machine on an older version doesn't say, and still gives");
console.log("ok - whom to take it from");

// a build with changes made on one machine stays there; Raider18's and Area51's real stamps name only launch.json
assert.deepEqual(ownChanges({ dirty: true, dirtyFiles: [".claude/launch.json"], dirtyCount: 1 }), [], "a file that is never built doesn't matter");
assert.deepEqual(ownChanges({ dirty: false }), []);
assert.deepEqual(ownChanges(null), []);
assert.deepEqual(ownChanges({ dirty: true, dirtyFiles: ["docs/x.docx", "lib/board.ts"], dirtyCount: 2 }), ["lib/board.ts"]);
assert.equal(ownChanges({ dirty: true }).length, 1, "changed, but it doesn't say what: counts as changed");
assert.equal(ownChanges({ dirty: true, dirtyFiles: [".claude/launch.json"], dirtyCount: 12 }).length, 1, "files it left out count as changed");
console.log("ok - whose build is its own");

const has = { buildId: true, server: true, static: true };
assert.equal(packProblem({ commit: C }, C, has), null);
assert.match(packProblem({ commit: D }, C, has), /build of bbbbbbb, not aaaaaaa/);
assert.match(packProblem(null, C, has), /no build stamp/);
assert.match(packProblem({ commit: C }, C, { ...has, server: false }), /missing/);
assert.equal(packProblem({ commit: C, dirty: true, dirtyFiles: [".claude/launch.json"], dirtyCount: 1 }, C, has), null);
assert.match(packProblem({ commit: C, dirty: true, dirtyFiles: ["lib/board.ts"], dirtyCount: 1 }, C, has), /changes made on that machine \(lib\/board\.ts\)/, "an older giver doesn't check, so the taker does");
console.log("ok - checking what came");

assert.equal(giveProblem({ running: C, disk: C, updating: false }, C), null);
assert.match(giveProblem({ running: C, disk: C, updating: true }, C), /updating/);
assert.match(giveProblem({ running: D, disk: C, updating: false }, C), /restarted/);
assert.match(giveProblem({ running: D, disk: D, updating: false }, C), /built bbbbbbb/);
assert.equal(giveProblem({ running: C, disk: C, updating: false, changed: [] }, C), null);
assert.match(giveProblem({ running: C, disk: C, updating: false, changed: ["lib/board.ts"] }, C), /changes made there \(lib\/board\.ts\)/);
console.log("ok - when a machine gives");

assert.equal(tookText("Raider18", 116 * 1048576, 24_400), "Took the build from Raider18 (116 MB in 24 s) instead of building it here");
assert.equal(lookText(C, takesBuilds(16)), "Looking for a machine that has built aaaaaaa (16 GB of memory: building here is slow)");
assert.equal(lookText(C, takesBuilds(63), "SabineDELL7740"), "Taking aaaaaaa from SabineDELL7740, which runs it already");
assert.ok(PACK_EXCLUDE.includes("cache") && PACK_EXCLUDE.includes("dev"), "the 20 GB build cache never travels");
assert.deepEqual(KEEP_ON_SWAP, ["cache", "dev"]);
console.log("ok - texts and lists");
console.log("all passed");
