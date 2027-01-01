// Rule 358: a website that keeps going down, told as one matter. Run: node scripts/test-outages.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
process.env.TZ = "America/New_York";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const O = await import("../lib/outageRules.ts");

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${name}`);
};
const at = (d, h, m = 0) => new Date(2027, 0, d, h, m).getTime();
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const now = at(10, 12);
const host = "garden.example";
const down = (when, mins, no, h = host) => ({ host: h, at: when, ...(mins ? { end: when + mins * MIN } : {}), ...(no ? { no } : {}) });

t("one number is one outage however many emails it sends, and reports that touch are one", () => {
  const list = O.outagesOf([down(at(9, 6), 15, "incident 7"), down(at(9, 6, 10), 0, "incident 7"), down(at(9, 8), 0, "incident 7")]);
  assert.deepEqual(list, [{ at: at(9, 6), end: at(9, 6, 15) }]);
  // a second service, a few minutes later and with a number of its own
  assert.equal(O.outagesOf([down(at(9, 6), 15, "incident 7"), down(at(9, 6, 4), 20, "case 91")]).length, 1);
  assert.equal(O.outagesOf([down(at(9, 6), 15), down(at(9, 6, 20), 10)])[0].end, at(9, 6, 30), "down again five minutes later is the same trouble");
  assert.equal(O.outagesOf([down(at(9, 6), 15), down(at(9, 7), 10)]).length, 2);
});
t("the newest first, and an end before its beginning is none", () => {
  const list = O.outagesOf([down(at(8, 6), 15, "incident 7"), { host, at: at(9, 6), end: at(9, 5), no: "incident 8" }]);
  assert.deepEqual(list, [{ at: at(9, 6) }, { at: at(8, 6), end: at(8, 6, 15) }]);
});
t("two numbers of one service an hour apart stay two, though nothing said when the first was over", () => {
  assert.equal(O.outagesOf([down(at(9, 6), 0, "incident 7"), down(at(9, 7), 0, "incident 8")]).length, 2);
  // the first was still going on when the second began: a long outage with a second number
  assert.equal(O.outagesOf([down(at(9, 6), 120, "incident 7"), down(at(9, 7), 0, "incident 8")]).length, 2, "the service itself calls them two");
});

t("a service without numbers: a reminder while nothing said it was over is no second outage", () => {
  assert.equal(O.outagesOf([down(at(9, 6)), down(at(9, 7)), down(at(9, 8), 30)]).length, 1);
  assert.deepEqual(O.outagesOf([down(at(9, 6)), down(at(9, 7)), down(at(9, 8), 30)]), [{ at: at(9, 6), end: at(9, 8, 30) }]);
  assert.equal(O.outagesOf([down(at(7, 6)), down(at(9, 7))]).length, 2, "two days later it is");
});
t("when it was over: the first all-clear about it, or Daedalus's look if that was earlier", () => {
  const LOOKOUT = "Lookout <alerts@lookout.example>";
  const a = (subject, when, o = {}) => ({ account: "h", from: LOOKOUT, subject, at: when, host, ...o });
  const ok = (subject, when, o = {}) => ({ id: "o", account: "h", from: LOOKOUT, subject, at: when, says: "back", ...o });
  const [x] = O.reportsOf([a("Garden Went Down Incident #107", at(9, 6))], [ok("Garden Went Down Incident #107", at(9, 6, 15)), ok("Garden Went Down Incident #107", at(9, 9)), ok("Garden Went Down Incident #106", at(9, 6, 5))]);
  assert.deepEqual(x, { host, at: at(9, 6), end: at(9, 6, 15), no: "alerts@lookout.example incident 107" });
  assert.equal(O.reportsOf([a("Garden Went Down Incident #107", at(9, 6), { over: at(9, 6, 10) })], [ok("Garden Went Down Incident #107", at(9, 6, 15))])[0].end, at(9, 6, 10));
  // no number: the all-clear of the second one doesn't make the first two days long
  const two = O.reportsOf([a("[DOWN] garden.example", at(7, 6)), a("[DOWN] garden.example", at(9, 6))], [ok("[UP] garden.example", at(9, 6, 20))]);
  assert.deepEqual(two.map((r) => r.end), [undefined, at(9, 6, 20)]);
  // an all-clear an older version had listed as an alarm is no outage
  assert.equal(O.reportsOf([a("Garden Went Down Incident #107", at(9, 6, 15), { messageId: "<b>" })], [ok("Garden Went Down Incident #107", at(9, 6, 15), { messageId: "<b>" })]).length, 0);
  // a receipt settles no outage
  assert.equal(O.reportsOf([a("Garden Went Down Incident #107", at(9, 6))], [ok("Garden Went Down Incident #107", at(9, 7), { amount: "$5" })])[0].end, undefined);
});

const three = [down(at(7, 9), 15, "incident 1"), down(at(8, 21), 60, "incident 2"), down(at(10, 6), 15, "incident 3")];
t("three within a week are a habit, two aren't, and three in a month aren't", () => {
  assert.equal(O.downHabits(three, {}, now)[0].list.length, 3);
  assert.deepEqual(O.downHabits(three.slice(1), {}, now), []);
  assert.deepEqual(O.downHabits([down(now - 20 * DAY, 5), down(now - 10 * DAY, 5), down(now - DAY, 5)], {}, now), []);
  assert.deepEqual(O.downHabits([...three.slice(0, 2), down(at(10, 6), 15, "incident 3", "barn.example")], {}, now), [], "of one website");
});
t("what hangs together with the week is told with it, what was weeks before isn't", () => {
  const list = [down(now - 29 * DAY, 5), down(now - 12 * DAY, 5), down(now - 8 * DAY, 5), ...three];
  assert.equal(O.downHabits(list, {}, now)[0].list.length, 5);
});
t("Done: quiet until it has happened three more times", () => {
  const marks = { [host]: { done: at(10, 7) } };
  assert.deepEqual(O.downHabits(three, marks, now), []);
  const later = [...three, down(at(10, 20), 5), down(at(11, 6), 5)];
  assert.deepEqual(O.downHabits(later, marks, at(11, 12)), []);
  const back = O.downHabits([...later, down(at(12, 6), 5)], marks, at(12, 12));
  assert.equal(back[0].list.length, 6, "and then with all of them");
});
t("told once, and again only a week later", () => {
  const list = O.downHabits(three, {}, now);
  assert.equal(O.toTell(list, {}, now).length, 1);
  assert.equal(O.toTell(list, { [host]: { told: now - DAY } }, now).length, 0);
  assert.equal(O.toTell(list, { [host]: { told: now - 8 * DAY } }, now).length, 1);
});
t("in words: how often, how long, and the last one", () => {
  const [h] = O.downHabits(three, {}, now);
  assert.equal(O.habitTitle(h), "garden.example was reported down 3 times since Jan 7");
  assert.equal(O.habitSays(h, now), "For 15 min to 1 h at a time, 1 h 30 min in all. The last report came today at 6:00 AM.");
  const same = { host, list: O.outagesOf([down(at(7, 9), 15), down(at(8, 9), 15), down(at(9, 9), 15)]) };
  assert.equal(O.habitSays(same, now), "Each time for about 15 min. The last report came yesterday at 9:00 AM.");
  const none = { host, list: [{ at: at(8, 6) }, { at: at(7, 6) }] };
  assert.equal(O.habitSays(none, now), "The last report came on Jan 8 at 6:00 AM.", "no length is made up");
  const some = { host, list: [{ at: at(8, 6) }, { at: at(7, 6), end: at(7, 6, 20) }] };
  assert.match(O.habitSays(some, now), /^Each time for about 20 min, as far as it was said\. /);
});
t("the times to hand on: the oldest first, with the zone, also over midnight", () => {
  const h = { host, list: [{ at: at(9, 23, 50), end: at(10, 0, 20) }, { at: at(8, 6) }, { at: at(7, 6), end: at(7, 9, 5) }] };
  assert.equal(
    O.habitText(h, "America/New_York"),
    ["garden.example was reported down 3 times since Jan 7.", "The times are those of the monitoring emails (time zone: America/New_York):", "- Thu, Jan 7, 6:00 AM to 9:05 AM (3 h 5 min)", "- Fri, Jan 8, 6:00 AM, no word on when it was back", "- Sat, Jan 9, 11:50 PM to Jan 10, 12:20 AM (30 min)", "", "What does the server's log say about these times?"].join("\n"),
  );
  assert.doesNotMatch(O.habitText(h, ""), /time zone/);
});

console.log(`${n} tests passed`);
