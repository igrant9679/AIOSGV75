import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/masterWatchRules.ts (rule 95). Run: node --experimental-strip-types scripts/test-master-watch.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { masterGap, isAnnouncer, gapText, backText, slotFile, mirrorPlan, NO_MASTER_ALERT_MS } = await import(pathToFileURL(path.join(here, "..", "lib", "masterWatchRules.ts")).href);
const { cleanRemoteSchedules } = await import(pathToFileURL(path.join(here, "..", "lib", "scheduleRules.ts")).href);

const now = Date.UTC(2026, 11, 6, 20, 0);
const nodes = [
  { host: "IdrisLegion7", label: "Legion7", online: false, role: "primary" },
  { host: "WIN-C2ANEVBHN6Q", label: "Raider18", online: true, role: "workstation" },
  { host: "WINAI5", label: "LSI-CF1-WINAI5", online: true, role: "backup" },
];
const base = { enabled: true, master: null, leaseHolder: "IdrisLegion7", leaseExpiresAt: now - 25 * 60_000, now, nodes };

assert.equal(masterGap({ ...base, master: "IdrisLegion7" }), null);
assert.equal(masterGap({ ...base, enabled: false }), null);
assert.equal(masterGap({ ...base, selfSyncStalled: true }), null, "a machine whose OneDrive stopped can't judge");
assert.equal(masterGap({ ...base, frontMaster: "IdrisLegion7" }), null, "the front hears a master");
const g = masterGap(base);
assert.equal(g.since, now - 25 * 60_000);
assert.equal(g.holderLabel, "Legion7");
assert.deepEqual(g.backupsOn, ["LSI-CF1-WINAI5"]);
assert.equal(g.minutes, 25);
assert.equal(masterGap({ ...base, leaseHolder: null, leaseExpiresAt: 0 }).since, 0, "never a lease: no since");
assert.ok(NO_MASTER_ALERT_MS > 6 * 60_000, "longer than a backup takes to step in");
console.log("ok - a gap is only judged by a machine that can see it");

assert.equal(isAnnouncer(nodes, "WIN-C2ANEVBHN6Q"), true);
assert.equal(isAnnouncer(nodes, "WINAI5"), false);
assert.equal(isAnnouncer(nodes, "IdrisLegion7"), false, "an off machine never speaks");
assert.equal(isAnnouncer([], "LONE"), true);
console.log("ok - one machine speaks for the fleet");

const t = gapText(g);
assert.match(t.title, /^Nothing is master since \d{1,2}:\d\d (AM|PM)$/);
assert.match(t.body, /Legion7 \(the master\) is off/);
assert.match(t.body, /LSI-CF1-WINAI5 should have taken over/);
const t2 = gapText(masterGap({ ...base, nodes: nodes.map((n) => ({ ...n, role: n.role === "backup" ? "workstation" : n.role })) }));
assert.match(t2.body, /No machine that is on is set to take over/);
assert.equal(gapText({ ...g, since: 0 }).title, "Nothing is master");
assert.match(backText("Legion7", 185).body, /3 h/);
assert.match(backText("Legion7", 12).body, /12 min/);
console.log("ok - what the owner is told");

assert.equal(slotFile("sch_1733.ab", 1765051200000.4), "sch_1733_ab--1765051200000.json");
assert.ok(!slotFile("../../x", 1).includes("/"));
console.log("ok - slot files are safe names");

assert.equal(mirrorPlan({ role: "workstation", isMaster: false, mirrorAt: 5, adoptedAt: 0 }), "none");
assert.equal(mirrorPlan({ role: "primary", isMaster: true, mirrorAt: 5, adoptedAt: 0 }), "none");
assert.equal(mirrorPlan({ role: "backup", isMaster: false, mirrorAt: 5, adoptedAt: 0 }), "mirror");
assert.equal(mirrorPlan({ role: "backup", isMaster: true, mirrorAt: 5, adoptedAt: 0 }), "adopt");
assert.equal(mirrorPlan({ role: "backup", isMaster: true, mirrorAt: 5, adoptedAt: 9 }), "none", "once per takeover");
assert.equal(mirrorPlan({ role: "backup", isMaster: true, mirrorAt: 0, adoptedAt: 0 }), "none", "no copy: nothing to put in place");
console.log("ok - the backup copies, and takes over once");

const long = "x".repeat(9000);
const raw = { schedules: [{ id: "a", title: "T", prompt: long, strategy: "single", agentIds: ["claude"], synthesizerId: "gpt", createdAt: 7, freq: "daily", time: "07:00", deliver: "telegram", enabled: true, nextRun: 99, secret: "no" }] };
const shown = cleanRemoteSchedules(raw)[0];
assert.equal(shown.prompt.length, 4000);
assert.equal(shown.synthesizerId, undefined);
const full = cleanRemoteSchedules(raw, { full: true })[0];
assert.equal(full.prompt.length, 9000);
assert.equal(full.synthesizerId, "gpt");
assert.equal(full.createdAt, 7);
assert.equal(full.secret, undefined);
console.log("ok - the backup's copy runs exactly what the master runs");
