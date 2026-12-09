// node --experimental-strip-types scripts/test-cpu.mjs — lib/cpuRules.ts (rule 122)
import assert from "node:assert/strict";
import { BUSY_AT, busySince, cpuShares, cpuText, cpuVerdict, quietLine, quietReason } from "../lib/cpuRules.ts";

// 60 s between readings on 4 cores = 240 processor-seconds available
const prev = [
  { pid: 1, name: "claude", cpu: 100 },
  { pid: 2, name: "claude", cpu: 50 },
  { pid: 3, name: "node", cpu: 1000 },
  { pid: 4, name: "Idle", cpu: 5 },
  { pid: 9, name: "old", cpu: 70 },
];
const cur = [
  { pid: 1, name: "claude", cpu: 160 }, // +60
  { pid: 2, name: "claude", cpu: 110 }, // +60
  { pid: 3, name: "node", cpu: 1048 }, // +48
  { pid: 4, name: "Idle", cpu: 5 }, // nothing
  { pid: 9, name: "reused", cpu: 2 }, // the pid was reused: a new process, its own total
  { pid: 10, name: "brandnew", cpu: 9999 }, // new: capped at the interval
];
const s = cpuShares(prev, cur, 60_000, 4, (p) => (p.name === "node" ? "Daedalus build" : p.name));
assert.deepEqual(s[0], { name: "brandnew", count: 1, pct: 100 }, "a new process counts at most the whole interval");
assert.deepEqual(s.find((x) => x.name === "claude"), { name: "claude", count: 2, pct: 50 }, "grouped: 120 of 240");
assert.deepEqual(s.find((x) => x.name === "Daedalus build"), { name: "Daedalus build", count: 1, pct: 20 }, "labelled");
assert.deepEqual(s.find((x) => x.name === "reused"), { name: "reused", count: 1, pct: 1 });
assert.equal(s.find((x) => x.name === "Idle"), undefined, "unchanged: nothing used");
assert.deepEqual(cpuShares(null, cur, 60_000, 4), [], "no earlier reading: nothing to compare");
assert.deepEqual(cpuShares(prev, cur, 0, 4), []);
console.log("ok - shares between two readings");

assert.equal(busySince(undefined, 95, 1000), 1000);
assert.equal(busySince(500, 99, 1000), 500, "still busy: since the first busy sample");
assert.equal(busySince(500, 40, 1000), undefined, "quiet again");
assert.equal(busySince(500, undefined, 1000), undefined, "unknown is not busy");
assert.equal(BUSY_AT, 90);
console.log("ok - busy since");

const now = 100 * 60_000;
const top = [{ name: "claude", count: 9, pct: 61 }, { name: "Daedalus build", count: 1, pct: 30 }];
assert.equal(cpuText(top), "claude ×9 61%, Daedalus build 30%");
const w = cpuVerdict({ cpu: 100, cpuTop: top, busySince: now - 25 * 60_000 }, now);
assert.equal(w.level, "warn");
assert.match(w.detail, /^The processor has been at 90% or more for 25 min \(now 100%\): claude ×9 61%, Daedalus build 30%\./);
assert.match(w.fix, /Close Claude sessions/);
assert.match(cpuVerdict({ cpu: 100, cpuTop: [{ name: "Daedalus build", count: 1, pct: 80 }], busySince: now - 11 * 60_000 }, now).fix, /building/);
assert.equal(cpuVerdict({ cpu: 97, cpuTop: top, busySince: now - 5 * 60_000 }, now).level, "info", "busy, but not for 10 minutes yet");
assert.deepEqual(cpuVerdict({ cpu: 12 }, now), { level: "ok", detail: "12%." });
assert.equal(cpuVerdict({}, now), null, "no reading: no check");
console.log("ok - the Health verdict");

const at = 500 * 60_000;
const hot = quietReason({ at, cpu: 100, busySince: at - 130 * 60_000, cpuTop: top, memUsed: 87 });
assert.equal(hot.said, "processor at 100% for 2 h 10 min (claude ×9 61%, Daedalus build 30%)");
assert.match(hot.hint, /still on but too busy/);
assert.equal(quietReason({ at, cpu: 100, memUsed: 87 }).said, "processor at 100%", "an older version: no duration, no names");
assert.equal(quietReason({ at, cpu: 30, memUsed: 70, commitUsed: 96, idleClaude: [1, 2, 3] }).said, "memory 96% used; 3 Claude sessions idle 2 h or more", "commit beats RAM");
const calm = quietReason({ at, cpu: 12, memUsed: 50 });
assert.equal(calm.said, null);
assert.match(calm.hint, /switched off/);
assert.match(quietReason(undefined).hint, /Wake it/);
assert.match(quietLine({ at, cpu: 99, memUsed: 40 }), /^Last report: processor at 99%\. It is probably still on/);
assert.match(quietLine({ at, cpu: 5, memUsed: 40 }), /^Its last report looked normal/);
console.log("ok - why a machine went quiet");
console.log("all passed");
