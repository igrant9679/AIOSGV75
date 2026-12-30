import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Rule 262: what waits, one at a time. The order, the next card, putting off and going back, the round a browser keeps, the
// words at its end, and the link an alert about several things opens.
// Run: node --experimental-strip-types scripts/test-one-by-one.mjs
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/oneByOneRules.ts");
const { waitGroup } = await import("../lib/waitGroups.ts");
const { roundHref, roundIn, askedIn } = await import("../lib/inboxRules.ts");
const { frontLink, PAGE_RE } = await import("../lib/frontLinkRules.ts");
const { startRound, keptRound, roundOrder, nextUp, placeIn, settled, passed, putOff, goBack, keepPutOff, endSays, OFFERS, ROUND_MS, PUT_OFF_MS } = R;

const T = 1_767_000_000_000;
const row = (id, group, minAgo) => ({ id, group, at: T - minAgo * 60_000 });
const rows = [row("sign", "signins", 900), row("mail", "email", 300), row("q-new", "questions", 5), row("q-old", "questions", 200), row("ok", "approvals", 1), row("odd", "something new", 50)];

// ── the order
assert.deepEqual(roundOrder(rows, []), ["ok", "q-old", "q-new", "mail", "odd", "sign"], "what holds work up first, the oldest of a kind first, sign-ins last");
assert.deepEqual(roundOrder(rows, ["mail", "q-new", "gone"]).slice(0, 3), ["mail", "q-new", "ok"], "what the alert named, in its order");
assert.deepEqual(roundOrder(rows, [], { ok: T - 1000, "q-old": T - 5000 }), ["q-new", "mail", "odd", "sign", "q-old", "ok"], "put off before: last, the longest ago first");
assert.equal(roundOrder(rows, ["ok"], { ok: T })[0], "ok", "an alert about it brings it back to the front");
assert.deepEqual(roundOrder([], ["x"]), []);
for (const g of ["approvals", "questions", "incidents", "drafts", "email", "signins"]) assert.ok(roundOrder([row("o", "other", 1), row("g", g, 1)], []).length === 2, g);
// every kind the Inbox has is one the order knows (an unknown one goes with "other")
for (const i of [{ id: "needs:1", kind: "session" }, { id: "fleet:1", kind: "approval" }, { id: "x", kind: "agent" }]) assert.equal(typeof waitGroup(i), "string");
console.log("ok - the order of a round");

// ── through it
{
  let r = startRound(T);
  const pin = (list) => {
    const { now } = nextUp(list, r);
    if (r.at === null && now) r = { ...r, at: now };
    return now;
  };
  let list = rows;
  assert.equal(pin(list), "ok");
  assert.deepEqual([nextUp(list, r).after, placeIn(list, r)], ["q-old", { n: 1, of: 6 }]);
  // a new approval arrives: the card on screen stays
  list = [row("ok2", "approvals", 0), ...list];
  assert.deepEqual([nextUp(list, r), placeIn(list, r)], [{ now: "ok", after: "ok2" }, { n: 1, of: 7 }]);
  // answered: it leaves the list, the count stands
  r = settled(r, T + 1);
  list = list.filter((x) => x.id !== "ok");
  assert.equal(pin(list), "ok2");
  assert.deepEqual(placeIn(list, r), { n: 2, of: 7 });
  r = settled(r, T + 2);
  list = list.filter((x) => x.id !== "ok2");
  pin(list);
  // the list hasn't caught up with an answer yet, or it was answered elsewhere: still a place that makes sense
  assert.deepEqual(placeIn(list.filter((x) => x.id !== "q-old"), r), { n: 3, of: 7 });
  // put off: the next, and it comes back with Back
  r = putOff(r, "q-old", T + 3);
  assert.equal(pin(list), "q-new");
  assert.deepEqual(placeIn(list, r), { n: 4, of: 7 });
  r = goBack(r, list, T + 4);
  assert.deepEqual([r.at, r.later, placeIn(list, r)], ["q-old", [], { n: 3, of: 7 }]);
  assert.equal(nextUp(list, r).after, "q-new");
  // to the end: everything put off
  for (const id of ["q-old", "q-new", "mail", "odd", "sign"]) {
    assert.equal(r.at, id);
    r = putOff(r, id, T + 5);
    pin(list);
  }
  assert.deepEqual([nextUp(list, r), r.at], [{ now: null, after: null }, null]);
  assert.deepEqual(goBack(r, list.filter((x) => x.id !== "sign"), T).at, "odd", "back to the last one that still waits");
  assert.equal(goBack(r, [], T), r);
  // something new while the end is on screen
  assert.equal(nextUp([...list, row("new", "questions", 0)], r).now, "new");
  // one that left by itself isn't counted as settled
  assert.equal(passed({ ...r, at: "x" }, T).settled, r.settled);
}
console.log("ok - next, later, back, and what changes meanwhile");

// ── what a browser keeps
{
  const r = { ...startRound(T, { first: ["a"], kind: "email" }), at: "b", later: ["c"], settled: 2 };
  assert.deepEqual(keptRound(JSON.stringify(r), T + ROUND_MS), r);
  assert.equal(keptRound(JSON.stringify(r), T + ROUND_MS + 1), null, "left for too long");
  assert.equal(keptRound(JSON.stringify(r), T - 3600_000), null, "a clock that was put back");
  for (const bad of [null, "", "{", "[]", "7", '{"at":"x"}', JSON.stringify({ ...r, at: null }), '{"touched":"now"}']) assert.equal(keptRound(bad, T), null, String(bad));
  assert.deepEqual(keptRound(JSON.stringify({ touched: T, at: "b", later: "x", first: [1, "ok"], settled: "2", kind: {} }), T), { at: "b", later: [], settled: 0, first: ["ok"], kind: null, touched: T });
  assert.deepEqual(keepPutOff({ a: T - 1000, b: T - PUT_OFF_MS, c: "x", d: T + 3600_000 }, T), { a: T - 1000 });
  for (const bad of [null, 3, "x", []]) assert.deepEqual(keepPutOff(bad, T), {});
}
console.log("ok - a round is taken up again, not an old one");

// ── the end
{
  const say = (x) => endSays({ settled: 0, later: 0, others: 0, offers: 0, kind: null, ...x });
  assert.deepEqual(say({}), { title: "Nothing waits on you", line: "New questions show here as they come." });
  assert.deepEqual(say({ settled: 4 }), { title: "That's all: 4 settled", line: "New questions show here as they come." });
  assert.deepEqual(say({ settled: 3, later: 2, others: 1, kind: "email" }), { title: "That's all: 3 settled", line: "You left 2 for later. 1 other thing waits on you." });
  assert.deepEqual(say({ later: 5, offers: 1 }), { title: "That was the last one", line: "You left 5 for later. 1 finished session offers a next step." });
  assert.deepEqual(say({ kind: OFFERS, offers: 3, others: 2 }), { title: "No more offers", line: "2 things wait on you." }, "an offers round doesn't advertise itself");
}
console.log("ok - what the end says");

// ── the link
{
  const real = (n) => `needs:PC-${n}:0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab:1767000000000:waiting`;
  const two = roundHref([real(1), real(2)]);
  assert.deepEqual(roundIn(two.slice(two.indexOf("?"))), [real(1), real(2)]);
  const many = roundHref([1, 2, 3, 4, 5, 6, 7, 8].map(real));
  assert.ok(many.length < 300 && PAGE_RE.test(many), many);
  assert.equal(decodeURIComponent(frontLink("acme", many).split("?to=")[1]), many, "it fits a link into another network");
  assert.equal(roundHref([]), "/inbox?one=1");
  assert.equal(roundHref(["<x>", ""]), "/inbox?one=1");
  assert.deepEqual(roundIn("?one=1"), []);
  assert.deepEqual(roundIn("?one=%3Cscript%3E,plan%3A1,plan%3A1"), ["plan:1"]);
  for (const none of ["", "?open=needs%3A1", "?one="]) assert.equal(roundIn(none), null, none);
  assert.equal(askedIn("?one=needs%3A1"), null, "not one question's own link");
}
console.log("ok - the link of an alert about several");
