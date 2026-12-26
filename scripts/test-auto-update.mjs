import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/autoUpdateRules.ts (rule 218): a network that installs releases by itself, only when the owner switched it on.
// Run: node --experimental-strip-types scripts/test-auto-update.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { cleanAutoSettings, cleanAutoState, releaseReady, autoStep, autoLine, SETTLE_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "autoUpdateRules.ts")).href);

const MIN = 60_000;
const NOW = new Date(2026, 11, 26, 14, 0).getTime();
const C = "a".repeat(40);
const D = "b".repeat(40);
const on = { on: true, at: NOW - 60 * MIN, by: "PC-1" };
const origin = { branch: "main", commit: C, released: true, releaseAt: NOW - 10 * MIN };

// 1. off unless clearly on
for (const v of [null, undefined, "on", {}, { on: "true" }, { on: 1 }, []]) assert.equal(cleanAutoSettings(v).on, false);
assert.deepEqual(cleanAutoSettings({ on: true, at: 5, by: "PC-1\n<b>" }), { on: true, at: 5, by: "PC-1  b" });
assert.equal(releaseReady({ on: false }, origin, null, NOW), false);
assert.equal(cleanAutoState({ commit: "../x", at: 1 }), null);
console.log("ok - off unless the file clearly says on");

// 2. only a release, only from main, and not in its first minutes
assert.equal(releaseReady(on, origin, null, NOW), true);
assert.equal(releaseReady(on, { ...origin, released: false }, null, NOW), false, "a plain commit on main is never installed by itself");
assert.equal(releaseReady(on, { ...origin, released: undefined }, null, NOW), false, "read by an older version: unknown");
assert.equal(releaseReady(on, { ...origin, branch: "work" }, null, NOW), false);
assert.equal(releaseReady(on, { ...origin, error: "git fetch failed" }, null, NOW), false, "GitHub didn't answer: what is known may be old");
assert.equal(releaseReady(on, { ...origin, releaseAt: NOW - SETTLE_MS + 1000 }, null, NOW), false);
assert.equal(releaseReady(on, { ...origin, commit: "abc" }, null, NOW), false);
console.log("ok - only a stamped release on main, five minutes after it went out");

// 3. once per release; a failed start is tried three times
assert.equal(releaseReady(on, origin, { commit: C, at: NOW - 300 * MIN, by: "PC-1" }, NOW), false, "started: never again by itself");
assert.equal(releaseReady(on, origin, { commit: C, at: NOW - 300 * MIN, by: "PC-1", left: "x" }, NOW), false);
assert.equal(releaseReady(on, origin, { commit: D, at: NOW, by: "PC-1" }, NOW), true, "that was the one before");
const err = (tries, ago) => ({ commit: C, at: NOW - ago * MIN, by: "PC-1", tries, error: "no answer" });
assert.equal(releaseReady(on, origin, err(1, 10), NOW), false);
assert.equal(releaseReady(on, origin, err(1, 31), NOW), true);
assert.equal(releaseReady(on, origin, err(3, 300), NOW), false);
console.log("ok - a release is started once, a failed start is tried again");

// 4. what else is going on
const m = (label, behind, x = {}) => ({ label, online: true, compare: { behind, ahead: 0 }, job: { status: "done" }, ...x });
const two = [m("PC-1", 3), m("PC-2", 3)];
assert.equal(autoStep(origin, two, null, false).do, "install");
assert.equal(autoStep(origin, two, { state: "done", commit: D }, false).do, "install");
assert.equal(autoStep(origin, two, { state: "held", commit: D }, false).do, "install", "the one before got stuck: the new one may be its repair");
assert.equal(autoStep(origin, two, null, true).do, "wait", "the fleet is paused");
assert.equal(autoStep(origin, two, { state: "testing", commit: C }, false).do, "wait");
assert.equal(autoStep(origin, two, { state: "rest", commit: D }, false).do, "wait");
for (const state of ["held", "cancelled", "done"]) assert.equal(autoStep(origin, two, { state, commit: C }, false).do, "leave", `the owner's own ${state} rollout of it is theirs`);
assert.equal(autoStep(origin, [m("PC-1", 3), m("PC-2", 3, { job: { status: "running" } })], null, false).do, "wait", "pressed on another machine");
assert.equal(autoStep(origin, [m("PC-1", 3), m("PC-2", 3, { building: true })], null, false).do, "wait");
assert.equal(autoStep(origin, [m("PC-1", 0), m("PC-2", 3, { online: false })], null, false).do, "leave");
assert.equal(autoStep(origin, [m("PC-1", 2, { compare: { behind: 2, ahead: 0, docsOnly: true } })], null, false).do, "leave");
assert.equal(autoStep(origin, [m("PC-1", 0, { compare: null })], null, false).do, "leave", "an unknown version is the owner's to look at");
console.log("ok - waits for the pause and for updates under way, leaves alone what the owner started or stopped");

// 5. the line under the switch
assert.equal(autoLine({ on: false }, err(1, 1), NOW), null);
assert.equal(autoLine(on, null, NOW), "Nothing to install since it was switched on.");
assert.equal(autoLine({ ...on, at: NOW }, { commit: C, at: NOW - MIN, by: "PC-1" }, NOW), "Nothing to install since it was switched on.");
assert.equal(autoLine(on, { commit: C, at: NOW - 5 * MIN, by: "PC-1" }, NOW), "Last: aaaaaaa, started today at 1:55 PM.");
assert.equal(autoLine(on, { commit: C, at: NOW - 5 * MIN, by: "PC-1", left: "no machine that is on was behind it" }, NOW), "aaaaaaa was left alone: no machine that is on was behind it.");
assert.match(autoLine(on, err(1, 5), NOW), /It is tried again\.$/);
assert.match(autoLine(on, err(3, 5), NOW), /Press Update all\.$/);
console.log("ok - it says what it did last");
