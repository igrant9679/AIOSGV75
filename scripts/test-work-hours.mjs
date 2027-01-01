import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// Rule 331: in which hours a session was at work, and what the fleet did. Run: node scripts/test-work-hours.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const lib = (f) => import(pathToFileURL(path.join(root, "lib", f)).href);
const W = await lib("workHoursRules.ts");
const R = await lib("sessionReportRules.ts");
const I = await lib("sessionIndexRules.ts");
const MIN = 60_000;
const H = 60 * MIN;
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime(); // December 2026, local time
let n = 0;
const ok = (m) => (n++, console.log(`ok - ${m}`));

// 1. the clock of one session
{
  const c = W.freshClock();
  W.markLine(c, at(30, 9, 0), "other");
  W.markLine(c, at(30, 9, 0), "prompt");
  W.markLine(c, at(30, 9, 4), "work"); // four minutes
  W.markLine(c, at(30, 9, 9), "work"); // five more
  W.markLine(c, at(30, 11, 30), "other"); // it waited for the person: nothing
  W.markLine(c, at(30, 11, 30), "prompt");
  W.markLine(c, at(30, 11, 32), "work"); // two
  W.markLine(c, at(30, 12, 32), "work"); // an hour on one step: ten of it
  W.markLine(c, at(30, 12, 31), "work"); // a line written a little late adds nothing
  W.markLine(c, 0, "work"); // a line without a time neither
  W.markLine(c, at(31, 0, 5), "prompt");
  W.markLine(c, at(31, 0, 8), "work");
  assert.deepEqual(W.workDays(c), { "2026-12-30": [9, 1, 9, 11, 1, 2, 12, 0, 10], "2026-12-31": [0, 1, 3] });
  ok("a prompt's wait isn't work, a step counts for at most ten minutes, each hour of each local day stands by itself");
}
{
  const c = W.freshClock();
  for (let i = 0; i <= 60; i++) W.markLine(c, at(30, 9) + i * MIN, "work");
  assert.ok(Math.max(...Object.values(W.workDays(c)).flat()) <= 60, "no more than sixty minutes in an hour");
  const long = W.freshClock();
  for (let i = 0; i < 300; i++) W.markLine(long, new Date(2026, 0, 1 + i, 12).getTime(), "prompt");
  const days = Object.keys(W.workDays(long));
  assert.equal(days.length, W.KEPT_DAYS);
  assert.equal(days.at(-1), W.dayOf(new Date(2026, 0, 300, 12).getTime()), "the newest are kept");
  assert.deepEqual(W.workDays(W.freshClock()), {});
  ok("an hour holds sixty minutes at most, and a session keeps its newest days");
}

// 2. what another machine wrote is only taken in the right form
assert.equal(W.cleanWorkDays(undefined), undefined);
assert.equal(W.cleanWorkDays("x"), undefined);
assert.deepEqual(W.cleanWorkDays({ "2026-12-30": [9, 1, 5], nonsense: [1, 2, 3], "2026-12-29": [1, 2], "2026-12-28": [1, "2", 3], "2026-12-27": [1, -2, 3] }), { "2026-12-30": [9, 1, 5] });
ok("days in another form are left out");

// 3. the record keeps them, also when a later reading has none
{
  const row = I.rowFrom({ key: "claude:a", id: "a", tool: "claude", title: "T", userTurns: 2, updatedAt: at(30, 9), days: { "2026-12-30": [9, 2, 30] } });
  assert.deepEqual(row.days, { "2026-12-30": [9, 2, 30] });
  const again = I.rowFrom({ key: "claude:a", id: "a", tool: "claude", title: "T", userTurns: 2, updatedAt: at(30, 9) });
  assert.deepEqual(I.mergeRows({ "claude:a": row }, [again], true, at(31, 9))["claude:a"].days, row.days);
  assert.equal(I.rowFrom({ key: "x", id: "x", tool: "hermes" }).days, undefined);
  ok("the session record keeps the hours");
}

// 4. what the fleet did
const now = at(31, 15, 30);
const row = (machine, project, days, o = {}) => ({ machine, key: `k${n}${Math.random()}`, tool: "claude", project, startedAt: at(1, 8), updatedAt: at(31, 12), userTurns: 5, days, ...o });
{
  const rows = [
    row("Desk", "Shop", { "2026-12-31": [9, 3, 60, 14, 1, 30], "2026-12-30": [22, 2, 45], "2026-11-20": [10, 9, 50] }, { startedAt: at(1, 7) }),
    row("Laptop", "Shop", { "2026-12-31": [9, 1, 20] }),
    row("Laptop", "Unsorted", { "2026-12-25": [3, 1, 12] }),
    row("Laptop", "Blog", undefined, { updatedAt: at(29, 23), userTurns: 7 }), // not counted yet: its prompts at its last activity
    row("Old one", "Attic", { "2026-08-01": [3, 1, 12] }, { startedAt: at(1, 9), updatedAt: new Date(2026, 7, 1).getTime() }),
  ];
  const v = W.fleetWork(rows, now, 7);
  assert.equal(v.columns.length, 7);
  assert.deepEqual([v.columns[0].from, v.columns[6].from], ["2026-12-25", "2026-12-31"]);
  assert.deepEqual(v.machines.map((m) => m.name), ["Desk", "Laptop", "Old one"], "the longest known first, in every period, so a colour stays with its machine");
  assert.deepEqual(v.machines[0].minutes, [0, 0, 0, 0, 0, 45, 90]);
  assert.deepEqual(v.machines[1].minutes, [12, 0, 0, 0, 0, 0, 20]);
  assert.deepEqual(v.machines[1].prompts, [1, 0, 0, 0, 7, 0, 1]);
  assert.deepEqual(v.total, { minutes: 167, prompts: 15, sessions: 4, projects: 2, short: 0 });
  assert.deepEqual(v.projects.map((p) => [p.name, p.minutes, p.sessions]), [["Shop", 155, 2], [W.NO_PROJECT, 12, 1], ["Blog", 0, 1]]);
  assert.equal(v.when.minutes[4][9], 80, "31 December 2026 is a Thursday");
  assert.equal(v.today.minutes, 110);
  assert.deepEqual([v.today.prompts, v.today.sessions, v.today.projects, v.today.machines], [5, 2, 1, 2]);
  assert.equal(v.today.hours.minutes[9], 80);
  assert.equal(v.unmeasured, 1);
  assert.equal(v.before, undefined, "nothing was done in the seven days before");
  assert.ok(Object.values(v.when.prompts).flat().reduce((a, b) => a + b, 0) === v.total.prompts && v.machines.flatMap((m) => m.prompts).reduce((a, b) => a + b, 0) === v.total.prompts, "every chart adds up to the same");
  ok("days, machines, projects, hours and today add up");

  const long = W.fleetWork(rows, now, 90);
  assert.equal(long.columns.length, 13);
  assert.ok(long.columns.every((c) => c.days === 7));
  assert.equal(long.columns[12].from, "2026-12-25", "the last week ends today");
  assert.equal(long.machines[0].minutes.reduce((a, b) => a + b, 0), 60 + 30 + 45 + 50);
  ok("ninety days stand in weeks that end today");
}
{
  // the time before and the usual day
  const day = (d) => `2026-12-${String(d).padStart(2, "0")}`;
  const every = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [day(i + 1), [10, 2, 60, 15, 2, 60, 20, 2, 60]]));
  const v = W.fleetWork([row("Desk", "Shop", { ...every, [day(31)]: [10, 1, 120] })], now, 7);
  assert.equal(v.before.minutes, 7 * 180);
  assert.deepEqual(v.today.usual, { minutes: 90, prompts: 3 }, "until half past three: the whole of ten o'clock, half of three o'clock, nothing of the evening");
  const some = W.fleetWork([row("Desk", "Shop", every), row("Desk", "Shop", undefined, { updatedAt: at(20, 9) })], now, 7);
  assert.equal(some.before, undefined, "not compared with days that weren't all counted");
  const two = W.fleetWork([row("Desk", "Shop", { [day(29)]: [9, 1, 9], [day(30)]: [9, 1, 9] })], now, 7);
  assert.equal(two.today.usual, undefined, "two days say nothing about what is usual");
  ok("today is held against the same hour of other days, and a period only against one that was counted");
}
{
  const many = Array.from({ length: 11 }, (_, i) => row(`PC ${i}`, "Shop", { "2026-12-31": [9, 1, 10] }, { startedAt: at(1, i) }));
  const v = W.fleetWork(many, now, 7);
  assert.equal(v.machines.length, W.MOST_MACHINES);
  assert.equal(v.machines.at(-1).name, "Other machines");
  assert.equal(v.machines.at(-1).minutes[6], 40, "the eighth to the eleventh together");
  const none = W.fleetWork([], now, 30);
  assert.deepEqual([none.machines.length, none.projects.length, none.total.minutes, none.columns.length], [0, 0, 0, 30]);
  ok("no more than eight colours, and nothing at all is fine");
}
{
  const day = { "2026-12-31": [9, 1, 2] };
  const v = W.fleetWork([row("Desk", "Shop", day), row("Desk", "Unsorted", day, { origin: "sdk-cli", userTurns: 1 }), row("Desk", "", undefined, { origin: "hermes oneshot", userTurns: 1, tool: "hermes" }), row("Desk", "Shop", day, { origin: "sdk-cli", userTurns: 1 }), row("Desk", "Unsorted", day, { origin: "claude-desktop", userTurns: 1 })], now, 7);
  assert.deepEqual([v.total.sessions, v.total.short, v.today.sessions, v.total.minutes, v.unmeasured], [3, 2, 3, 8, 0]);
  assert.deepEqual(v.projects.find((p) => p.name === W.NO_PROJECT)?.sessions, 1, "nor one of its project's, as the bar's own words say");
  ok("a question a program asked, without a project, is a short run: its time counts, but it isn't a session");
}
{
  // the night the clocks change: every day is there once
  const v = W.fleetWork([row("Desk", "Shop", {})], new Date(2026, 10, 3, 0, 20).getTime(), 7);
  assert.deepEqual(v.columns.map((c) => c.from), ["2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]);
  ok("a day of 25 hours is one day");
}

// 5. words and axes
assert.deepEqual([0, 45, 60, 200, 1439, 1500, 90_000].map(W.timeWords), ["0 min", "45 min", "1 h", "3 h 20 min", "23 h 59 min", "25 h", "1,500 h"]);
assert.equal(W.againstUsual(100, 100), "about as usual by now");
assert.equal(W.againstUsual(140, 100), "40% more than usual by now");
assert.equal(W.againstUsual(60, 100), "40% less than usual by now");
assert.equal(W.againstUsual(200, 100), "twice the usual by now");
assert.equal(W.againstUsual(350, 100), "3.5 times the usual by now");
assert.equal(W.againstUsual(5, 0), "");
assert.deepEqual([[112, 100], [60, 100], [100, 100], [700, 100], [5, 0]].map(([a, b]) => W.change(a, b)), ["12% more than", "40% less than", "as much as", "7 times", ""]);
for (const [max, hours] of [[1, true], [44, true], [61, true], [290, true], [1700, true], [99_999, true], [1, false], [3, false], [17, false], [480, false], [12_345, false]]) {
  const s = W.axisSteps(max, hours);
  assert.ok(s.at(-1) >= max && s.length <= 6 && s[0] === 0 && s.every((x, i) => !i || x > s[i - 1]), `${max}: ${s}`);
  if (!hours) assert.ok(s.every(Number.isInteger), `whole prompts: ${s}`);
}
ok("times, comparisons and axes read well");

// 6. the reports: by the hours it worked in, and by the day on the wall
{
  const note = (r) => ({ machine: "Desk", r: { key: `k${Math.random()}`, id: "i", tool: "claude", title: "T", project: "Shop", startedAt: at(1, 8), updatedAt: at(31, 12), userTurns: 50, ...r } });
  const all = [note({ days: { "2026-12-31": [9, 2, 10], "2026-12-30": [9, 3, 10, 10, 0, 9], "2026-11-01": [9, 45, 60] } }), note({ updatedAt: at(30, 23, 30), userTurns: 4 })];
  const s = R.sessionInsights(all, now, 7);
  assert.equal(s.kpis.find((k) => k.label === "Prompts").value, "9", "what it was asked in these seven days, not ever");
  assert.deepEqual(s.charts[0].bars.slice(-2), [{ label: "12-30", value: 2 }, { label: "12-31", value: 1 }], "half past eleven at night is still that day");
  assert.equal(R.activityGrid(all, now, 7).cells[3][9], 1);
  assert.equal(R.activityGrid(all, now, 7).cells[3][10], 1, "at work in two hours of Wednesday");
  ok("the session reports count what was done in their period, on the day it was done");
}

// 7. real transcripts, in a made-up home: read for the first time, read on, and read before hours were counted
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mc-hours-"));
  const back = process.cwd();
  for (const k of ["USERPROFILE", "HOME"]) process.env[k] = home;
  process.env.LOCALAPPDATA = path.join(home, "AppData", "Local");
  process.env.APPDATA = path.join(home, "AppData", "Roaming");
  process.env.VAULT_DIR = path.join(home, "vault");
  process.env.PATH = "";
  fs.mkdirSync(path.join(home, "app", "data"), { recursive: true });
  process.chdir(path.join(home, "app"));
  try {
    const S = await lib("sessions.ts");
    const t0 = new Date();
    t0.setHours(t0.getHours() - 30, 5, 0, 0); // yesterday, five past the hour
    const ts = (m) => new Date(t0.getTime() + m * MIN).toISOString();
    const id = "11111111-2222-4333-8444-555555555555";
    const claude = path.join(home, ".claude", "projects", "C--code-shop", `${id}.jsonl`);
    const user = (m, text, more = {}) => JSON.stringify({ type: "user", timestamp: ts(m), cwd: "C:\\code\\shop", sessionId: id, message: { role: "user", content: text }, ...more });
    const answer = (m, mid, more = {}) => JSON.stringify({ type: "assistant", timestamp: ts(m), cwd: "C:\\code\\shop", sessionId: id, message: { id: mid, role: "assistant", model: "claude-x", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } }, ...more });
    fs.mkdirSync(path.dirname(claude), { recursive: true });
    fs.writeFileSync(claude, [user(0, "Fix the shop"), answer(3, "m1"), user(4, "result", { toolUseResult: {} }), answer(8, "m2"), answer(9, "m3", { isSidechain: true }), user(40, "And the blog"), answer(45, "m4")].join("\n") + "\n");
    const cid = "66666666-2222-4333-8444-555555555555";
    const codex = path.join(home, ".codex", "sessions", "2026", "12", "30", `rollout-2026-12-30T10-00-00-${cid}.jsonl`);
    const c = (m, type, payload) => JSON.stringify({ timestamp: ts(m), type, payload });
    fs.mkdirSync(path.dirname(codex), { recursive: true });
    fs.writeFileSync(codex, [c(0, "session_meta", { id: cid, cwd: "C:\\code\\shop" }), c(1, "event_msg", { type: "task_started" }), c(1, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Look at it" }] }), c(6, "response_item", { type: "message", role: "assistant", content: [] }), c(7, "event_msg", { type: "task_complete" }), c(20, "event_msg", { type: "other" })].join("\n") + "\n");
    await S.sessionsSnapshot();
    const hour = t0.getHours();
    const day = W.dayOf(t0.getTime());
    let m = await S.workDaysByKey();
    assert.deepEqual(m.get(`claude:${id}`), { [day]: [hour, 2, 13] }, "three and five minutes, then a wait, then five");
    assert.deepEqual(m.get(`codex:${cid}`), { [day]: [hour, 1, 6] }, "what comes after the turn is no work");
    fs.appendFileSync(claude, answer(47, "m5") + "\n");
    const rest = Date.now();
    while (Date.now() - rest < 2_000 && m.get(`claude:${id}`)[day][2] !== 15) {
      await S.sessionsSnapshot();
      m = await S.workDaysByKey();
    }
    assert.deepEqual(m.get(`claude:${id}`), { [day]: [hour, 2, 15] }, "read on, nothing counted twice");
    assert.equal((await S.sessionsSnapshot()).sessions.some((s) => "days" in s), false, "the list every page asks for doesn't carry them");

    // a cache from before the rule
    const file = path.join(home, "app", "data", "sessions-cache.json");
    const cache = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const e of Object.values(cache.entries)) delete e.days;
    fs.writeFileSync(file, JSON.stringify(cache));
    assert.equal((await S.workDaysByKey()).size, 0);
    assert.equal(await S.measureOlder(0), 2, "no time, nothing read");
    assert.equal(await S.measureOlder(20_000), 0);
    assert.equal((await S.workDaysByKey()).size, 2);
    assert.equal(await S.measureOlder(20_000), 0, "each is read once");
    ok("Claude's and Codex's own files are counted, read on, and counted once more when an older version had read them");
  } finally {
    process.chdir(back);
    for (let i = 0; i < 20; i++) {
      try {
        fs.rmSync(home, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }
}
console.log(`${n} tests passed`);
