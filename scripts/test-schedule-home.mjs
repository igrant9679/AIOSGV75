import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/scheduleRules.ts: which list of schedules a page shows, and whose failures count (rule 91).
// Run: node --experimental-strip-types scripts/test-schedule-home.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { shownSchedules, scheduleFailures, lastRunFailed, lastRunText, cleanRemoteSchedules, waitingText } = await import(pathToFileURL(path.join(here, "..", "lib", "scheduleRules.ts")).href);

const T = 1_800_000_000_000;
const DAY = 86_400_000;
const own = [
  { id: "a", title: "Chief of Staff", enabled: true, lastRun: T - 32 * DAY, lastStatus: "mission failed", nextRun: T - 31 * DAY },
  { id: "b", title: "Vault Librarian", enabled: true, lastRun: T - 35 * DAY, lastStatus: "mission failed", nextRun: T - 28 * DAY },
];
const masters = [
  { id: "m1", title: "Chief of Staff", enabled: true, lastRun: T - DAY, lastStatus: "delivered to Telegram", nextRun: T + 3_600_000 },
  { id: "m2", title: "Ops Tuner", enabled: true, lastRun: T - 2 * DAY, lastStatus: "mission failed", nextRun: T + DAY },
  { id: "m3", title: "Paused one", enabled: false, lastRun: T - 9 * DAY, lastStatus: "error: no agent", nextRun: T + DAY },
];
const legion = { host: "IdrisLegion7", label: "IdrisLegion7" };

// the machine that runs them shows its own list and says nothing
let v = shownSchedules({ schedules: own, home: { runsHere: true, master: null } });
assert.deepEqual([v.list, v.on, v.note, v.stored], [own, null, null, []]);
// an answer from a machine on an older version has no `home`: the list it gave, as before
v = shownSchedules({ schedules: own });
assert.deepEqual([v.list, v.on, v.note], [own, null, null]);
assert.deepEqual(shownSchedules(null).list, []);
console.log("ok - the master shows its own list");

// any other machine shows the master's list, and changes go there
v = shownSchedules({ schedules: own, home: { runsHere: false, master: legion }, there: { schedules: masters } });
assert.equal(v.list, masters);
assert.deepEqual(v.on, legion);
assert.equal(v.stored, own);
assert.match(v.note, /^Schedules run on IdrisLegion7, the master\./);
assert.match(v.note, /also keeps 2 schedules of its own, which do not run/);
assert.equal(v.error, undefined);
// nothing stored here: no word about leftovers
v = shownSchedules({ schedules: [], home: { runsHere: false, master: legion }, there: { schedules: masters } });
assert.doesNotMatch(v.note, /also keeps/);
v = shownSchedules({ schedules: [own[0]], home: { runsHere: false, master: legion }, there: { schedules: [] } });
assert.match(v.note, /keeps 1 schedule of its own, which does not run/);
assert.deepEqual(v.list, [], "the master has none: an empty list, not this machine's leftovers");
console.log("ok - another machine shows the master's list");

// the master can't be read: never fall back to the local list as if it ran
v = shownSchedules({ schedules: own, home: { runsHere: false, master: legion }, there: { error: "IdrisLegion7 is off." } });
assert.deepEqual(v.list, []);
assert.deepEqual(v.on, legion, "a change still goes to the master, and fails there with the reason");
assert.equal(v.error, "IdrisLegion7 is off.");
assert.match(v.note, /can't be read from here right now\. IdrisLegion7 is off\./);
v = shownSchedules({ schedules: own, home: { runsHere: false, master: legion } });
assert.equal(v.error, "no answer");
// nobody is the master
v = shownSchedules({ schedules: own, home: { runsHere: false, master: null } });
assert.deepEqual([v.list, v.on], [[], null]);
assert.match(v.note, /No machine is the master right now/);
console.log("ok - a master that can't be read is said, and the leftovers never stand in");

// whose failures count
assert.equal(lastRunFailed(own[0]), true);
assert.equal(lastRunFailed(masters[0]), false);
assert.equal(lastRunFailed(masters[2]), false, "a schedule that is switched off is not an open problem");
let f = scheduleFailures(own, { runsHere: true, master: null });
assert.deepEqual(f.map((x) => x.label), ["Schedule last run failed · Chief of Staff", "Schedule last run failed · Vault Librarian"]);
// not the master: its own month-old failures are history; the master's are the news
f = scheduleFailures(own, { runsHere: false, master: legion }, masters);
assert.deepEqual(f, [{ id: "m2", label: "Schedule last run failed on IdrisLegion7 · Ops Tuner", detail: "mission failed", ts: T - 2 * DAY }]);
assert.deepEqual(scheduleFailures(own, { runsHere: false, master: legion }, null), [], "the master can't be read: nothing is claimed");
assert.deepEqual(scheduleFailures(own, { runsHere: false, master: null }), []);
console.log("ok - failures are raised where the schedules run");

// the last run in words
assert.equal(lastRunText({}, T), "");
assert.equal(lastRunText({ lastRun: T - 20 * 60_000, lastStatus: "saved to vault" }, T), "saved to vault · 20m ago");
assert.equal(lastRunText({ lastRun: T - 5 * 3_600_000 }, T), "5h ago");
assert.equal(lastRunText({ lastRun: T - 6 * DAY, lastStatus: "delivered to Telegram" }, T), "delivered to Telegram · 6d ago");
console.log("ok - the last run in words");

// another machine's answer is checked field by field
assert.equal(cleanRemoteSchedules(null), null);
assert.equal(cleanRemoteSchedules({ error: "x" }), null);
assert.equal(cleanRemoteSchedules({ shortened: "cut", text: "[{" }), null, "an answer that was cut is not a list");
const c = cleanRemoteSchedules({
  schedules: [
    { id: "s1", title: "T".repeat(500), prompt: "p".repeat(9000), strategy: "single", agentIds: ["claude", 7, "x".repeat(200)], freq: "weekly", time: "18:00", weekday: 9, deliver: "telegram", enabled: true, nextRun: T, lastRun: T - DAY, lastStatus: "ok", secret: "never shown" },
    { id: "", title: "no id" },
    "nonsense",
    { id: "s2", freq: "yearly", time: "25h", enabled: "yes", nextRun: "soon" },
  ],
});
assert.equal(c.length, 2);
assert.equal(c[0].title.length, 160);
assert.equal(c[0].prompt.length, 9000); // whole, since the page can change it (rule 359)
assert.deepEqual(c[0].agentIds, ["claude", "x".repeat(80)]);
assert.equal(c[0].weekday, 6);
assert.equal("secret" in c[0], false);
assert.deepEqual(c[1], { id: "s2", title: "", prompt: "", strategy: "", agentIds: [], freq: "daily", time: "00:00", deliver: "vault", enabled: false, nextRun: 0 });
console.log("ok - another machine's list is cleaned");
{
  const w = (title, why, enabled = true) => ({ title, enabled, lastStatus: why });
  assert.equal(waitingText([w("🗞 Brief", "saved to vault"), w("Report", "waits: x", false)]), null, "done, or switched off");
  assert.equal(waitingText([w("🗞 Brief", "waits: Claude is signed out on WIN-07.")]), "Brief waits: Claude is signed out on WIN-07.");
  assert.equal(waitingText([w("Brief", "waits: no answer came back."), w("Report", "waits: y")]), "2 runs aren't done yet, and will be: Brief, Report. Brief waits: no answer came back.");
  assert.equal(lastRunText({ lastRun: 1, lastStatus: `mission failed: ${"a word ".repeat(40)}` }, 60_000).split(" · ")[0].endsWith(" word…"), true, "never cut in the middle of a word");
}
console.log("ok - what waits, in words");
console.log("all passed");
