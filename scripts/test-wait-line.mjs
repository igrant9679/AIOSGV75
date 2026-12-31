// Rule 304: what a reply that waits its turn really waits for (lib/waitLineRules.ts).
import assert from "node:assert/strict";
import { goesBefore, inTalk, sessionHolds } from "../lib/waitLineRules.ts";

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

console.log(`${n} groups passed`);
