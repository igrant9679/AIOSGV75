// Rule 304: what a reply that waits its turn really waits for (lib/waitLineRules.ts).
import assert from "node:assert/strict";
import { goesBefore, inTalk, mayStart, sessionHolds, standsStill, STILL_MS, windowWait } from "../lib/waitLineRules.ts";

let n = 0;
const ok = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};
const K = "claude:shop";
const j = (id, createdAt, more = {}) => ({ id, key: K, status: "queued", createdAt, ...more });

ok("messages to one session go in order", () => {
  const a = j("a", 1);
  const b = j("b", 2);
  assert.equal(goesBefore(a, b), true);
  assert.equal(goesBefore(b, a), false);
  assert.equal(goesBefore(a, a), false);
  // one at work goes first, whenever it was sent
  assert.equal(goesBefore(j("c", 3, { status: "running" }), a), true);
  assert.equal(goesBefore(j("d", 1, { key: "claude:other" }), b), false);
});

ok("a branch is in nobody's way: 30 December 2026, an Autopilot message behind one that waited for a window to close", () => {
  const branch = j("branch", 1, { forkAsked: true });
  const pilot = j("pilot", 2);
  assert.equal(goesBefore(branch, pilot), false);
  assert.equal(goesBefore({ ...branch, status: "running" }, pilot), false);
  // …but who writes to the branch itself waits for it
  assert.equal(goesBefore({ ...branch, status: "running", liveKey: "claude:copy" }, j("later", 3, { key: "claude:copy" })), true);
  assert.equal(inTalk({ ...branch, resultKey: "claude:copy" }, "claude:copy"), true);
});

ok("only what the look was at may start: one that came in meanwhile, or after a look that failed, waits for the next look", () => {
  const w = (id, createdAt, more = {}) => j(id, createdAt, { whenFree: true, mode: "reply", ...more });
  const look = (seen, why = {}) => ({ seen: new Set(seen), why: new Map(Object.entries(why)) });
  const a = w("a", 1);
  assert.equal(mayStart(a, [a], look(["a"])), true);
  assert.equal(mayStart(a, [a], look([])), false, "it came in while the look was going on");
  assert.equal(mayStart(a, [a], look(["a"], { a: "the session to close" })), false);
  // the list may have moved on since the look: another message to the session has started, or came first after all
  const b = w("b", 2);
  assert.equal(mayStart(b, [a, b], look(["a", "b"])), false);
  assert.equal(mayStart(b, [{ ...a, status: "running" }, b], look(["a", "b"])), false);
  assert.equal(mayStart(b, [{ ...a, status: "done" }, b], look(["a", "b"])), true);
  assert.equal(mayStart(b, [w("o", 1, { key: "claude:other", status: "running" }), b], look(["b"])), true);
  // what waits for nothing isn't held up by any of this
  assert.equal(mayStart(j("c", 3, { mode: "reply" }), [a], look([])), true);
  assert.equal(mayStart(j("d", 3, { mode: "new", whenFree: true }), [a], look([])), true);
});

ok("a branch lets a turn at work end, and waits for nothing that is only in line", () => {
  const branch = j("branch", 5, { forkAsked: true });
  assert.equal(goesBefore(j("a", 1, { status: "running" }), branch), true);
  assert.equal(goesBefore(j("a", 1), branch), false);
  assert.equal(goesBefore(j("other", 1, { forkAsked: true, status: "running" }), branch), false);
});

ok("an open window holds a reply that it can't take, never a branch", () => {
  for (const s of ["idle", "waiting", "running"]) {
    assert.equal(sessionHolds(s, {}, false), true, s);
    assert.equal(sessionHolds(s, {}, true), false, s);
  }
  assert.equal(sessionHolds("ended", {}, false), false);
  assert.equal(sessionHolds(undefined, {}, false), false);
  assert.equal(sessionHolds("idle", { forkAsked: true }, false), false);
  assert.equal(sessionHolds("waiting", { forkAsked: true }, false), false);
  // only the reply that is being written
  assert.equal(sessionHolds("running", { forkAsked: true }, false), true);
  assert.equal(sessionHolds("running", { forkAsked: true }, true), true);
});

ok("a message without a session holds nothing up", () => {
  assert.equal(inTalk(j("a", 1), undefined), false);
  assert.equal(goesBefore({ id: "n", status: "running", createdAt: 1 }, { id: "m", status: "queued", createdAt: 2 }), false);
});

ok("rule 305: an Autopilot message that waits for a window stands still after ten minutes", () => {
  const T = 1_000_000_000;
  const o = { label: "Kitchen PC", now: T + STILL_MS };
  const w = (s, more = {}) => j("p", T, { waitReason: windowWait(s), ...more });
  const got = standsStill(w("idle"), [w("idle")], o);
  assert.equal(got.since, T + STILL_MS);
  assert.equal(got.shut, true);
  assert.match(got.why, /open in a window on Kitchen PC/);
  assert.equal(standsStill(w("idle"), [], { ...o, now: o.now - 1 }), undefined);
  // somebody was at work in it a moment ago: ten minutes from then
  assert.equal(standsStill(w("idle"), [], { ...o, lastAt: T + 60_000 }), undefined);
  assert.equal(standsStill(w("idle"), [], { ...o, now: o.now + 60_000, lastAt: T + 60_000 }).since, T + 60_000 + STILL_MS);
  // it asks something there: that answer is the owner's, the window isn't closed from here
  const asks = standsStill(w("waiting"), [], o);
  assert.equal(asks.shut, undefined);
  assert.match(asks.why, /something is asked there/);
  // these end by themselves
  assert.equal(standsStill(w("running"), [], o), undefined);
  assert.equal(standsStill(j("p", T, { waitReason: "Claude's limit to reset (6:10 PM)" }), [], o), undefined);
  assert.equal(standsStill(j("p", T), [], o), undefined);
  assert.equal(standsStill(w("idle", { status: "running" }), [], o), undefined);
});

ok("rule 305: behind an earlier message, what holds that one up counts", () => {
  const T = 1_000_000_000;
  const o = { label: "Kitchen PC", now: T + 2 * STILL_MS };
  const mine = j("p", T + 5, { waitReason: "an earlier message to this session to go first" });
  const first = j("a", T, { waitReason: windowWait("idle") });
  const got = standsStill(mine, [mine, first], o);
  assert.equal(got.shut, true);
  assert.match(got.why, /earlier message to this session goes first/);
  assert.equal(standsStill(mine, [mine, { ...first, status: "running", waitReason: undefined }], o), undefined);
  assert.equal(standsStill(mine, [mine, { ...first, waitReason: "Claude's limit to reset" }], o), undefined);
  // a branch is in nobody's way
  assert.equal(standsStill(mine, [mine, { ...first, forkAsked: true }], o), undefined);
});

console.log(`${n} groups passed`);
