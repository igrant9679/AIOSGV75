import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });

// Tests lib/rolloutRules.ts (rule 128): Update all as a staged rollout.
// Run: node --experimental-strip-types scripts/test-rollout.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { updatable, behind, planRollout, rolloutStep, rolloutText, blocksNewRollout, rolloutJobs } = await import(pathToFileURL(path.join(here, "..", "lib", "rolloutRules.ts")).href);

const m = (host, memGb, extra = {}) => ({ host, label: host, self: false, online: true, selfUpdate: 1, acceptsReplies: "edit", updatesAllowed: true, compare: { behind: 2, ahead: 0 }, memGb, ...extra });
const C = "c".repeat(40);

// 1. who can be sent an update
assert.equal(updatable(m("a", 8)), true);
assert.equal(updatable(m("a", 8, { selfUpdate: undefined })), false, "older version: update.cmd by hand");
assert.equal(updatable(m("a", 8, { selfUpdate: undefined, self: true })), true, "this machine always");
assert.equal(updatable(m("a", 8, { acceptsReplies: "off" })), false);
assert.equal(updatable(m("a", 8, { updatesAllowed: false })), false);
assert.equal(updatable(m("a", 8, { compare: { behind: 1, ahead: 2 } })), false, "local commits: by hand");
assert.equal(behind(m("a", 8, { compare: { behind: 3, ahead: 0, docsOnly: true } })), false);
assert.equal(behind(m("a", 8, { compare: null })), true, "unknown version: an update tells");
console.log("ok - who a rollout can include");

// 2. the plan: biggest first, this machine last, machines that are off at the end
{
  const p = planRollout([m("Raider18", 63, { self: true }), m("Sabine-1", 6), m("Area51", 63), m("Idris-2", 16), m("WINAI5", 46, { online: false })]);
  assert.equal(p.test.host, "Area51", "the biggest; a tie goes to another machine than this one");
  assert.deepEqual(p.rest.map((x) => x.host), ["Idris-2", "Sabine-1", "Raider18", "WINAI5"]);
}
assert.deepEqual(planRollout([m("a", 8), m("b", 8, { compare: { behind: 0, ahead: 0 } })]).all.map((x) => x.host), ["a"], "one machine: just send it");
assert.equal(planRollout([m("a", 8, { compare: { behind: 0, ahead: 0 } })]), null);
assert.deepEqual(planRollout([m("a", 8, { online: false }), m("b", 8, { online: false })]).all.length, 2, "only machines that are off: each waits for itself");
assert.equal(planRollout([m("a", 63, { updating: true }), m("b", 8), m("c", 6)]).test.host, "b", "one already updating is left out");
// rule 240: the others take its build, so a machine whose processor is full doesn't go first
{
  const p = planRollout([m("Legion7", 64, { cpu: 100 }), m("WINAI5", 46, { cpu: 37 }), m("Idris-2", 16, { cpu: 5 })]);
  assert.deepEqual([p.test.host, ...p.rest.map((x) => x.host)], ["WINAI5", "Legion7", "Idris-2"], "the biggest that has room");
}
assert.equal(planRollout([m("Legion7", 64, { cpu: 95 }), m("WINAI5", 46, { cpu: 99 }), m("Idris-2", 16, { cpu: 5 })]).test.host, "Legion7", "all big ones busy: still a big one, a small one can't give its build");
assert.equal(planRollout([m("a", 64), m("b", 46, { cpu: 5 })]).test.host, "a", "no figure isn't busy");
console.log("ok - the test machine is the biggest that is behind and has room; this machine goes last");

// 3. following it
const r = { id: "ro-1", commit: C, by: "x", startedAt: 0, state: "testing", test: { host: "Area51", label: "Area51", jobId: "sj-1" }, rest: [{ host: "b", label: "b", jobId: undefined }], at: 0 };
assert.equal(rolloutStep(r, { testJob: { status: "running" }, restJobs: [], now: 60_000 }).do, "wait");
assert.equal(rolloutStep(r, { testJob: { status: "done" }, restJobs: [], now: 60_000 }).do, "send-rest");
assert.equal(rolloutStep(r, { testJob: { status: "running" }, testServes: C, restJobs: [], now: 60_000 }).do, "send-rest", "serving it is enough");
const held = rolloutStep(r, { testJob: { status: "error", error: "Cannot find module '@tailwindcss/postcss'" }, restJobs: [], now: 60_000 });
assert.equal(held.do, "hold");
assert.match(held.why, /Area51 couldn't update to ccccccc: Cannot find module/);
assert.equal(rolloutStep(r, { testJob: { status: "expired" }, restJobs: [], now: 60_000 }).do, "hold");
assert.equal(rolloutStep(r, { testJob: null, restJobs: [], now: 11 * 60_000 }).do, "hold", "a lost job");
const rest = { ...r, state: "rest" };
assert.equal(rolloutStep(rest, { restJobs: [{ status: "running" }, null], now: 0 }).do, "wait");
assert.equal(rolloutStep(rest, { restJobs: [{ status: "done" }, { status: "error" }, null], now: 0 }).do, "done");
console.log("ok - the rest go only once the test machine updated; a failure holds them");

// 4. what Versions says
assert.match(rolloutText(r), /Updating Area51 to ccccccc first; the other 1 follow/);
assert.match(rolloutText({ ...r, state: "held", note: "Area51 couldn't update." }), /^Held: Area51 couldn't update\. The other 1 keep/);
assert.match(rolloutText({ ...r, state: "done" }, ["Sabine-1"]), /didn't update: Sabine-1/);
assert.equal(rolloutText({ ...r, state: "cancelled" }), null);
console.log("ok - Versions says where the rollout is");

// 5. which rollout stops a new Update all
assert.equal(blocksNewRollout(null), false);
assert.equal(blocksNewRollout(r), true, "the test machine is being tried");
assert.equal(blocksNewRollout({ ...r, state: "rest" }), false, "only waiting on updates already sent");
assert.equal(blocksNewRollout({ ...r, state: "held" }), false);
assert.equal(blocksNewRollout({ ...r, state: "done" }), false);
{
  const p = planRollout([m("Legion7", 64), m("Idris-2", 16, { updating: true }), m("WINAI5", 46)]);
  assert.deepEqual([p.test.host, ...p.rest.map((x) => x.host)], ["Legion7", "WINAI5"], "a machine still updating is left out");
}
console.log("ok - only a rollout still trying its first machine holds up the next");
// rule 217: its requests are told when it ends, so none of them rings by itself
assert.deepEqual(rolloutJobs({ test: { host: "A", label: "A", jobId: "sj-1" }, rest: [{ host: "B", label: "B", jobId: "sj-2" }, { host: "C", label: "C", off: true }] }), ["sj-1", "sj-2"]);
assert.deepEqual(rolloutJobs(null), []);
