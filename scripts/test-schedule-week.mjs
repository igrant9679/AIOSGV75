// Rule 344: the week ahead on the Schedule page. Run: node --experimental-transform-types scripts/test-schedule-week.mjs
import assert from "node:assert/strict";
import { nextUp, weekAhead } from "../lib/scheduleWeekRules.ts";

const at = (d, h, m = 0) => new Date(2027, 0, d, h, m).getTime(); // 1 January 2027 is a Friday
const s = (id, freq, nextRun, more = {}) => ({ id, title: id, enabled: true, freq, nextRun, ...more });
const days = (w) => w.map((d) => d.runs.map((r) => `${r.s.id} ${new Date(r.at).getHours()}${r.done ? " done" : ""}`).join(", "));

{
  const w = weekAhead([s("brief", "weekdays", at(4, 8), { lastRun: at(1, 8) }), s("notes", "weekly", at(3, 18)), s("walk", "daily", at(2, 7, 30))], at(1, 9));
  assert.equal(w.length, 7);
  assert.deepEqual(days(w), ["brief 8 done", "walk 7", "walk 7, notes 18", "walk 7, brief 8", "walk 7, brief 8", "walk 7, brief 8", "walk 7, brief 8"], "weekdays skip the weekend, a weekly one comes once, today's that ran is marked");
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
}
assert.equal(nextUp([s("b", "daily", 20), s("a", "daily", 10), s("off", "daily", 5, { enabled: false })]).id, "a");
assert.equal(nextUp([]), null);
console.log("schedule-week: ok");
