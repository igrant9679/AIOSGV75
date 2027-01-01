// Rule 367: the email agent asks once, and an answer holds. Run: node --experimental-transform-types scripts/test-mail-asks.mjs
// (The same through a whole reading of a mailbox: part 15 of test-gmail-order.mjs.)
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/mailAskRules.ts");
const W = await import("../lib/agentWaitingRules.ts");
const H = await import("../lib/mailHabitRules.ts");
let n = 0;
const test = (name, fn) => (fn(), n++, console.log(`ok ${n} - ${name}`));
const DAY = 86_400_000, NOW = 1_800_000_000_000;
const GARDEN = '"Garden shop" <news@garden.example>', BARN = "Barn <post@barn.example>";
const ask = (id, from, hours, o = {}) => ({ id, at: NOW - hours * 3_600_000, account: "a", from, ref: `a:${id}`, action: { kind: "unsubscribe", why: "offers" }, ...o });
const did = (from, days, o = {}) => ({ at: NOW - days * DAY, account: "a", from, kind: "filed", folder: "News", how: "owner", ...o });

test("three emails of one sender are one question, about the newest, under the id that was there first", () => {
  const list = [ask("p4", GARDEN, 1, { subject: "May" }), ask("p3", BARN, 2), ask("p2", "News <NEWS@garden.example>", 5), ask("p1", GARDEN, 9, { times: 2 })];
  const one = R.onePerSender(list, [], [], NOW);
  assert.deepEqual(one.map((x) => [x.id, x.ref, x.times]), [["p1", "a:p4", 4], ["p3", "a:p3", undefined]]);
  assert.deepEqual([one[0].subject, one[0].at], ["May", NOW - 9 * 3_600_000], "since when it waits stays: no new card in the Inbox");
  assert.equal(one[1], list[1], "what is alone stays as it is");
  assert.deepEqual(R.onePerSender(one, [], [], NOW), one, "and a second time changes nothing");
});

test("another mailbox, a sender that couldn't be read, and a question about one email stay their own", () => {
  const file = { action: { kind: "file", folder: "News", why: "newsletter" } };
  const list = [ask("1", GARDEN, 1), ask("2", GARDEN, 2, { account: "b" }), ask("3", "", 1), ask("4", "", 2), ask("5", GARDEN, 1, file), ask("6", GARDEN, 2, file)];
  assert.deepEqual(R.onePerSender(list, [], [], NOW), list);
});

test("a No holds for half a year, a fresh unsubscribe for two weeks", () => {
  const no = (days, o = {}) => [{ at: NOW - days * DAY, account: "a", from: GARDEN, kind: "unsubscribe", ...o }];
  const may = (noes, done = []) => R.unsubAsk({ account: "a", from: GARDEN }, noes, done, NOW);
  assert.equal(may(no(1)).ask, false);
  assert.equal(may(no(179)).ask, false);
  assert.equal(may(no(181)).ask, true);
  for (const o of [{ account: "b" }, { from: BARN }, { kind: "file" }, { kind: undefined }, { from: "" }]) assert.equal(may(no(1, o)).ask, true, JSON.stringify(o));
  assert.deepEqual(R.onePerSender([ask("1", GARDEN, 1), ask("2", BARN, 1)], no(1), [], NOW).map((x) => x.id), ["2"], "also one that waits since before it");
  const left = (days, kind = "unsubscribed") => [did(GARDEN, days, { kind, folder: undefined })];
  assert.deepEqual([may([], left(3)), may([], left(3, "unsubscribe-link")), may([], left(16)), may([], left(3, "failed"))], [{ ask: false }, { ask: false }, { ask: true, after: 16 }, { ask: true }]);
  assert.deepEqual(may([], left(16, "unsubscribe-link")), { ask: true }, "whether their own page was ever finished isn't known here");
  assert.deepEqual(may([], [...left(40), ...left(5)]), { ask: false }, "the last time counts");
  assert.equal(R.unsubAsk({ account: "a", from: "" }, [{ at: NOW, account: "a", from: "", kind: "unsubscribe" }], [], NOW).ask, true, "two without a sender aren't one sender");
});

test("three Yeses for a sender and a folder, and nothing else, settle it", () => {
  const before = (l, noes = [], o = {}) => R.saidYesBefore({ account: "a", from: GARDEN, folder: "News", ...o }, noes, l, NOW);
  const yes = [did(GARDEN, 1), did(GARDEN, 5), did(GARDEN, 30)];
  assert.equal(before(yes), true);
  assert.equal(before(yes.slice(1)), false);
  assert.equal(before([...yes.slice(1), did(GARDEN, 91)]), false, "one of them too long ago");
  assert.equal(before(yes, [], { folder: "Offers" }), false);
  assert.equal(before(yes, [], { account: "b" }), false);
  assert.equal(before(yes, [], { from: "" }), false);
  assert.equal(before([...yes, did(GARDEN, 2, { folder: "Offers" })]), false, "not always the same folder");
  assert.equal(before([...yes, did(GARDEN, 2, { kind: "trashed", folder: "Trash" })]), false);
  assert.equal(before([...yes, did(GARDEN, 2, { how: "auto", undone: NOW })]), false, "one was put back");
  assert.equal(before([...yes, did(GARDEN, 2, { kind: "restored", folder: "Inbox" })]), false, "one was moved back by hand");
  assert.equal(before(yes.map((x) => ({ ...x, how: "auto" }))), false, "what it did when it was sure is no answer of the owner's");
  assert.equal(before(yes.map((x) => ({ ...x, trial: true }))), false, "a mailbox on trial asks about everything");
  assert.equal(before(yes.map((x) => ({ ...x, how: "auto", detail: R.SAID_BEFORE }))), true, "or it would ask again after ninety days");
  const no = (o = {}) => [{ at: NOW - DAY, account: "a", from: GARDEN, ...o }];
  assert.equal(before(yes, no()), false);
  assert.equal(before(yes, no({ kind: "file" })), false);
  assert.equal(before(yes, no({ kind: "unsubscribe" })), true, "staying subscribed says nothing about the folder");
});

test("the suggested rules don't take it for a No to moving their mail either", () => {
  const w = { now: NOW, rules: [], accounts: [{ id: "a", label: "Home", address: "sam@harbour.example" }], protectedSenders: [], vips: [] };
  const noes = [1, 2, 3].map((d) => ({ at: NOW - d * DAY, from: GARDEN, kind: "unsubscribe" }));
  const activity = [1, 2, 3].map((d) => ({ ...did(GARDEN, d), subject: "Hello" }));
  assert.deepEqual(H.fromAnswers({ activity, noes }, w).map((s) => s.kind), ["always"]);
  assert.deepEqual(H.fromAnswers({ activity: [], noes }, w), []);
  assert.deepEqual(H.fromAnswers({ activity: [], noes: noes.map((x) => ({ ...x, kind: "file" })) }, w).map((s) => s.kind), ["keep"]);
});

test("the Inbox says what is asked: emails to move, and senders to leave", () => {
  const p = (id, kind) => ({ id, at: NOW + Number(id), from: GARDEN, subject: "Spring", why: "w", ...(kind ? { kind } : {}) });
  const title = (...pending) => W.agentItems({ mail: { pending, asked: [] } }, NOW)[0].title;
  assert.equal(title(p(1, "file"), p(2, "trash"), p(3, "unsubscribe")), "2 emails and 1 unsubscribe wait for your OK");
  assert.equal(title(p(1, "unsubscribe"), p(2, "unsubscribe")), "2 unsubscribes wait for your OK");
  assert.equal(title(p(1), p(2)), "2 emails wait for your OK", "a home on an older version doesn't say which");
  assert.equal(title(p(1, "file")), "An email waits for your OK: Spring");
  const [one] = W.agentItems({ mail: { pending: [p(1, "unsubscribe")], asked: [] } }, NOW);
  assert.deepEqual([one.title, one.actions.map((a) => a.label)], ["Unsubscribe from Garden shop?", ["Yes, unsubscribe", "Always for this sender", "No", "Never for this sender"]]);
  const day = (...pending) => W.agentDay({ mail: { pending, asked: [] } }, NOW).lines.join(" ");
  assert.match(day(p(1, "unsubscribe")), /1 unsubscribe waits for your OK/);
  assert.match(day(p(1, "file")), /1 email waits for your OK/);
  assert.match(day(p(1, "file"), p(2, "unsubscribe"), p(3, "unsubscribe")), /1 email and 2 unsubscribes wait for your OK/);
});
test("a Yes to all says what came of it: senders told, pages only the owner can finish, emails moved", () => {
  const say = (done, left = 0, links = 0, folder) => R.yesSays({ done, left, links }, folder);
  assert.equal(say(1), "1 email done.");
  assert.equal(say(0), "0 emails done.");
  assert.equal(say(12, 0, 0, "News"), "12 emails moved to News.");
  assert.equal(say(13, 11, 2), "Unsubscribed from 11 senders. 2 more only let you leave on their own page: open each under What it did.");
  assert.equal(say(1, 0, 1), "1 sender only lets you leave on its own page: open it under What it did.");
  assert.equal(say(5, 1, 0), "4 emails done. Unsubscribed from 1 sender.");
});

console.log(`mail asks: all ${n} tests pass`);
