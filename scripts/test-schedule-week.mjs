// Rule 344: the week ahead on the Schedule page. Run: node --experimental-transform-types scripts/test-schedule-week.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { nextUp, weekAhead } = await import("../lib/scheduleWeekRules.ts");
const { cleanRemoteSchedules } = await import("../lib/scheduleRules.ts");

const at = (d, h, m = 0) => new Date(2027, 0, d, h, m).getTime(); // 1 January 2027 is a Friday
const s = (id, freq, nextRun, more = {}) => ({ id, title: id, enabled: true, freq, nextRun, ...more });
const days = (w) => w.map((d) => d.runs.map((r) => `${r.s.id} ${new Date(r.at).getHours()}${r.went ? ` ${r.went}` : ""}`).join(", "));

{
  const w = weekAhead([s("brief", "weekdays", at(4, 8), { lastRun: at(1, 8) }), s("notes", "weekly", at(3, 18)), s("walk", "daily", at(2, 7, 30))], at(1, 9));
  assert.equal(w.length, 7);
  assert.deepEqual(days(w), ["brief 8 ran", "walk 7", "walk 7, notes 18", "walk 7, brief 8", "walk 7, brief 8", "walk 7, brief 8", "walk 7, brief 8"], "weekdays skip the weekend, a weekly one comes once, today's that ran is marked");
  assert.equal(w[1].runs[0].part, 7.5 / 24);
  assert.equal(w[0].start, at(1, 0));
}
{
  const w = weekAhead([s("off", "daily", at(1, 10), { enabled: false }), s("tick", "hourly", at(1, 10)), s("never", "daily", 0)], at(1, 9));
  assert.ok(w.every((d) => !d.runs.length && d.hourly.length === 1), "an hourly one is a line, one that is off isn't there");
}
{
  // late: it stands where it should have run, and its other days follow
  const w = weekAhead([s("late", "daily", at(1, 8), { lastRun: at(1, 8) - 86_400_000 })], at(1, 9));
  assert.deepEqual(days(w), Array(7).fill("late 8"));
}
{
  // the clock changes on 14 March 2027: it stays 8 o'clock
  const mar = (d, h) => new Date(2027, 2, d, h).getTime();
  assert.ok(weekAhead([s("brief", "daily", mar(12, 8))], mar(12, 7)).every((d) => d.runs.length === 1 && new Date(d.runs[0].at).getHours() === 8));
  // half past two doesn't exist that night where the clock goes forward: that one run is moved, the ones after it aren't
  const night = weekAhead([s("copy", "daily", new Date(2027, 2, 13, 2, 30).getTime())], mar(13, 1)).map((d) => new Date(d.runs[0].at));
  assert.ok(night.every((d, i) => i === 1 || (d.getHours() === 2 && d.getMinutes() === 30)), night.join(" | "));
}
{
  // what became of today's
  const one = (more) => days(weekAhead([s("brief", "weekdays", at(4, 8), { lastRun: at(1, 8, 1), lastStatus: "saved to vault", ...more })], at(1, 9)))[0];
  assert.equal(one({}), "brief 8 ran");
  assert.equal(one({ lastStatus: "mission failed: no answer" }), "brief 8 failed");
  assert.equal(one({ lastStatus: "waits: Claude is signed out on Office PC. It runs by itself once you have signed in again, until 6 PM." }), "brief 8 waits");
  // tried again in a few minutes: its last run is still yesterday's
  assert.equal(one({ lastRun: at(1, 8) - 86_400_000, lastStatus: "waits: no answer came back.", owed: { slot: at(1, 8) } }), "brief 8 waits");
  assert.equal(one({ lastRun: at(1, 8) - 86_400_000, running: { at: at(1, 8, 2), slot: at(1, 8) } }), "brief 8 running");
  assert.equal(one({ lastRun: at(1, 8) - 86_400_000 }), "", "yesterday's isn't today's");
}
{
  // its machine's clock is 13 hours ahead: its Monday 8:00 is the reader's Sunday 19:00, its Saturday is no weekday
  const w = weekAhead([s("brief", "weekdays", at(3, 19), { time: "08:00" })], at(1, 9));
  assert.deepEqual(days(w), ["", "", "brief 19", "brief 19", "brief 19", "brief 19", "brief 19"]);
  const back = weekAhead([s("brief", "weekdays", at(2, 3), { time: "20:00" })], at(1, 9)); // 7 hours behind: its Friday evening
  assert.deepEqual(days(back), ["", "brief 3", "", "", "brief 3", "brief 3", "brief 3"]);
}
{
  const raw = { schedules: [{ id: "a", title: "a", enabled: true, freq: "daily", nextRun: 5, running: { by: "1.2", at: 3, slot: 2, since: 2 }, owed: { slot: 2, since: 2, tries: 1, kind: "moment", next: 4, until: 9 } }] };
  const shown = cleanRemoteSchedules(raw)[0];
  assert.deepEqual([shown.running, shown.owed], [{ at: 3, slot: 2 }, { slot: 2 }], "another machine's list says what it is at");
  const copy = cleanRemoteSchedules(raw, { full: true })[0];
  assert.ok(!("running" in copy) && !("owed" in copy), "a backup's copy doesn't take over what the master is at");
}
assert.equal(nextUp([s("b", "daily", 20), s("a", "daily", 10), s("off", "daily", 5, { enabled: false })]).id, "a");
assert.equal(nextUp([]), null);
console.log("schedule-week: ok");
