// Rule 275: an Inbox item put off until later. Run: node --experimental-strip-types scripts/test-snooze.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/snoozeRules.ts");
const { freshToRing, freshWaiting, settledTags, waitingNote, briefFrom } = await import("../lib/inboxRules.ts");
const { standing } = await import("../lib/morningRules.ts");
const { reportBoardItems } = await import("../lib/projectReportRules.ts");
const { flagsFrom } = await import("../lib/teamsUpdatesRules.ts");

let n = 0;
const test = (name, f) => {
  f();
  n++;
  console.log(`ok ${name}`);
};
const H = 3600e3;
const D = 24 * H;
const now = new Date(2026, 11, 30, 13, 20).getTime(); // a Wednesday, 13:20
const q = (id, x = {}) => ({ id: `needs:${id}`, kind: "session", kindLabel: "Waiting for your answer", title: "Recipe box", state: "waiting", at: now - H, sessionKey: "claude:aaa", wroteAt: now - 2 * H, ...x });

test("a snoozed item leaves the list until its time, and is back on top with a mark", () => {
  const all = { "needs:1": { until: now + H, at: now } };
  const other = q("2", { sessionKey: "claude:bbb", at: now });
  const during = R.withSnoozes([q("1"), other], all, now + 60e3);
  assert.deepEqual(during.map((i) => i.state), ["snoozed", "waiting"]);
  assert.deepEqual(during[0].snooze, { until: now + H, was: "waiting" });
  const after = R.withSnoozes(during, all, now + H + 1);
  assert.deepEqual(after.map((i) => [i.state, i.snooze, i.back]), [["waiting", undefined, now + H], ["waiting", undefined, undefined]]);
  assert.deepEqual([...after].sort(R.byNewest).map((i) => i.id), ["needs:1", "needs:2"]);
  assert.equal(R.withSnoozes([q("1")], all, now + H + D + 1)[0].back, undefined, "after a day it is an item like any other");
});
test("an AI's permission request gives up within minutes: it stands before all else, the one that ends first in front (rule 312)", () => {
  const M = 60_000;
  const list = [q("new", { at: now }), q("soon", { at: now - H, soon: true, due: now + 5 * H }), { id: "missed:pc:s1", state: "waiting", at: now - D, stands: now + D }, { id: "perm:pc:2", state: "waiting", at: now - M, stands: now + 9 * M }, { id: "perm:pc:1", state: "waiting", at: now - 30_000, stands: now + 30_000 }, { id: "perm:pc:3", state: "waiting", at: now - 5 * M }];
  assert.deepEqual([...list].sort(R.byNewest).map((i) => i.id), ["perm:pc:1", "perm:pc:3", "perm:pc:2", "needs:soon", "needs:new", "missed:pc:s1"]);
  assert.equal(R.givesUp(list[2]), undefined, "one that was missed waits two days");
});
test("doing it twice changes nothing, and taking the snooze away puts everything back", () => {
  const all = { "needs:1": { until: now + H, at: now }, "job:9": { until: now + H, at: now } };
  const items = [q("1"), { id: "job:9", kindLabel: "Reply", title: "x", state: "failed", at: now - H }];
  const once = R.withSnoozes(items, all, now);
  assert.deepEqual(R.withSnoozes(once, all, now), once);
  assert.deepEqual(R.withSnoozes(once, {}, now), items);
  assert.deepEqual(once.map((i) => R.unsnoozed(i)), items, "an assistant sees it as it is");
});
test("offers and failures can be put off; what runs or is done can't, nor a permission request", () => {
  const can = (i) => R.canSnooze({ kindLabel: "", ...i }, now);
  assert.ok(can({ id: "next:1", state: "done" }) && can({ id: "job:1", state: "failed" }) && can({ id: "agent:mail:pending:1", state: "waiting" }));
  assert.ok(!can({ id: "job:1", state: "done" }) && !can({ id: "job:1", state: "running" }));
  assert.ok(!can({ id: "perm:pc:1", state: "waiting" }), "it runs out in ten minutes");
  assert.ok(!can({ id: "card:1", state: "waiting", stands: now + H }), "over before an hour is");
  assert.ok(can({ id: "card:1", state: "waiting", stands: now + D }));
  assert.equal(R.withSnoozes([{ id: "job:1", kindLabel: "Reply", state: "running" }], { "job:1": { until: now + H, at: now } }, now)[0].state, "running", "tried again meanwhile: it runs");
});
test("the same question asked again by itself stays put off; a new one doesn't", () => {
  const all = { "needs:1": { until: now + 5 * H, at: now, session: "claude:aaa", ask: "Waiting for your answer" } };
  const state = (x) => R.withSnoozes([q("2", { at: now + H, ...x })], all, now + H)[0].state;
  assert.equal(state({}), "snoozed", "a background job reported in, and it ends with the same question");
  assert.equal(state({ wroteAt: now + 60e3 }), "waiting", "the owner wrote to it since");
  assert.equal(state({ kindLabel: "Waiting for you to sign in" }), "waiting", "another kind of thing");
  assert.equal(state({ wroteAt: undefined }), "waiting", "not known when the owner last wrote");
  assert.equal(state({ sessionKey: "claude:ccc" }), "waiting");
  assert.equal(R.withSnoozes([q("3", { at: now + 6 * H })], all, now + 7 * H)[0].back, undefined, "asked after the snooze was over");
});
test("a draft that is written again stays put off", () => {
  const run = (id, ranAt) => ({ id, stream: "shop", streamName: "Shop", chatName: "Team", target: "chat", kind: "update", state: "drafted", ranAt, commits: [], text: "" });
  const about = (r, t) => flagsFrom([r], t)[0].about;
  assert.equal(about(run("a", now), now), about(run("b", now + H), now + H));
  assert.equal(about(run("a", now), now), about(run("a", now), now + 3 * D), "two days old it gets another id");
  const all = { "agent:teams:draft:a": { until: now + D, at: now, about: "update:shop:update" } };
  const it = (about) => R.withSnoozes([{ id: "agent:teams:draft:b", kindLabel: "Update", state: "waiting", at: now + H, about }], all, now + 2 * H)[0].state;
  assert.deepEqual([it("update:shop:update"), it("update:garden:update"), it(undefined)], ["snoozed", "waiting", "waiting"]);
});
test("the choices: later today, tomorrow, Monday, never twice the same", () => {
  const ids = (d, stands) => R.snoozeChoices(d, stands).map((c) => c.id);
  const at = (d, id) => new Date(R.snoozeChoices(d).find((c) => c.id === id).at);
  const wed = new Date(now);
  assert.deepEqual(ids(wed), ["hour", "three", "evening", "tomorrow", "monday"]);
  assert.equal(at(wed, "tomorrow").toString(), new Date(2026, 11, 31, 8).toString());
  assert.equal(at(wed, "monday").toString(), new Date(2027, 0, 4, 8).toString());
  assert.deepEqual(ids(new Date(2026, 11, 30, 15)), ["hour", "evening", "tomorrow", "monday"], "three hours from then IS the evening");
  assert.deepEqual(ids(new Date(2026, 11, 30, 21)), ["hour", "tomorrow", "monday"]);
  assert.deepEqual(ids(new Date(2027, 0, 3, 10)), ["hour", "three", "evening", "tomorrow"], "on a Sunday, tomorrow is Monday");
  assert.equal(R.snoozeChoices(new Date(2027, 0, 4, 10)).at(-1).label, "Next Monday");
  const night = new Date(2026, 11, 31, 1, 30);
  assert.deepEqual(ids(night), ["hour", "three", "morning", "monday"]);
  assert.equal(at(night, "morning").toString(), new Date(2026, 11, 31, 8).toString());
  assert.deepEqual(ids(wed, now + 5 * H), ["hour", "three"], "a card that can't be answered after five hours");
  for (let h = 0; h < 24 * 14; h++) {
    const d = new Date(now + h * H);
    const c = R.snoozeChoices(d);
    assert.ok(c.every((x) => x.at > d.getTime()) && new Set(c.map((x) => x.at)).size === c.length && c.length >= 2 && c.length <= 5, d.toString());
    assert.deepEqual([...c].sort((a, b) => a.at - b.at), c, d.toString());
  }
});
test("a time of one's own", () => {
  assert.deepEqual(R.checkUntil(now + D, now), { at: now + D });
  for (const [v, why] of [["x", /Pick a day/], [NaN, /Pick a day/], [now - 1, /passed already/], [now + 91 * D, /longest/]]) assert.match(R.checkUntil(v, now).why, why);
  assert.match(R.checkUntil(now + D, now, now + D).why, /can't be answered/);
  assert.match(R.untilSay(now + H, now), /^2:20/);
  assert.match(R.untilSay(new Date(2026, 11, 31, 8).getTime(), now), /^tomorrow, 8:00/);
  assert.match(R.untilSay(new Date(2027, 0, 4, 8).getTime(), now), /^\S+, 8:00/);
  assert.match(R.untilSay(new Date(2027, 1, 4, 8).getTime(), now), /4.*8:00/);
});
test("a warning is back before what it warns of happens, whatever was picked", () => {
  // the owner put "Claude's sign-in ends soon" off until Monday 8:00, the day it ends
  const ends = new Date(2027, 0, 4, 14, 22).getTime();
  const monday = new Date(2027, 0, 4, 8).getTime();
  const card = { id: "fleet:signin:PC-1:soon:4Jan", kindLabel: "Sign in again", title: "x", state: "waiting", at: now - H, ends };
  const all = { [card.id]: { until: monday, at: now } }; // pressed before this was known
  const sunday = new Date(2027, 0, 3, 14, 20).getTime();
  assert.equal(R.withSnoozes([card], all, now + H)[0].snooze.until, sunday, "a day before");
  assert.equal(R.withSnoozes([card], all, sunday - 60e3)[0].state, "snoozed");
  assert.deepEqual([R.withSnoozes([card], all, sunday)[0].state, R.withSnoozes([card], all, sunday)[0].back], ["waiting", sunday]);
  assert.equal(R.withSnoozes([{ ...card, ends: undefined }], all, sunday)[0].state, "snoozed", "anything else keeps the time that was picked");
  // what is offered: Monday isn't, "Before it ends" is
  const ids = (e, d = now) => R.snoozeChoices(new Date(d), undefined, e).map((c) => c.id);
  assert.deepEqual(ids(ends), ["hour", "three", "evening", "tomorrow", "before"]);
  assert.equal(R.snoozeChoices(new Date(now), undefined, ends).at(-1).at, sunday);
  assert.deepEqual(ids(now + 30 * D), ["hour", "three", "evening", "tomorrow", "monday"], "all of them are in time");
  assert.deepEqual(ids(now + 6 * H), ["hour", "three", "before"], "six hours to go: back when two are left");
  assert.equal(R.lastCall(now + 6 * H, now), now + 4 * H);
  assert.equal(R.canSnooze({ ...card, ends: now + 6 * H }, now), true);
  assert.equal(R.canSnooze({ ...card, ends: now + 80 * 60e3 }, now), false, "over soon: it can't be put off");
  assert.equal(R.canSnooze({ ...card, ends: now - H }, now), true, "it may have ended: what comes of it is another card");
  assert.match(R.checkUntil(monday, now, undefined, ends).why, /^It ends .*: pick a time before Sunday, 2:20/);
  assert.deepEqual(R.checkUntil(sunday, now + 5 * 60e3, undefined, ends), { at: sunday }, "read for five minutes first");
  // an estimate that moves (hours left, rounded) doesn't send a card away again that is back
  const est = { [card.id]: { until: now + 4 * H, at: now, ends: now + 6 * H } };
  assert.equal(R.withSnoozes([{ ...card, ends: now + 7 * H }], est, now + 4 * H + 60e3)[0].state, "waiting");
  assert.equal(R.withSnoozes([{ ...card, ends: now + 5 * H }], est, now + 3.5 * H)[0].state, "snoozed");
});
test("the phone: quiet while it is snoozed, its notification goes, and it rings once when it is back", () => {
  const all = { "needs:1": { until: now + H, at: now } };
  const seen = {};
  const at = (t) => R.withSnoozes([q("1", { hereAt: now - H })], all, t);
  freshWaiting([q("1")], seen, now - 60e3);
  assert.equal(freshWaiting(at(now + 60e3), seen, now + 60e3).length, 0);
  assert.deepEqual(settledTags(at(now + 10 * 60e3), seen, now + 10 * 60e3), ["wait-needs:1"]);
  const back = freshWaiting(at(now + H + 60e3), seen, now + H + 60e3, { ms: 5 * 60e3, held: {}, spared: 0 });
  assert.equal(back.length, 1, "though it was told, less than an hour or so ago, and its owner sat at it");
  assert.match(waitingNote(back).body, /^Snoozed until now/);
  assert.equal(freshWaiting(at(now + H + 120e3), seen, now + H + 120e3).length, 0);
});
test("…also when its own agent had told the owner, and when alerts are being gathered", () => {
  const all = { "agent:mail:pending:1": { until: now + H, at: now } };
  const mail = { id: "agent:mail:pending:1", kind: "agent", kindLabel: "Email agent", title: "3 emails wait for your OK", state: "waiting", at: now - H, told: true };
  const seen = {};
  assert.equal(freshWaiting([mail], seen, now - 60e3).length, 0);
  const gather = { ms: 10 * 60e3, ring: { at: now + H - 60e3, ids: ["x"] }, held: {}, spared: 0 };
  const hold = { ms: 0, held: {}, spared: 0 };
  const other = { ...q("x"), id: "x", sessionKey: undefined, state: "waiting" };
  seen.x = now;
  const look = (t) => freshToRing([other, ...R.withSnoozes([mail], all, t)], seen, t, hold, gather).map((i) => i.id);
  assert.deepEqual(look(now + H + 60e3), [], "it comes with the next ring");
  assert.deepEqual(look(now + H + 10 * 60e3), ["agent:mail:pending:1"]);
  assert.deepEqual(look(now + H + 11 * 60e3), []);
});
test("the brief doesn't count it, and its writer is told it is still open", () => {
  const items = R.withSnoozes([q("1"), q("2", { sessionKey: "claude:bbb" })], { "needs:1": { until: now + D, at: now } }, now);
  assert.equal(briefFrom({ items }, now).waiting, 1);
  const o = { now, since: now - D, waiting: items.filter((i) => i.state === "waiting"), snoozed: items.filter((i) => i.state === "snoozed"), worked: [], machines: [], failed: [], schedules: [], limited: [], paused: false };
  assert.match(standing(o), /WAITING ON THE OWNER \(1\)[\s\S]*SNOOZED BY THE OWNER \(1\): still open[\s\S]*Recipe box.*\[until Thu/);
  assert.doesNotMatch(standing({ ...o, snoozed: [] }), /SNOOZED/);
});
test("what its age would have taken off the list stays until some days after its time", () => {
  const all = { "report:r": { until: now + 5 * D, at: now } };
  assert.ok(R.heldBySnooze("report:r", all, now + 6 * D) && !R.heldBySnooze("report:r", all, now + 9 * D) && !R.heldBySnooze("report:z", all, now));
  const r = { id: "r", project: "Shop", kind: "weekly", label: "last week", periodKey: "w", at: now - H, state: "failed", by: "owner" };
  assert.equal(reportBoardItems([r], now + 4 * D).length, 0);
  assert.equal(reportBoardItems([r], now + 4 * D, undefined, (id) => R.heldBySnooze(id, all, now + 4 * D)).length, 1);
  assert.deepEqual(Object.keys(R.liveSnoozes({ ...all, old: { until: now - 4 * D, at: 0 } }, now)), ["report:r"]);
});
console.log(`${n} tests passed`);
