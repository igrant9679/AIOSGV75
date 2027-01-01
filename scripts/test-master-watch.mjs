import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/masterWatchRules.ts (rule 95). Run: node --experimental-strip-types scripts/test-master-watch.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { masterGap, isAnnouncer, gapText, backText, slotFile, mirrorPlan, NO_MASTER_ALERT_MS, scheduleHash, baseHashes, handBack, handBackText, yieldMaster } = await import(pathToFileURL(path.join(here, "..", "lib", "masterWatchRules.ts")).href);
const { cleanRemoteSchedules } = await import(pathToFileURL(path.join(here, "..", "lib", "scheduleRules.ts")).href);

const now = Date.UTC(2026, 11, 6, 20, 0);
const nodes = [
  { host: "IdrisLegion7", label: "Legion7", online: false, role: "primary" },
  { host: "WIN-C2ANEVBHN6Q", label: "Raider18", online: true, role: "workstation" },
  { host: "WINAI5", label: "LSI-CF1-WINAI5", online: true, role: "backup" },
];
const base = { enabled: true, master: null, leaseHolder: "IdrisLegion7", leaseExpiresAt: now - 25 * 60_000, now, nodes };

// rule 178: of two masters, exactly one steps down
const ai3 = { host: "NUCBOX_M7_Ultra", role: "primary", isMaster: true }, w06 = { host: "WIN-06", role: "backup", isMaster: true };
assert.equal(yieldMaster({ host: "WIN-06", role: "backup" }, [ai3, w06]), "NUCBOX_M7_Ultra", "a backup yields to a primary");
assert.equal(yieldMaster({ host: "NUCBOX_M7_Ultra", role: "primary" }, [ai3, w06]), null, "the primary keeps it");
assert.equal(yieldMaster({ host: "WIN-06", role: "backup" }, [{ ...ai3, isMaster: false }]), null, "no other master heard");
assert.equal(yieldMaster({ host: "WIN-06", role: "backup" }, [{ host: "win-06", role: "primary", isMaster: true }]), null, "never yields to itself");
assert.equal(yieldMaster({ host: "B", role: "backup" }, [{ host: "A", role: "backup", isMaster: true }]), "A", "same role: lower name wins");
assert.equal(yieldMaster({ host: "A", role: "backup" }, [{ host: "B", role: "backup", isMaster: true }]), null);
assert.equal(yieldMaster({ host: "P", role: "primary" }, [{ host: "A", role: "backup", isMaster: true }]), null, "a primary never yields to a backup");
assert.equal(yieldMaster({ host: "Z", role: "primary" }, [{ host: "A", role: "primary", isMaster: true }]), "A");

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

assert.equal(isAnnouncer(nodes, "WINAI5"), true, "the master is off: the backup speaks");
assert.equal(isAnnouncer(nodes, "WIN-C2ANEVBHN6Q"), false);
// rule 105: Idris-2 (DESKTOP-M…) and Sabine-1 (DESKTOP-P…) sort first by name; the master speaks while it is on
const fleet = [
  { host: "DESKTOP-M484Q7B", online: true, role: "workstation" },
  { host: "DESKTOP-P2HRJLJ", online: true, role: "workstation" },
  { host: "IdrisLegion7", online: true, role: "primary" },
  { host: "WINAI5", online: true, role: "backup" },
];
assert.equal(isAnnouncer(fleet, "IdrisLegion7", "IdrisLegion7"), true);
assert.equal(isAnnouncer(fleet, "DESKTOP-M484Q7B", "IdrisLegion7"), false, "not the struggling machine that sorts first");
assert.equal(isAnnouncer(fleet.map((n) => ({ ...n, isMaster: n.host === "WINAI5" })), "WINAI5"), true, "a backup holding the lease is the master");
assert.equal(isAnnouncer(fleet.filter((n) => n.role === "workstation"), "DESKTOP-M484Q7B"), true, "no master or backup on: by name, as before");
assert.equal(isAnnouncer(nodes, "IdrisLegion7"), false, "an off machine never speaks");
assert.equal(isAnnouncer([], "LONE"), true);
// rule 215: a machine whose last alert reached nobody is passed over for an hour, unless nobody can tell
const mute = (host, ago) => fleet.map((n) => (n.host === host ? { ...n, cantTell: now - ago } : n));
assert.equal(isAnnouncer(mute("IdrisLegion7", 60_000), "IdrisLegion7", "IdrisLegion7", now), false);
assert.equal(isAnnouncer(mute("IdrisLegion7", 60_000), "WINAI5", "IdrisLegion7", now), true, "the backup speaks meanwhile");
assert.equal(isAnnouncer(mute("IdrisLegion7", 61 * 60_000), "IdrisLegion7", "IdrisLegion7", now), true, "an hour later it is asked again");
assert.equal(isAnnouncer(fleet.map((n) => ({ ...n, cantTell: now })), "IdrisLegion7", "IdrisLegion7", now), true, "nobody can: as before");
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
assert.equal(shown.prompt.length, 9000);
assert.equal(shown.synthesizerId, undefined);
const full = cleanRemoteSchedules(raw, { full: true })[0];
assert.equal(full.prompt.length, 9000);
assert.equal(full.synthesizerId, "gpt");
assert.equal(full.createdAt, 7);
assert.equal(full.secret, undefined);
console.log("ok - the backup's copy runs exactly what the master runs");

{
  const a = { id: "a", title: "Librarian", prompt: "p", strategy: "single", agentIds: ["claude"], freq: "daily", time: "07:00", deliver: "vault", enabled: true, nextRun: 1, lastRun: 10 };
  const b = { id: "b", title: "Ops", prompt: "q", strategy: "single", agentIds: ["claude"], freq: "daily", time: "08:00", deliver: "telegram", enabled: true, nextRun: 2 };
  const c = { id: "c", title: "Monday", prompt: "r", strategy: "single", agentIds: ["claude"], freq: "weekly", weekday: 1, time: "09:00", deliver: "telegram", enabled: true, nextRun: 3 };
  assert.equal(scheduleHash(a), scheduleHash({ ...a, lastRun: 99, nextRun: 5, lastStatus: "x", createdAt: 4 }), "runs don't change what a schedule is");
  assert.notEqual(scheduleHash(a), scheduleHash({ ...a, enabled: false }));
  const base = baseHashes([a, b, c]);
  // on the backup: a ran later, b's time changed, c deleted, d added
  const theirs = [{ ...a, lastRun: 50, lastStatus: "saved to vault", nextRun: 9 }, { ...b, time: "09:30", nextRun: 9 }, { id: "d", title: "New one", prompt: "s", strategy: "single", agentIds: [], freq: "hourly", time: "00:00", deliver: "vault", enabled: true, nextRun: 9 }];
  const r = handBack([a, b, c], theirs, base);
  assert.deepEqual(r.added, ["New one"]);
  assert.deepEqual(r.edited, ["Ops"]);
  assert.deepEqual(r.removed, ["Monday"]);
  assert.deepEqual(r.retime.sort(), ["b", "d"]);
  const got = Object.fromEntries(r.list.map((s) => [s.id, s]));
  assert.equal(got.a.lastRun, 50, "a later run there is kept");
  assert.equal(got.a.nextRun, 1, "untouched: the primary's own next run stays");
  assert.equal(got.b.time, "09:30");
  assert.equal(got.c, undefined);
  assert.equal(handBack([a, b, c], [a, b, c], base).edited.length, 0);
  // a schedule the primary had deleted itself is not brought back unless the backup changed it
  assert.equal(handBack([a, b], [a, b, c], base).list.length, 2);
  // the primary's own extra schedule (made before the takeover copy) is kept
  assert.equal(handBack([a, b, c, { id: "e", title: "E" }], [a, b, c], base).list.length, 4);
  // a text that came shortened doesn't go over the whole one; its new time does
  const cut = handBack([b], [{ ...b, time: "09:30", prompt: "half", cut: true }], baseHashes([b])).list[0];
  assert.deepEqual([cut.time, cut.prompt, cut.cut], ["09:30", b.prompt, undefined]);
  assert.match(handBackText(r, "WINAI5"), /^Took back from WINAI5 .*added New one; changed Ops; deleted Monday\.$/);
  assert.match(handBackText({ added: [], edited: [], removed: [] }, "WINAI5"), /^Nothing to take back/);
  console.log("ok - the primary takes back what changed while the backup was in charge");
}
