import assert from "node:assert/strict";
import { cleanLook, lookDue, LOOK_EVERY, lookText, parentsOf, plainName, sessionShare, toolName, wantsLook, whoUses } from "../lib/cpuLookRules.ts";
import { cpuShares, cpuVerdict } from "../lib/cpuRules.ts";
import { givesWay } from "../lib/giveWayRules.ts";

// Rules 272 and 273: who uses the processor, and coding sessions that give way.
// Run: node --experimental-strip-types scripts/test-cpu-look.mjs
let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };
const T0 = 1_000_000_000;

t("a program hidden from the last reading counts nothing, a new one its whole time", () => {
  const sum = { total: 0, at: T0 };
  const prev = [{ pid: 5, name: "node", cpu: 10 }];
  const cur = [
    { pid: 0, name: "System Idle Process", cpu: 9e6 },
    { pid: 5, name: "node", cpu: 34, born: T0 - 9e6 },
    { pid: 7, name: "Indexer", cpu: 80_000, born: T0 - 9e6 }, // protected: the quick reading had no time for it
    { pid: 9, name: "worker", cpu: 12, born: T0 + 5000 },
  ];
  assert.deepEqual(cpuShares(prev, cur, 60_000, 4, (p) => p.name, sum), [{ name: "node", count: 1, pct: 10 }, { name: "worker", count: 1, pct: 5 }]);
  assert.equal(Math.round(sum.total), 15, "the sum is what has a name");
});

t("Windows' programs by what they are for, script runners by their tool", () => {
  assert.equal(plainName("WmiPrvSE.exe"), "Windows' information service (WMI)");
  assert.equal(plainName("SearchIndexer"), "Windows Search");
  assert.equal(plainName("Photoshop.exe"), "Photoshop");
  assert.equal(toolName('node C:\\code\\shop\\node_modules\\tinypool\\dist\\entry\\process.js'), "vitest");
  assert.equal(toolName('node "C:\\code\\shop\\node_modules\\typescript\\bin\\tsc" --noEmit'), "tsc");
  assert.equal(toolName('node C:\\code\\shop\\node_modules\\next\\dist\\bin\\next build'), "next build");
  assert.equal(toolName('node C:\\code\\shop\\node_modules\\next\\dist\\bin\\next start'), null);
  // rule 340: what a build starts runs through Next's own copy of jest-worker: neither jest nor "processChild.js"
  assert.equal(toolName('node C:\\code\\shop\\node_modules\\next\\dist\\compiled\\jest-worker\\processChild.js'), "next build");
  assert.equal(toolName('node C:\\code\\shop\\node_modules\\jest\\bin\\jest.js'), "jest");
  assert.equal(toolName(undefined), null);
});

// a session (100) runs a shell that runs a test runner, which starts a fresh program per test file
const runner = 'node C:\\code\\shop\\node_modules\\vitest\\vitest.mjs run';
const worker = 'node C:\\code\\shop\\node_modules\\tinypool\\dist\\entry\\process.js';
const progs = [
  { pid: 0, name: "Idle", used: 10_000 },
  { pid: 50, name: "node.exe", cmd: "node next start", born: T0 - 5e6, used: 1600 }, // Daedalus
  { pid: 51, parent: 50, name: "powershell.exe", born: T0 + 10, used: 800, fresh: true },
  { pid: 60, parent: 50, name: "claude.exe", born: T0 - 9e5, used: 100 }, // a session Daedalus started
  { pid: 61, parent: 60, name: "git.exe", born: T0 + 20, used: 700, fresh: true },
  { pid: 100, parent: 90, name: "claude.exe", born: T0 - 8e5, used: 400 },
  { pid: 110, parent: 100, name: "bash.exe", born: T0 - 60_000, used: 0 },
  { pid: 120, parent: 110, name: "node.exe", cmd: runner, born: T0 - 59_000, used: 2000 },
  ...Array.from({ length: 30 }, (_, i) => ({ pid: 200 + i, parent: 120, name: "node.exe", cmd: worker, born: T0 + i * 500, used: 1200, fresh: true })),
  { pid: 300, parent: 110, name: "SearchIndexer.exe", born: T0 - 7e6, used: 6400 }, // its real parent has gone: 110 is a younger program with that number
  { pid: 400, name: "tiny.exe", used: 60 },
];
const seen = { ms: 20_000, cores: 4, progs };
const sessions = [{ pid: 100, name: "The shop's checkout" }, { pid: 60, name: "Notes" }];
const look = whoUses(seen, { at: T0, sessions, server: 50 });

t("a session with everything it started, also what is gone again; Daedalus with its own", () => {
  assert.deepEqual(look.parts[0], { kind: "session", who: "The shop's checkout", pct: 48, starts: 30, what: "vitest ×31" });
  assert.deepEqual(look.parts.slice(1).map((p) => [p.kind, p.who, p.pct]), [["program", "Windows Search", 8], ["own", "Daedalus", 3], ["session", "Notes", 1]]);
  assert.equal(look.starts, 32);
  assert.equal(look.busy, 60, "idle time is nobody's");
  assert.equal(lookText(look, 2), "the session “The shop's checkout” 48% (vitest ×31), Windows Search 8%");
  assert.ok(sessionShare(look) > 0.8);
  assert.deepEqual(parentsOf(progs.at(-2), new Map(progs.map((p) => [p.pid, p]))), [], "a younger “parent” is another program with that number");
});

t("when to look: two samples in a row, at most every quarter of an hour", () => {
  assert.equal(wantsLook({ cpu: 57, rest: 40 }), true);
  assert.equal(wantsLook({ cpu: 57, rest: 5 }), false, "explained already");
  assert.equal(wantsLook({ cpu: 96, rest: 0 }), true, "full: whose work is it");
  assert.equal(wantsLook({ cpu: 21, rest: 18 }), false);
  assert.equal(wantsLook({}), false);
  assert.equal(lookDue({ now: T0, asked: 1 }), false);
  assert.equal(lookDue({ now: T0, asked: 2 }), true);
  assert.equal(lookDue({ now: T0, asked: 9, lastAt: T0 - LOOK_EVERY + 1 }), false);
});

t("what another machine says is cut to size", () => {
  assert.equal(cleanLook(null), undefined);
  assert.equal(cleanLook({ at: 1 }), undefined);
  const c = cleanLook({ at: 5, seconds: 20, busy: 400, starts: "x", parts: [{ kind: "odd", who: "a".repeat(300), pct: 900, what: "v" }, { who: "" }, null] });
  assert.deepEqual([c.busy, c.starts, c.parts.length, c.parts[0].kind, c.parts[0].who.length, c.parts[0].pct], [100, 0, 1, "program", 80, 100]);
  assert.deepEqual(cleanLook(JSON.parse(JSON.stringify(look))), look);
});

t("Health: a full processor whose work gives way is told, not warned about", () => {
  const busy = { cpu: 100, busySince: T0 - 25 * 60_000, cpuTop: [{ name: "node", count: 2, pct: 9 }] };
  const text = lookText(look);
  assert.equal(cpuVerdict(busy, T0, { text, yields: true }).level, "info");
  assert.match(cpuVerdict(busy, T0, { text, yields: true }).detail, /25 min \(now 100%\): the session “The shop's checkout” 48%.* keeps answering\.$/);
  const warn = cpuVerdict(busy, T0, { text, yields: false });
  assert.deepEqual([warn.level, /Close Claude sessions/.test(warn.fix)], ["warn", true]);
  assert.match(cpuVerdict(busy, T0).detail, /: node ×2 9%\./, "without a look, the minute's names");
});

const now = T0 + 60_000;
const gw = (o = {}) => givesWay(o.progs ?? progs, o.sessions ?? [{ pid: 100, startedAt: T0 - 8e5 }, { pid: 60, startedAt: T0 - 9e5 }], now, 50).sort((a, b) => a - b);
t("give way: sessions and all they started, never Daedalus or anything else", () => {
  assert.deepEqual(gw(), [60, 61, 100, 110, 120, ...Array.from({ length: 30 }, (_, i) => 200 + i)]);
});
t("give way: a quick answer is left alone, also what is under it", () => {
  assert.deepEqual(gw({ sessions: [{ pid: 60, startedAt: now - 20_000 }] }), []);
  // a session that asked for a quick answer: the answer isn't slowed down
  const nested = [...progs, { pid: 700, parent: 110, name: "claude.exe", born: now - 5000 }, { pid: 701, parent: 700, name: "git.exe", born: now - 1000 }];
  assert.ok(!gw({ progs: nested, sessions: [{ pid: 100, startedAt: T0 - 8e5 }, { pid: 700, startedAt: now - 5000 }] }).some((p) => p >= 700));
});
t("give way: Daedalus started from a session stays as it is, and its own helpers too", () => {
  const from = progs.map((p) => (p.pid === 50 ? { ...p, parent: 110, born: T0 - 50_000 } : p));
  const r = gw({ progs: from.map((p) => (p.pid === 60 ? { ...p, born: T0 - 40_000 } : p)), sessions: [{ pid: 100, startedAt: T0 - 8e5 }, { pid: 60, startedAt: T0 - 40_000 }] });
  assert.ok(!r.includes(50) && !r.includes(51));
  assert.ok(r.includes(60) && r.includes(61), "a session among them is a session");
});
t("give way: another coding tool, and no list from Windows", () => {
  assert.deepEqual(gw({ progs: [{ pid: 800, name: "codex.exe", born: T0 - 1e5 }, { pid: 801, parent: 800, name: "node.exe", born: T0 }], sessions: [] }), [800, 801]);
  assert.deepEqual(gw({ progs: [] }), [60, 100], "the sessions alone: what they start later follows");
});

console.log(`${n} ok`);
