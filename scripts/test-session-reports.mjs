import assert from "node:assert/strict";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/sessionReportRules.ts: the "Sessions & Work" report templates. Run: node scripts/test-session-reports.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const here = path.dirname(fileURLToPath(import.meta.url));
const R = await import(pathToFileURL(path.join(here, "..", "lib", "sessionReportRules.ts")).href);
const now = Date.parse("2026-12-01T20:00:00Z");
const DAY = 86_400_000;
let n = 0;
const ok = (m) => (n++, console.log(`ok - ${m}`));
const note = (o = {}) => ({ at: now, forUpdatedAt: now, turns: 3, summary: "Did the thing.", done: ["a", "b"], open: [], outcome: "done", topics: ["onedrive"], files: ["lib/x.ts"], commits: [], links: [], model: "m", source: "machine", ...o });
const row = (machine, o = {}) => ({ machine, r: { key: `k${Math.random()}`, id: "i", tool: "claude", title: "T", project: "Mission Control", startedAt: now - 2 * DAY, updatedAt: now - DAY, userTurns: 4, ...o } });

const all = [
  row("Raider18", { note: note({ commits: ["main abc1234 Fix"], open: ["Owner to paste the key"] }) }),
  row("Raider18", { project: "LevelUp", updatedAt: now - 3 * DAY, note: note({ outcome: "stuck", open: ["tests fail"], topics: ["levelup", "onedrive"] }) }),
  row("Legion7", { project: "LevelUp", updatedAt: now - 40 * DAY, note: note({ topics: ["qlik"] }) }),
  row("Legion7", { project: "Unsorted", userTurns: 0 }),
  row("Legion7", { updatedAt: now - 2 * DAY }),
];

// 1. periods and the window
assert.equal(R.cleanDays(180), 180);
assert.equal(R.cleanDays("90"), 90);
assert.equal(R.cleanDays(45), 30, "only the offered periods");
assert.equal(R.inWindow(all, now, 30).length, 3, "inside 30 days, with prompts");
assert.equal(R.inWindow(all, now, 180).length, 4);
ok("periods are 7 / 30 / 90 / 180 days; the window counts sessions with prompts active in it");

// 2. per day up to 45 days, per week beyond (180 days = 26 weeks)
assert.equal(R.perDay(all, now, 30).length, 30);
const weeks = R.perDay(all, now, 180);
assert.equal(weeks.length, 26);
assert.match(weeks[0].label, /^wk /);
assert.equal(weeks.reduce((s, b) => s + b.value, 0), 5, "every session lands in one week");
ok("the activity chart is daily for short periods and weekly for 90 and 180 days");

// 3. Session Insights
const si = R.sessionInsights(all, now, 30);
assert.equal(si.kpis.find((k) => k.label === "Sessions").value, "3");
assert.equal(si.kpis.find((k) => k.label === "Open items").value, "2");
assert.ok(si.charts.find((c) => c.title === "Sessions by machine").bars.some((b) => b.label === "Raider18" && b.value === 2));
assert.match(si.notes.join(" "), /1 of them have no note yet/);
ok("Session Insights counts sessions, prompts, open items and notes what isn't noted yet");

// 4. What Got Done, Open Loops
const wd = R.workDone(all, now, 30);
assert.equal(wd.kpis[0].value, "4", "two noted sessions × two done items");
assert.equal(wd.kpis[1].value, "1", "one commit");
assert.equal(wd.tables[1].rows[0][3], "main abc1234 Fix");
const ol = R.openLoops(all, now, 30);
assert.equal(ol.kpis[0].value, "2");
assert.equal(ol.kpis.find((k) => k.label === "Waiting on you").value, "1", "worded as the owner's step");
assert.equal(ol.kpis.find((k) => k.label === "Stuck").value, "1");
assert.equal(ol.tables[0].rows[0][3], "tests fail", "oldest first");
ok("What Got Done lists done items and commits; Open Loops finds the owner's steps and the stuck ones, oldest first");

// 5. Project Pulse, Topics & Trends, Machine Activity
const pp = R.projectPulse(all, now, 90);
assert.equal(pp.tables[0].rows[0][0], "Mission Control", "busiest by prompts");
const tt = R.topicTrends(all, now, 30);
assert.equal(tt.kpis.find((k) => k.label === "Top topic").value, "onedrive");
const ma = R.machineActivity(all, now, 30, { Raider18: { version: "845013d", recordAge: now - 3_600_000 } });
assert.equal(ma.charts[0].bars.length, 24);
assert.ok(ma.tables[0].rows.some((r) => r[0] === "Raider18" && r[6] === "845013d"));
ok("Project Pulse ranks projects; Topics finds the top topic; Machine Activity has 24 hours and the versions");

// 6. Web chats and the heat map
const wc = R.webChats([{ source: "chatgpt", title: "A", createdAt: now - DAY, messageCount: 9, processed: true }, { source: "claude", title: "B", createdAt: now - 300 * DAY, messageCount: 3, processed: false }], 189, now, 30);
assert.equal(wc.kpis[1].value, "50%");
assert.equal(wc.kpis[2].value, "189");
assert.match(wc.notes.join(" "), /Downloads/);
const g = R.activityGrid(all, now, 30);
assert.equal(g.cells.length, 7);
assert.equal(g.cells[0].length, 24);
assert.equal(g.total, 3);
ok("Web Chats reports imports and how to add more; the heat map is 7 × 24");

// 7. a session copied between machines counts once (the later copy; a noted one wins a tie)
{
  const a = { machine: 'Idris-2', r: { key: 'claude:same', updatedAt: now - DAY, userTurns: 9 } };
  const b = { machine: 'Sabine-1', r: { key: 'claude:same', updatedAt: now - 2 * DAY, userTurns: 9 } };
  const c = { machine: 'Sabine-1', r: { key: 'claude:tie', updatedAt: now, userTurns: 2, note: {} } };
  const d = { machine: 'Idris-2', r: { key: 'claude:tie', updatedAt: now, userTurns: 2 } };
  const out = R.dedupeRows([b, a, d, c]);
  assert.equal(out.length, 2);
  assert.equal(out.find((x) => x.r.key === 'claude:same').machine, 'Idris-2');
  assert.equal(out.find((x) => x.r.key === 'claude:tie').machine, 'Sabine-1');
  ok('a session copied between machines is counted once');
}

// 8. rule 336: a program's small run is no session; what was asked in it and what it used still counts (30 days said 1,050 sessions, 846 of them runs)
{
  const runs = Array.from({ length: 5 }, () => row("Legion7", { project: "Unsorted", userTurns: 1, origin: "sdk", tokensOut: 1000 }));
  const with5 = [...all, ...runs, row("Raider18", { project: "Unsorted", userTurns: 1, origin: "sdk", updatedAt: now - 40 * DAY })];
  const a = R.sessionInsights(all, now, 30);
  const b = R.sessionInsights(with5, now, 30);
  const kpi = (r, l) => r.kpis.find((k) => k.label === l);
  assert.equal(kpi(b, "Sessions").value, "3", "as without them");
  assert.equal(kpi(b, "Sessions").hint, kpi(a, "Sessions").hint, "also against the period before");
  assert.deepEqual(kpi(b, "Sessions").spark, kpi(a, "Sessions").spark);
  assert.equal(Number(kpi(b, "Prompts").value), Number(kpi(a, "Prompts").value) + 5);
  assert.equal(kpi(b, "Prompts").hint, kpi(a, "Prompts").hint, "per session: of sessions");
  assert.match(kpi(b, "Tokens").value, /^5/);
  for (const t of ["Sessions by machine", "Sessions by project"]) assert.deepEqual(b.charts.find((c) => c.title === t)?.bars, a.charts.find((c) => c.title === t)?.bars, t);
  assert.match(b.notes[0], /^5 short runs by programs .*aren't counted as sessions; their prompts and tokens are\.$/);
  assert.doesNotMatch(a.notes.join(" "), /short run/, "none: no word about them");
  assert.match(R.sessionInsights([...all, runs[0]], now, 30).notes[0], /^1 short run by a program .*isn't counted as a session; its prompts/);
  assert.deepEqual(R.projectPulse(with5, now, 30), R.projectPulse(all, now, 30));
  assert.deepEqual(R.activityGrid(with5, now, 30), R.activityGrid(all, now, 30));
  const m = R.machineActivity(with5, now, 30).tables[0].rows.find((r) => r[0] === "Legion7");
  assert.deepEqual(m.slice(1, 4), [2, 1, 9], "two of its own, one of them in the period; its four prompts and the five of the runs");
  ok("the reports leave programs' small runs out of every count of sessions, and say so; their prompts and tokens count");

  // such a run can have a note: what it left open or did is told in every report alike, and it is no session in any of them
  const job = row("Legion7", { project: "Unsorted", userTurns: 1, origin: "sdk-cli", viaJob: "Look at the disk", note: { ...all[0].r.note, open: ["Empty the disk", "Ask again"], done: ["Measured the disk"], topics: ["disk"] } });
  const plus = [...all, job];
  const open = (rows) => Number(kpi(R.openLoops(rows, now, 30), "Open items").value);
  assert.equal(open(plus), open(all) + 2);
  assert.equal(Number(kpi(R.sessionInsights(plus, now, 30), "Open items").value), open(plus), "the same figure in both");
  assert.equal(kpi(R.openLoops(plus, now, 30), "Sessions").value, kpi(R.openLoops(all, now, 30), "Sessions").value);
  assert.match(R.openLoops(plus, now, 30).notes[0], /across \d+ sessions? and 1 short run;/);
  assert.match(R.openLoops([job], now, 30).notes[0], /across 1 short run;/);
  assert.equal(kpi(R.workDone(plus, now, 30), "Noted sessions").value, kpi(R.workDone(all, now, 30), "Noted sessions").value);
  assert.match(R.workDone(plus, now, 30).notes.join("\n"), /: 1 thing done in 1 short run; latest/);
  assert.deepEqual(R.topicTrends(plus, now, 30), R.topicTrends(all, now, 30));
  const gone = (rows) => kpi(R.machineActivity(rows, now, 30), "Kept after deletion").value;
  assert.equal(gone([...all, ...runs.map((x) => ({ ...x, r: { ...x.r, goneAt: now } }))]), gone(all), "as its column says");
  ok("what a program's run left open or did is told, and the run isn't called a session");
}

console.log(`${n} tests passed`);
