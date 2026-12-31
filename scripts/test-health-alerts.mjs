import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/healthAlertRules.ts (rule 237): a health check is told once, and "healthy again" only when it is.
// Run: node --experimental-strip-types scripts/test-health-alerts.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { hasCard, healthAlerts, EASED_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "healthAlertRules.ts")).href);
const MIN = 60_000;
const T0 = new Date(2026, 11, 26, 13, 13).getTime();
const c = (level, extra = {}) => [{ id: "vault-sync", label: "OneDrive sync", level, detail: "It isn't syncing.", ...extra }];
/** the levels one after the other, as Health looked: what was said each time */
const play = (...steps) => {
  let mem = {};
  return steps.map(([min, level, extra]) => {
    const r = healthAlerts(c(level, extra), mem, T0 + min * MIN);
    mem = JSON.parse(JSON.stringify({ notified: r.notified, eased: r.eased })); // as it is read back from the file
    return r.say.map((s) => s.slice(0, 1));
  });
};

// 26 Dec 2026: failing from 1:13 PM, a warning from 5:20 PM ("restarts it at 5:35"), well at 5:45 PM
assert.deepEqual(play([0, "fail"], [10, "fail"], [247, "warn"], [260, "warn"], [272, "ok"], [280, "ok"]), [["⚠"], [], [], [], ["✅"], []]);
// swinging between failing and a warning is one problem
assert.deepEqual(play([0, "fail"], [5, "warn"], [10, "fail"], [15, "warn"], [20, "fail"], [25, "ok"]), [["⚠"], [], [], [], [], ["✅"]]);
// a warning for hours, then failing again: news again
assert.deepEqual(play([0, "fail"], [5, "warn"], [6 + EASED_MS / MIN, "fail"]), [["⚠"], [], ["⚠"]]);
// only ever a warning: nothing to say, and nothing to take back
assert.deepEqual(play([0, "warn"], [5, "ok"], [10, "warn"]), [[], [], []]);
// another duty told it (rule 235): only the recovery is said here
assert.deepEqual(play([0, "fail", { told: true }], [5, "fail"], [10, "ok"]), [[], [], ["✅"]]);
// what has a card of its own in the Inbox isn't told here, nor that it is over
assert.deepEqual(play([0, "fail", { card: true }], [5, "fail", { card: true }], [10, "ok"]), [[], [], []]);
// told before it had one: then that it is over is still said
assert.deepEqual(play([0, "fail"], [5, "fail", { card: true }], [10, "ok"]), [["⚠"], [], ["✅"]]);
assert.deepEqual([["claude-login", "fail", "out"], ["claude-login", "fail", "failing"], ["hermes-signin", "fail"]].map(([id, level, signIn]) => hasCard({ id, level, signIn })), [true, true, true]);
// Claude Code isn't installed: no card, so Health says it
assert.deepEqual([["claude-login", "fail"], ["claude-login", "warn", "soon"], ["vault-sync", "fail"]].map(([id, level, signIn]) => hasCard({ id, level, signIn })), [false, false, false]);
// couldn't be judged: neither well nor failing
assert.deepEqual(play([0, "fail"], [5, "skip"], [10, "fail"], [15, "info"]), [["⚠"], [], [], ["✅"]]);
// the words
assert.equal(healthAlerts(c("fail", { fix: "Start it." }), {}, T0).say[0], "⚠️ OneDrive sync: It isn't syncing.\nFix: Start it.");
assert.equal(healthAlerts(c("ok"), { notified: { "vault-sync": "fail" } }, T0).say[0], "✅ OneDrive sync is healthy again.");
console.log("health alerts: ok");
