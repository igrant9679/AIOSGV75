import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/quietRules.ts (rule 100). Run: node --experimental-strip-types scripts/test-quiet.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { QUIET_ALERT_MS, strainOf, watchReason, quietStep, quietText, backText } = await import(pathToFileURL(path.join(here, "..", "lib", "quietRules.ts")).href);

const min = 60_000;
const now = Date.UTC(2026, 11, 6, 23, 30);
const strained = { cpu: 100, memUsed: 80, memTotalGb: 16, commitUsed: 91, top: [{ name: "claude.exe", count: 18, gb: 4.5 }] };
const calm = { cpu: 20, memUsed: 40, memTotalGb: 32, commitUsed: 50, top: [{ name: "claude.exe", count: 3, gb: 1 }] };

assert.deepEqual(strainOf(strained), ["memory 91%", "CPU 100%", "18 Claude processes"]);
assert.deepEqual(strainOf(calm), []);
assert.deepEqual(strainOf(undefined), []);
assert.deepEqual(strainOf({ memUsed: 88, memTotalGb: 16 }), ["memory 88%"], "physical memory when there is no commit figure");
console.log("ok - what was wrong when last heard from");

assert.equal(watchReason({ host: "a", ts: 0, role: "workstation", load: calm }), null, "a healthy workstation switched off is no news");
assert.equal(watchReason({ host: "a", ts: 0, role: "workstation", load: strained }), "strained");
assert.equal(watchReason({ host: "a", ts: 0, role: "primary" }), "master");
assert.equal(watchReason({ host: "a", ts: 0, role: "workstation", isMaster: true }), "master");
assert.equal(watchReason({ host: "a", ts: 0, role: "backup", load: calm }), "backup");
console.log("ok - who is watched");

const idris2 = { host: "DESKTOP-M484Q7B", label: "Idris-2-16gb", online: false, role: "workstation", ts: now - 20 * min, load: strained };
const raider = { host: "WIN-C2ANEVBHN6Q", label: "Raider18", online: false, role: "workstation", ts: now - 40 * min, load: calm };
const legion = { host: "IdrisLegion7", label: "IdrisLegion7", online: true, role: "primary", ts: now, load: calm };
const self = { host: "DESKTOP-P2HRJLJ", label: "Sabine-1", online: true, self: true, ts: now };

let r = quietStep([idris2, raider, legion, self], {}, now);
assert.deepEqual(r.quiet.map((n) => n.host), ["DESKTOP-M484Q7B"], "Raider18 was fine: switched off as usual");
assert.equal(r.state["DESKTOP-M484Q7B"].since, idris2.ts);
assert.equal(r.back.length, 0);

r = quietStep([idris2, raider, legion, self], r.state, now + 5 * min);
assert.equal(r.quiet.length, 0, "said once per silence");

assert.equal(quietStep([{ ...idris2, ts: now - QUIET_ALERT_MS + min }], {}, now).quiet.length, 0, "not yet: an update's restart takes a couple of minutes");
assert.equal(quietStep([{ ...idris2, ts: now - 7 * 60 * min }], {}, now).quiet.length, 0, "off for hours before anyone looked: nothing to say");
assert.equal(quietStep([{ ...idris2, ts: 0 }], {}, now).quiet.length, 0, "never heard from");

const told = { "DESKTOP-M484Q7B": { since: idris2.ts, alertedAt: now - 30 * min } };
r = quietStep([{ ...idris2, online: true, ts: now }, legion], told, now);
assert.deepEqual(r.back.map((b) => [b.node.host, b.minutes]), [["DESKTOP-M484Q7B", 20]]);
assert.deepEqual(r.state, {}, "cleared once back");

r = quietStep([{ ...idris2, ts: now - 16 * min }], told, now);
assert.equal(r.quiet.length, 1, "a NEW silence (it came back in between) is said again");
console.log("ok - once per silence, and once when back");

// rule 215: a machine whose own connection isn't steady says nothing about the others, and claims nothing
const idrisHost = "DESKTOP-M484Q7B";
r = quietStep([idris2, { ...legion, online: false, ts: now - 20 * min }], {}, now, 85, { judge: false });
assert.deepEqual([r.quiet, r.back, r.state], [[], [], {}]);
// a silence nobody was told about: tried again when `again` allows, and no "is back" for it
const untold = { [idrisHost]: { since: idris2.ts, tried: { WINAI5: { at: now - 2 * min, n: 1 } } } };
assert.equal(quietStep([idris2, legion], untold, now, 85, { again: () => false }).quiet.length, 0);
r = quietStep([idris2, legion], untold, now, 85, { again: () => true });
assert.equal(r.quiet.length, 1, "said now, by this machine");
assert.equal(r.state[idrisHost].tried.WINAI5.n, 1, "who tried is kept");
r = quietStep([{ ...idris2, online: true, ts: now }, legion], untold, now);
assert.deepEqual([r.back, r.state], [[], {}], "the owner never heard it was gone, so nothing about it being back");
r = quietStep([{ ...idris2, online: true, ts: now }, legion], { [idrisHost]: { since: idris2.ts, alertedAt: now - min, told: false } }, now);
assert.equal(r.back.length, 0, "a send that never finished isn't told either");
assert.equal(quietStep([idris2, legion], told, now + min, 85, { again: () => true }).quiet.length, 0, "told stays told");
console.log("ok - rule 215: only a steady machine judges, and told means told");

let t = quietText([idris2], { "DESKTOP-M484Q7B": { answers: true, wakeable: true } }, now);
assert.equal(t.title, "Idris-2-16gb went quiet");
assert.match(t.body, /^Nothing heard from Idris-2-16gb since \d+:\d\d (AM|PM) \(20 min\)\./);
assert.match(t.body, /struggling \(memory 91%, CPU 100%, 18 Claude processes\), so it has probably frozen\./);
assert.match(t.body, /still answers on the network/);
assert.doesNotMatch(t.body, /wake/i, "it is on: waking is no help");

t = quietText([{ ...legion, online: false, ts: now - 16 * min }], { IdrisLegion7: { answers: false, wakeable: true } }, now);
assert.match(t.body, /doesn't answer on the network: switched off, asleep, or its connection dropped\. Fleet → Wake & power cuts can try to wake it\./);
assert.match(t.body, /It was the master: the backup should take over/);

t = quietText([{ ...legion, online: false, role: "backup", ts: now - 16 * min }], {}, now);
assert.match(t.body, /It is the backup: if the master goes off now, nothing takes over\./);
assert.doesNotMatch(t.body, /network/, "not on this machine's network: no guess");

t = quietText([{ ...idris2, ts: now - 20 * min }, { ...legion, online: false, ts: now - 18 * min }], {}, now);
assert.equal(t.title, "2 machines went quiet at once");
assert.match(t.body, /^Idris-2-16gb and IdrisLegion7: nothing heard since about/);
assert.match(t.body, /power cut/);
assert.match(t.body, /IdrisLegion7 was the master/);

t = quietText([{ ...idris2, ts: now - 60 * min }, { ...legion, online: false, ts: now - 16 * min }], {}, now);
assert.equal(t.title, "2 machines went quiet", "far apart: each its own story");
assert.equal(t.body.split("\n").length, 2);
console.log("ok - what the owner is told");

assert.deepEqual(backText([{ node: idris2, minutes: 55 }]), { title: "Idris-2-16gb is back", body: "Checking in again after 55 min quiet." });
assert.equal(backText([{ node: idris2, minutes: 5 }, { node: legion, minutes: 9 }]).title, "2 machines are back");
// rule 131: why it was gone, from its own System log
const why = { [idris2.host]: "It restarted at 9:58 AM (Windows Update)." };
assert.equal(backText([{ node: idris2, minutes: 15 }], why).body, "Checking in again after 15 min quiet. It restarted at 9:58 AM (Windows Update).");
assert.equal(backText([{ node: idris2, minutes: 15 }, { node: legion, minutes: 9 }], why).body, "Idris-2-16gb (quiet 15 min): it restarted at 9:58 AM (Windows Update); " + (legion.label || legion.host) + " (quiet 9 min).");
console.log("ok - why it was gone, when it is back");
console.log("all passed");
